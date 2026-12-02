/** @fileoverview Serving-side mirror snapshots and worker supervision. @module mirror/legislation-mirror */

import { type ChildProcess, spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import type { PackageFamily } from './source.js';
import { store } from './store.js';

type Failure = { code: string; at: string };
type PackageStatus = 'missing' | 'building' | 'ready' | 'stale' | 'failed';

/** Build advertised by Lovdata. */
export interface AdvertisedBuild {
  filename: string;
  lastModified: string;
  sizeBytes: number;
}

/** A published build. Parser changes can invalidate source paths. */
export interface SourceBuild extends AdvertisedBuild {
  builtAt: string;
  parserVersion: number;
}

/** Source availability and the actual build tools can query. */
export interface PackageFreshness {
  active?: SourceBuild;
  advertised?: AdvertisedBuild;
  checkedAt?: string;
  failure?: Failure;
  family: PackageFamily;
  filename: string;
  status: PackageStatus;
}

/** Local diagnostic state as of the same snapshot used for reads. */
export interface Freshness {
  checkedAt?: string;
  failure?: Failure;
  packages: PackageFreshness[];
  worker: 'idle' | 'running' | 'waiting' | 'stopped';
}

type ManifestState = {
  checked_at: string | null;
  failure_code: string | null;
  failure_at: string | null;
};
type PackageRow = ManifestState & {
  filename: string;
  family: PackageFamily;
  status: PackageStatus;
  last_modified: string | null;
  size_bytes: number | null;
  active_modified: string | null;
  active_size: number | null;
  built_at: string | null;
  parser_version: number | null;
};

const refreshMs = 4 * 60 * 60_000;
let controller: AbortController | undefined;
let running: Promise<void> | undefined;
let worker: ChildProcess | undefined;
let workerState: Freshness['worker'] = 'idle';
let workerFailure: Failure | undefined;

function readFreshness(db: SqliteHandle): Freshness {
  const manifest = db
    .prepare<ManifestState>(
      'SELECT checked_at,failure_code,failure_at FROM manifest_state WHERE id = 1',
    )
    .get();
  const packages = db
    .prepare<PackageRow>(`SELECT p.*,g.last_modified AS active_modified,g.size_bytes AS active_size,g.built_at,g.parser_version
    FROM packages p LEFT JOIN generations g ON g.id = p.active_generation WHERE p.superseded = 0 ORDER BY p.filename`)
    .all()
    .map(
      (row): PackageFreshness => ({
        filename: row.filename,
        family: row.family,
        status:
          row.status === 'building' && workerState !== 'running' && workerFailure
            ? row.built_at
              ? 'stale'
              : 'failed'
            : row.status,
        ...(row.checked_at && { checkedAt: row.checked_at }),
        ...(row.last_modified &&
          row.size_bytes !== null && {
            advertised: {
              filename: row.filename,
              lastModified: row.last_modified,
              sizeBytes: row.size_bytes,
            },
          }),
        ...(row.active_modified &&
          row.active_size !== null &&
          row.built_at &&
          row.parser_version !== null && {
            active: {
              filename: row.filename,
              lastModified: row.active_modified,
              sizeBytes: row.active_size,
              builtAt: row.built_at,
              parserVersion: row.parser_version,
            },
          }),
        ...(row.failure_code &&
          row.failure_at && { failure: { code: row.failure_code, at: row.failure_at } }),
      }),
    );
  const failure =
    manifest?.failure_code && manifest.failure_at
      ? { code: manifest.failure_code, at: manifest.failure_at }
      : workerFailure;
  return {
    packages,
    ...(manifest?.checked_at && { checkedAt: manifest.checked_at }),
    ...(failure && { failure }),
    worker: workerState,
  };
}

/** Run tool lookups, counts and reads in one deferred SQLite snapshot. */
export async function withMirrorSnapshot<T>(
  read: (db: SqliteHandle, freshness: Freshness) => T,
): Promise<T> {
  let db: SqliteHandle;
  try {
    db = await store.raw();
  } catch (cause) {
    throw serviceUnavailable(
      'The local legislation mirror could not open. Inspect norlaw_list_reference with topic "freshness".',
      {
        reason: 'mirror_not_ready',
        retryable: true,
      },
      { cause },
    );
  }
  return db.transaction(() => read(db, readFreshness(db)));
}

/** Report startup or configuration failures even when SQLite is unavailable. */
export async function getFreshness(): Promise<Freshness> {
  try {
    return await withMirrorSnapshot((_db, freshness) => freshness);
  } catch {
    return {
      packages: [],
      failure: {
        code: 'mirror_store_unavailable',
        at: workerFailure?.at ?? new Date().toISOString(),
      },
      worker: workerState,
    };
  }
}

function runWorker(): Promise<number | null> {
  const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js';
  const entry = fileURLToPath(new URL(`./worker.${extension}`, import.meta.url));
  const child = spawn(process.execPath, [entry], {
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    windowsHide: true,
  });
  worker = child;
  return new Promise((resolve) => {
    child.once('error', () => {
      workerFailure = { code: 'worker_start_failed', at: new Date().toISOString() };
    });
    child.once('close', (code) => {
      worker = undefined;
      resolve(code);
    });
  });
}

/** Schedule import after startup without awaiting SQLite, a manifest or a download. */
export function startMirror(): void {
  if (running) return;
  controller = new AbortController();
  const { signal } = controller;
  running = (async () => {
    let backoffMs = 15_000;
    while (!signal.aborted) {
      workerState = 'running';
      const code = await runWorker();
      if (signal.aborted) break;
      workerState = 'waiting';
      if (code === 0) {
        workerFailure = undefined;
        backoffMs = 15_000;
        await delay(refreshMs, undefined, { signal, ref: false });
      } else {
        if (code !== 75) {
          workerFailure = { code: 'worker_sync_failed', at: new Date().toISOString() };
        }
        await delay(backoffMs, undefined, { signal, ref: false });
        backoffMs = Math.min(15 * 60_000, backoffMs * 2);
      }
    }
  })()
    .catch((error) => {
      if (!signal.aborted) {
        workerFailure = { code: 'worker_supervision_failed', at: new Date().toISOString() };
        process.stderr.write(
          `Legislation mirror worker supervision failed: ${error instanceof Error ? error.name : 'Error'}\n`,
        );
      }
    })
    .finally(() => {
      workerState = 'stopped';
      running = undefined;
    });
}

/** Stop precisely this child, allowing time for cancellation and lease release. */
export async function stopMirror(): Promise<void> {
  controller?.abort();
  const child = worker;
  if (child?.connected) {
    child.send('stop', (error) => {
      if (error) child.kill('SIGTERM');
    });
  } else {
    child?.kill('SIGTERM');
  }
  const force = setTimeout(() => child?.kill('SIGKILL'), 1_500);
  force.unref();
  try {
    await running;
  } finally {
    clearTimeout(force);
    await store.close();
  }
}
