/** @fileoverview Lovdata transfer and publication through the mirror worker's sync runner. @module tests/mirror/sync */

import { execFile } from 'node:child_process';
import { watch } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { sqliteMirrorStore } from '@cyanheads/mcp-ts-core/mirror';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invalid, original, replacement } from './archive-fixtures.js';

const filename = 'gjeldende-lover.tar.bz2';
const originalTime = '2026-01-01T00:00:00.000Z';
const replacementTime = '2026-02-01T00:00:00.000Z';
const changedTime = '2026-03-01T00:00:00.000Z';
const origin = 'https://api.lovdata.no/v1/publicData/';
const manifestUrl = `${origin}list`;
const archiveUrl = `${origin}get/${filename}`;
const projectRoot = fileURLToPath(new URL('../..', import.meta.url));

function manifest(archive: Buffer, lastModified: string) {
  return Response.json([
    { filename, description: 'Prøvelover', lastModified, sizeBytes: String(archive.length) },
  ]);
}

function archiveResponse(archive: Uint8Array, init?: ResponseInit) {
  return new Response(Uint8Array.from(archive), init);
}

function runWorker(directory: string, signal: AbortSignal, archive?: Buffer) {
  return promisify(execFile)(
    'bun',
    [
      '--eval',
      `globalThis.fetch = async (input) => {
        const encoded = process.env.NORLAW_TEST_ARCHIVE;
        if (!encoded) throw new Error('Worker reached the network while locked');
        const body = Buffer.from(encoded, 'base64');
        if (String(input) === '${manifestUrl}') {
          return Response.json([{
            filename: '${filename}', description: 'Prøvelover',
            lastModified: '${originalTime}', sizeBytes: String(body.length)
          }]);
        }
        if (String(input) === '${archiveUrl}') return new Response(body);
        throw new Error('Unexpected request');
      };
      await import('./src/mirror/worker.ts');`,
    ],
    {
      cwd: projectRoot,
      env: {
        ...process.env,
        NORLAW_MIRROR_DIR: directory,
        NORLAW_TEST_ARCHIVE: archive?.toString('base64') ?? '',
      },
      signal,
    },
  );
}

