/** @fileoverview Validated Lovdata manifest and resumable archive transfer. @module mirror/source */
import { createHash } from 'node:crypto';
import { constants, copyFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { open, rm, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout } from 'node:timers/promises';
import { isErrorWithCode } from '@cyanheads/mcp-ts-core/utils';
import { z } from 'zod';
import { mirrorDirectory } from './store.js';

const upstream = 'https://api.lovdata.no/v1/publicData/';
const names = ['gjeldende-lover.tar.bz2', 'gjeldende-sentrale-forskrifter.tar.bz2'] as const;
const gazette = /^lovtidend-avd([12])-(\d{4})(?:-(\d{4}))?\.tar\.bz2$/;
const positiveSize = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number)
  .pipe(z.int().positive());
const manifestRows = z.array(
  z.object({
    filename: z.string(),
    description: z.string(),
    lastModified: z.iso
      .datetime({ offset: true })
      .transform((value) => new Date(value).toISOString()),
    sizeBytes: positiveSize,
  }),
);

export type PackageFamily = 'laws' | 'central' | 'gazette1' | 'gazette2';

/** Validated package identity and source coverage interval. */
export interface PackageBuild {
  family: PackageFamily;
  filename: string;
  firstYear?: number;
  lastModified: string;
  lastYear?: number;
  sizeBytes: number;
}

/** Stable failure codes exposed by the freshness tool. */
export class MirrorFailure extends Error {
  constructor(
    readonly code: string,
    options?: ErrorOptions,
  ) {
    super(code, options);
  }
}

class TransientFailure extends MirrorFailure {
  constructor(
    code: string,
    readonly retryAfterMs = 0,
    options?: ErrorOptions,
  ) {
    super(code, options);
  }
}

/** Identify source package families without inventing download names. */
export function packageScope(
  filename: string,
): { family: PackageFamily; firstYear?: number; lastYear?: number } | undefined {
  if (filename === names[0]) return { family: 'laws' };
  if (filename === names[1]) return { family: 'central' };
  const match = gazette.exec(filename);
  if (!match) return;
  const firstYear = Number(match[2]);
  const lastYear = Number(match[3] ?? match[2]);
  if (firstYear < 2001 || lastYear < firstYear) throw new MirrorFailure('invalid_manifest_range');
  return { family: match[1] === '1' ? 'gazette1' : 'gazette2', firstYear, lastYear };
}

async function retry<T>(
  signal: AbortSignal,
  timeoutMs: number,
  operation: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  for (let attempt = 0; ; attempt++) {
    deadline.throwIfAborted();
    const requestSignal = AbortSignal.any([deadline, AbortSignal.timeout(timeoutMs / 3)]);
    try {
      return await operation(requestSignal);
    } catch (error) {
      deadline.throwIfAborted();
      if (attempt === 3 || !(error instanceof TransientFailure || requestSignal.aborted))
        throw error;
      const delayMs = Math.max(
        1_000 * 2 ** attempt,
        error instanceof TransientFailure ? error.retryAfterMs : 0,
      );
      await setTimeout(delayMs, undefined, { signal: deadline });
    }
  }
}

async function request(route: string, signal: AbortSignal, headers?: Headers): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(new URL(route, upstream), {
      signal,
      ...(headers && { headers }),
      redirect: 'error',
    });
  } catch (cause) {
    signal.throwIfAborted();
    throw new TransientFailure('network_failure', 0, { cause });
  }
  if (response.ok || (response.status === 416 && headers?.has('Range'))) return response;
  await response.body?.cancel();
  if ([408, 429, 500, 502, 503, 504].includes(response.status)) {
    const after = response.headers.get('retry-after');
    const delayMs =
      after && /^\d+$/.test(after) ? Number(after) * 1_000 : Date.parse(after ?? '') - Date.now();
    throw new TransientFailure(
      'upstream_unavailable',
      Number.isNaN(delayMs) ? 0 : Math.max(0, Math.min(30_000, delayMs)),
    );
  }
  throw new MirrorFailure('upstream_rejected_request');
}

/** Read one checked and consistently ordered manifest snapshot. */
export function fetchManifest(signal: AbortSignal): Promise<PackageBuild[]> {
  return retry(signal, 60_000, async (requestSignal) => {
    const response = await request('list', requestSignal);
    let body: string;
    try {
      body = await response.text();
    } catch (cause) {
      requestSignal.throwIfAborted();
      throw new TransientFailure('manifest_transfer_failed', 0, { cause });
    }
    let rows: z.infer<typeof manifestRows>;
    try {
      rows = manifestRows.parse(JSON.parse(body));
    } catch (cause) {
      throw new MirrorFailure('invalid_manifest', { cause });
    }
    const seen = new Set<string>();
    const selected: PackageBuild[] = [];
    for (const { filename, lastModified, sizeBytes } of rows) {
      if (seen.has(filename)) throw new MirrorFailure('duplicate_manifest_entry');
      seen.add(filename);
      const scope = packageScope(filename);
      if (scope) selected.push({ filename, lastModified, sizeBytes, ...scope });
    }
    if (!selected.length) throw new MirrorFailure('empty_manifest');
    return selected.sort((a, b) => a.filename.localeCompare(b.filename, 'en'));
  });
}

/** Reserve headroom for compressed bytes, staged records, FTS and WAL alongside the current database. */
export async function ensureSpace(build: PackageBuild): Promise<void> {
  const space = await statfs(mirrorDirectory, { bigint: true });
  const expandedEstimate = BigInt(build.sizeBytes) * 12n;
  if (space.bavail * space.bsize < BigInt(build.sizeBytes) + 14n * expandedEstimate) {
    throw new MirrorFailure('insufficient_disk_space');
  }
}

function archiveKey(build: PackageBuild): string {
  return createHash('sha256')
    .update(JSON.stringify([build.filename, build.lastModified, build.sizeBytes]))
    .digest('hex');
}

function discardPartial(path: string): void {
  try {
    rmSync(path, { force: true });
  } catch (error) {
    const code = isErrorWithCode(error) ? error.code : undefined;
    if (process.platform !== 'win32' || (code !== 'EPERM' && code !== 'EBUSY')) throw error;
    // A losing process may still have its old file open on Windows. Reclaim it on a later run.
  }
}

/** Under the sync lease, keep at most one resumable prefix per pending advertised tuple. */
export function reclaimPartials(pending: PackageBuild[]): ReadonlyMap<string, string> {
  const expected = new Map(pending.map((build) => [archiveKey(build), build]));
  const retained = new Map<string, { path: string; size: number }>();
  for (const entry of readdirSync(mirrorDirectory, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    // Include the legacy tuple-only name so upgrades can resume and reclaim it.
    const [, key] =
      /^([a-f0-9]{64})(?:\.[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})?\.tar\.bz2\.part$/u.exec(
        entry.name,
      ) ?? [];
    if (!key) continue;
    const path = join(mirrorDirectory, entry.name);
    const build = expected.get(key);
    const size = build ? statSync(path, { throwIfNoEntry: false })?.size : undefined;
    const previous = retained.get(key);
    if (build && size && size <= build.sizeBytes && (!previous || size > previous.size)) {
      if (previous) discardPartial(previous.path);
      retained.set(key, { path, size });
    } else {
      discardPartial(path);
    }
  }
  return new Map([...retained].map(([key, { path }]) => [key, path]));
}

/** Under the sync lease, give this writer its own inode and copy a resumable prefix when present. */
export function ownPartial(
  build: PackageBuild,
  owner: string,
  retained: ReadonlyMap<string, string>,
): string {
  const key = archiveKey(build);
  const path = join(mirrorDirectory, `${key}.${owner}.tar.bz2.part`);
  const previous = retained.get(key);
  if (previous) {
    try {
      // A stale writer can finish appending to its old inode, so never rename or link that inode to the new writer.
      copyFileSync(previous, path, constants.COPYFILE_EXCL);
    } catch (error) {
      if (!isErrorWithCode(error) || error.code !== 'ENOENT') throw error;
    }
    discardPartial(previous);
  }
  return path;
}

async function fileSize(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch (error) {
    if (isErrorWithCode(error) && error.code === 'ENOENT') return 0;
    throw error;
  }
}

/** Resume the advertised tuple at its stored offset or restart when range evidence fails. */
export async function download(
  build: PackageBuild,
  path: string,
  signal: AbortSignal,
): Promise<void> {
  const route = `get/${encodeURIComponent(build.filename)}`;
  await retry(signal, 30 * 60_000, async (requestSignal) => {
    let offset = await fileSize(path);
    if (offset === build.sizeBytes) return;
    if (offset > build.sizeBytes) {
      await rm(path, { force: true });
      offset = 0;
    }
    let response = await request(
      route,
      requestSignal,
      offset ? new Headers({ Range: `bytes=${offset}-` }) : undefined,
    );
    if (
      offset &&
      (response.status !== 206 ||
        response.headers.get('content-range') !==
          `bytes ${offset}-${build.sizeBytes - 1}/${build.sizeBytes}` ||
        Number(response.headers.get('content-length')) !== build.sizeBytes - offset)
    ) {
      await response.body?.cancel();
      await rm(path, { force: true });
      offset = 0;
      response = await request(route, requestSignal);
    }
    if (!response.body || (!offset && response.status !== 200)) {
      await response.body?.cancel();
      throw new MirrorFailure('invalid_download_response');
    }
    let total = offset;
    const measure = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        total += chunk.length;
        callback(total > build.sizeBytes ? new MirrorFailure('download_overrun') : null, chunk);
      },
    });
    try {
      if (!offset) await rm(path, { force: true });
      const file = await open(path, offset ? constants.O_WRONLY | constants.O_APPEND : 'wx');
      await pipeline(Readable.fromWeb(response.body), measure, file.createWriteStream(), {
        signal: requestSignal,
      });
    } catch (cause) {
      if (!response.body.locked) await response.body.cancel();
      if (cause instanceof MirrorFailure) {
        await rm(path, { force: true });
        throw cause;
      }
      requestSignal.throwIfAborted();
      if (cause instanceof TypeError)
        throw new TransientFailure('download_interrupted', 0, { cause });
      throw cause;
    }
    if (total !== build.sizeBytes) throw new TransientFailure('download_incomplete');
  });
}