describe('mirror sync worker', () => {
  let directory: string;
  let mirror: typeof import('../../src/mirror/sync.js').mirror;
  let store: typeof import('../../src/mirror/store.js').store;
  let withMirrorSnapshot: typeof import('../../src/mirror/legislation-mirror.js').withMirrorSnapshot;
  let fetch: ReturnType<typeof vi.fn<typeof globalThis.fetch>>;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'norlaw-sync-test-'));
    vi.resetModules();
    vi.stubEnv('NORLAW_MIRROR_DIR', directory);
    ({ store } = await import('../../src/mirror/store.js'));
    ({ mirror } = await import('../../src/mirror/sync.js'));
    ({ withMirrorSnapshot } = await import('../../src/mirror/legislation-mirror.js'));
    fetch = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal('fetch', fetch);
  });

  afterEach(async () => {
    try {
      await store?.close();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      await rm(directory, { recursive: true, force: true });
    }
  });

  function serveBuild(archive: Buffer, time: string) {
    fetch.mockImplementation(async (input) => {
      if (String(input) === manifestUrl) return manifest(archive, time);
      expect(String(input)).toBe(archiveUrl);
      return archiveResponse(archive);
    });
  }

  function snapshot(term: string) {
    return withMirrorSnapshot((db, freshness) => ({
      freshness: freshness.packages,
      active: db
        .prepare<{ ref_id: string }>('SELECT ref_id FROM active_documents ORDER BY ref_id')
        .all()
        .map(({ ref_id }) => ref_id),
      hits: db
        .prepare<{ ref_id: string }>(`SELECT d.ref_id FROM search_fts
          JOIN search_units u ON u.id = search_fts.rowid
          JOIN documents d ON d.id = u.doc_id
          WHERE search_fts MATCH ? ORDER BY d.ref_id`)
        .all(term)
        .map(({ ref_id }) => ref_id),
    }));
  }

  async function bootstrap() {
    expect(await mirror.ready()).toBe(false);
    serveBuild(original, originalTime);
    await mirror.runSync({ mode: 'init' });
    expect(await mirror.ready()).toBe(true);
  }

  it('atomically replaces the active documents and provision index during refresh', async () => {
    await bootstrap();
    expect(await snapshot('Foreldet')).toMatchObject({
      active: ['lov/2020-01-15-1', 'lov/2020-01-15-2'],
      hits: ['lov/2020-01-15-2'],
      freshness: [{ status: 'ready', active: { lastModified: originalTime } }],
    });
    fetch.mockImplementationOnce(async () => manifest(replacement, replacementTime));
    fetch.mockImplementationOnce(async () => archiveResponse(replacement));
    fetch.mockImplementationOnce(async () => {
      expect(await mirror.ready()).toBe(true);
      expect(await snapshot('Erstatning')).toMatchObject({
        active: ['lov/2020-01-15-1', 'lov/2020-01-15-2'],
        hits: [],
        freshness: [{ status: 'building', active: { lastModified: originalTime } }],
      });
      return manifest(replacement, replacementTime);
    });
    await mirror.runSync({ mode: 'refresh' });
    expect(await snapshot('Erstatning')).toMatchObject({
      active: ['lov/2020-01-15-1'],
      hits: ['lov/2020-01-15-1'],
      freshness: [{ status: 'ready', active: { lastModified: replacementTime } }],
    });
    expect((await snapshot('Opprinnelig OR Foreldet')).hits).toEqual([]);
    const db = await store.raw();
    db.exec("INSERT INTO search_fts(search_fts,rank) VALUES ('integrity-check',1)");
    expect(db.prepare('SELECT ref_id FROM documents').all()).toEqual([
      { ref_id: 'lov/2020-01-15-1' },
    ]);
  });

  it('keeps the last good generation searchable when a later document fails parsing', async () => {
    await bootstrap();
    serveBuild(invalid, replacementTime);
    await expect(mirror.runSync({ mode: 'refresh' })).rejects.toThrow('invalid_document');
    expect(await mirror.ready()).toBe(true);
    expect(await snapshot('Opprinnelig')).toMatchObject({
      active: ['lov/2020-01-15-1', 'lov/2020-01-15-2'],
      hits: ['lov/2020-01-15-1'],
      freshness: [
        {
          status: 'stale',
          active: { lastModified: originalTime },
          advertised: { lastModified: replacementTime },
          failure: { code: 'invalid_document' },
        },
      ],
    });
    expect((await snapshot('Kladdeinnhold')).hits).toEqual([]);
    expect((await readdir(directory)).filter((name) => name.endsWith('.part'))).toEqual([]);
  });

  it('rejects a build whose manifest changes before publication', async () => {
    await bootstrap();
    fetch
      .mockResolvedValueOnce(manifest(replacement, replacementTime))
      .mockResolvedValueOnce(archiveResponse(replacement))
      .mockResolvedValueOnce(manifest(replacement, changedTime));
    await expect(mirror.runSync({ mode: 'refresh' })).rejects.toThrow('manifest_build_changed');
    expect(await snapshot('Erstatning')).toMatchObject({
      active: ['lov/2020-01-15-1', 'lov/2020-01-15-2'],
      hits: [],
      freshness: [
        {
          status: 'stale',
          active: { lastModified: originalTime },
          failure: { code: 'manifest_build_changed' },
        },
      ],
    });
  });

  it('keeps the successor’s partial intact when the expired worker finishes its transfer', async () => {
    const pending = Promise.withResolvers<Response>();
    const requested = Promise.withResolvers<void>();
    fetch
      .mockResolvedValueOnce(manifest(replacement, replacementTime))
      .mockImplementationOnce(() => {
        requested.resolve();
        return pending.promise;
      });
    const first = mirror.runSync({ mode: 'init' });
    const expired = expect(first).rejects.toMatchObject({ data: { reason: 'sync_lease_lost' } });
    await requested.promise;
    const db = await store.raw();
    db.exec('UPDATE mirror_sync_lease SET expires_at = 0 WHERE id = 1');
    vi.resetModules();
    const { mirror: successor } = await import('../../src/mirror/sync.js');
    const { store: successorStore } = await import('../../src/mirror/store.js');
    const prefix = replacement.subarray(0, 64);
    const written = Promise.withResolvers<string>();
    const watcher = watch(directory, (_event, name) => {
      if (!name?.endsWith('.part')) return;
      const path = join(directory, name);
      stat(path).then(
        ({ size }) => {
          if (size === prefix.length) written.resolve(path);
        },
        (error: unknown) => {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') written.reject(error);
        },
      );
    });
    watcher.once('error', written.reject);
    let body: ReadableStreamDefaultController<Uint8Array> | undefined;
    fetch
      .mockResolvedValueOnce(manifest(replacement, replacementTime))
      .mockResolvedValueOnce(
        new Response(
          new ReadableStream<Uint8Array>({
            start(stream) {
              body = stream;
              stream.enqueue(prefix);
            },
          }),
        ),
      )
      .mockResolvedValueOnce(manifest(replacement, replacementTime));
    const second = successor.runSync({ mode: 'init' });
    try {
      const path = await Promise.race([
        written.promise,
        second.then(() => {
          throw new Error('Expected a paused transfer');
        }),
      ]);
      pending.resolve(archiveResponse(replacement));
      await expired;
      expect(await readFile(path)).toEqual(prefix);
    } finally {
      pending.resolve(archiveResponse(replacement));
      watcher.close();
      body?.enqueue(replacement.subarray(prefix.length));
      body?.close();
      await second;
      await successorStore.close();
    }
    expect((await snapshot('Erstatning')).hits).toEqual(['lov/2020-01-15-1']);
    serveBuild(replacement, replacementTime);
    await mirror.runSync({ mode: 'refresh' });
    expect((await readdir(directory)).filter((name) => name.endsWith('.part'))).toEqual([]);
  });

  it('reclaims an obsolete partial on the next manifest check and leaves other files alone', async () => {
    await bootstrap();
    fetch
      .mockResolvedValueOnce(manifest(replacement, replacementTime))
      .mockResolvedValueOnce(archiveResponse(replacement))
      .mockResolvedValueOnce(manifest(replacement, changedTime));
    await expect(mirror.runSync({ mode: 'refresh' })).rejects.toThrow('manifest_build_changed');
    expect((await readdir(directory)).filter((name) => name.endsWith('.part'))).toHaveLength(1);
    const unrelated = join(directory, 'operator-notes.tar.bz2.part');
    await writeFile(unrelated, 'keep');
    serveBuild(replacement, changedTime);
    await mirror.runSync({ mode: 'refresh' });
    expect((await readdir(directory)).filter((name) => name.endsWith('.part'))).toEqual([
      'operator-notes.tar.bz2.part',
    ]);
    expect(await readFile(unrelated, 'utf8')).toBe('keep');
    expect((await snapshot('Erstatning')).hits).toEqual(['lov/2020-01-15-1']);
  });

  it.each(['valid', 'invalid', 'unsatisfiable'] as const)(
    'recovers an interrupted archive download after a range response classified as %s',
    async (range) => {
      const controller = new AbortController();
      const prefix = replacement.subarray(0, 64);
      fetch.mockResolvedValueOnce(manifest(replacement, replacementTime)).mockResolvedValueOnce(
        new Response(
          new ReadableStream<Uint8Array>({
            start(stream) {
              stream.enqueue(prefix);
            },
          }),
        ),
      );
      const watcher = watch(directory, (_event, name) => {
        if (name?.endsWith('.part')) {
          stat(join(directory, name)).then(
            ({ size }) => {
              if (size === prefix.length) controller.abort();
            },
            (error: unknown) => controller.abort(error),
          );
        }
      });
      watcher.once('error', (error) => controller.abort(error));
      try {
        await expect(
          mirror.runSync({ mode: 'init', signal: controller.signal }),
        ).rejects.toMatchObject({
          name: 'AbortError',
        });
      } finally {
        watcher.close();
      }
      const partials = (await readdir(directory)).filter((name) => name.endsWith('.part'));
      expect(partials).toHaveLength(1);
      expect(await readFile(join(directory, partials[0] ?? ''))).toEqual(prefix);
      expect(await mirror.ready()).toBe(false);

      const tail = replacement.subarray(prefix.length);
      const ranges: (string | null)[] = [];
      fetch.mockImplementation(async (input, init) => {
        if (String(input) === manifestUrl) return manifest(replacement, replacementTime);
        expect(String(input)).toBe(archiveUrl);
        const header = new Headers(init?.headers).get('range');
        ranges.push(header);
        if (!header) return archiveResponse(replacement);
        if (range === 'unsatisfiable') {
          return new Response(null, {
            status: 416,
            headers: { 'content-range': `bytes */${replacement.length}` },
          });
        }
        return archiveResponse(tail, {
          status: 206,
          headers: {
            'content-length': String(tail.length),
            'content-range': `bytes ${range === 'valid' ? 64 : 63}-${replacement.length - 1}/${replacement.length}`,
          },
        });
      });
      await mirror.runSync({ mode: 'init' });
      expect(ranges).toEqual(range === 'valid' ? ['bytes=64-'] : ['bytes=64-', null]);
      expect(await mirror.ready()).toBe(true);
      expect((await snapshot('Erstatning')).hits).toEqual(['lov/2020-01-15-1']);
      expect((await readdir(directory)).filter((name) => name.endsWith('.part'))).toEqual([]);
    },
  );

  it('bootstraps in a worker subprocess and stays queryable when a second worker is locked out', async ({
    signal,
  }) => {
    expect(await mirror.ready()).toBe(false);
    await expect(runWorker(directory, signal, original)).resolves.toMatchObject({ stdout: '' });
    expect(await mirror.ready()).toBe(true);
    await using contender = sqliteMirrorStore({
      path: join(directory, 'legislation.sqlite'),
      table: 'package_sync',
      primaryKey: 'filename',
      columns: { filename: 'TEXT', last_modified: 'TEXT', size_bytes: 'INTEGER' },
    });
    const leaseStore = contender.syncLease;
    if (!leaseStore) throw new Error('Fixture requires the SQLite sync lease');
    const claim = await leaseStore.claim('other-worker', 60_000);
    if (!claim) throw new Error('Fixture could not claim the SQLite sync lease');
    try {
      await expect(runWorker(directory, signal)).rejects.toMatchObject({ code: 75 });
      expect(await mirror.ready()).toBe(true);
      expect((await snapshot('Opprinnelig')).hits).toEqual(['lov/2020-01-15-1']);
    } finally {
      await leaseStore.release(claim);
    }
    await expect(runWorker(directory, signal, original)).resolves.toMatchObject({ stdout: '' });
  });
});
