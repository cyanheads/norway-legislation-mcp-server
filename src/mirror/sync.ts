/** @fileoverview Staged Lovdata publication and framework sync lease integration. @module mirror/sync */

import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { defineMirror, type SqliteHandle, type SyncLease } from '@cyanheads/mcp-ts-core/mirror';
import { parseDocument } from '../domain/parse-document.js';
import { readArchive } from './archive.js';
import {
  download,
  ensureSpace,
  fetchManifest,
  MirrorFailure,
  ownPartial,
  type PackageBuild,
  packageScope,
  reclaimPartials,
} from './source.js';
import { parserVersion, store } from './store.js';
import { documentWriter } from './write-document.js';

const syncLease = store.syncLease;
if (!syncLease) throw new Error('SQLite mirror store must supply a sync lease');
let lease: SyncLease | undefined;

type KnownPackage = { filename: string; active_generation: number | null };
type Work = { build: PackageBuild; generation: number; token: string };

function failureCode(error: unknown): string {
  return error instanceof MirrorFailure
    ? error.code
    : error instanceof Error && error.name === 'TimeoutError'
      ? 'upstream_timeout'
      : 'mirror_write_failed';
}

function sameBuild(a: PackageBuild, b: PackageBuild | undefined): boolean {
  return a.lastModified === b?.lastModified && a.sizeBytes === b?.sizeBytes;
}

function fenced<T>(db: SqliteHandle, signal: AbortSignal, write: (owner: string) => T): T {
  signal.throwIfAborted();
  return db.transaction(() => {
    if (
      !lease ||
      !db
        .prepare(`SELECT 1 FROM mirror_sync_lease
      WHERE id = 1 AND owner = ? AND generation = ? AND expires_at > ?`)
        .get(lease.owner, lease.generation, Date.now())
    ) {
      throw new MirrorFailure('sync_lease_lost');
    }
    return write(lease.owner);
  }, 'immediate');
}

function checkWriter(db: SqliteHandle, work: Work): void {
  if (
    !db
      .prepare('SELECT 1 FROM packages WHERE filename = ? AND writer_token = ?')
      .get(work.build.filename, work.token)
  ) {
    throw new MirrorFailure('package_writer_replaced');
  }
}

function recordManifest(
  db: SqliteHandle,
  packages: PackageBuild[],
  checkedAt: string,
): KnownPackage[] {
  const known = db
    .prepare<KnownPackage>('SELECT filename,active_generation FROM packages WHERE superseded = 0')
    .all();
  const advertised = new Set(packages.map((build) => build.filename));
  const missing = known.filter((previous) => !advertised.has(previous.filename));
  const markMissing =
    db.prepare(`UPDATE packages SET status = CASE WHEN active_generation IS NULL THEN 'missing' ELSE 'stale' END,
    checked_at = ?, failure_at = ?, failure_code = 'package_missing', writer_token = NULL WHERE filename = ?`);
  for (const previous of missing) markMissing.run(checkedAt, checkedAt, previous.filename);
  const update =
    db.prepare(`INSERT INTO packages (filename,family,last_modified,size_bytes,checked_at,status)
    VALUES (?,?,?,?,?,'missing')
    ON CONFLICT(filename) DO UPDATE SET last_modified = excluded.last_modified, size_bytes = excluded.size_bytes,
      checked_at = excluded.checked_at, superseded = 0, writer_token = NULL,
      status = CASE WHEN EXISTS (SELECT 1 FROM generations g WHERE g.id = packages.active_generation
        AND g.last_modified = excluded.last_modified AND g.size_bytes = excluded.size_bytes AND g.parser_version = ?)
        THEN 'ready' WHEN active_generation IS NULL THEN 'missing' ELSE 'stale' END,
      failure_at = NULL, failure_code = NULL`);
  for (const build of packages)
    update.run(
      build.filename,
      build.family,
      build.lastModified,
      build.sizeBytes,
      checkedAt,
      parserVersion,
    );
  db.prepare(
    'UPDATE manifest_state SET checked_at = ?, failure_code = NULL, failure_at = NULL WHERE id = 1',
  ).run(checkedAt);
  return missing;
}

function beginStage(db: SqliteHandle, build: PackageBuild): Work {
  const token = randomUUID();
  db.prepare(`UPDATE packages SET status = 'building', writer_token = ? WHERE filename = ?`).run(
    token,
    build.filename,
  );
  db.prepare(`DELETE FROM generations WHERE filename = ?
    AND NOT EXISTS (SELECT 1 FROM packages p WHERE p.active_generation = generations.id)`).run(
    build.filename,
  );
  const generation = Number(
    db
      .prepare(`INSERT INTO generations(filename,last_modified,size_bytes,parser_version)
    VALUES (?,?,?,?)`)
      .run(build.filename, build.lastModified, build.sizeBytes, parserVersion).lastInsertRowid,
  );
  return { build, generation, token };
}

function publish(
  db: SqliteHandle,
  build: PackageBuild,
  work: Work | undefined,
  retired: string[],
): void {
  if (work) checkWriter(db, work);
  const deleteSearch = db.prepare(`DELETE FROM search_units WHERE doc_id IN (
    SELECT d.id FROM documents d JOIN packages p ON d.generation_id = p.active_generation WHERE p.filename = ?)`);
  const retire =
    db.prepare(`UPDATE packages SET superseded = 1, active_generation = NULL, writer_token = NULL
    WHERE filename = ?`);
  for (const filename of retired) {
    deleteSearch.run(filename);
    retire.run(filename);
  }
  if (!work) return;
  deleteSearch.run(build.filename);
  db.prepare(`INSERT INTO search_units(id,doc_id,title,heading,body)
    SELECT p.id,p.doc_id,d.title,COALESCE(p.heading,''),p.plain_text FROM documents d
      JOIN parts p ON p.doc_id = d.id WHERE d.generation_id = ? AND p.searchable = 1 AND p.plain_text <> ''`).run(
    work.generation,
  );
  db.prepare('UPDATE generations SET built_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    work.generation,
  );
  db.prepare(`UPDATE packages SET active_generation = ?, status = 'ready', writer_token = NULL,
    failure_code = NULL, failure_at = NULL WHERE filename = ?`).run(
    work.generation,
    build.filename,
  );
}

function replaces(build: PackageBuild, filename: string): boolean {
  const previous = packageScope(filename);
  return (
    previous?.family === build.family &&
    build.firstYear !== undefined &&
    Number(previous.firstYear) >= build.firstYear &&
    Number(previous.lastYear) <= Number(build.lastYear)
  );
}

/** The framework manages run state and lease; auxiliary writes verify that exact claim in SQLite. */
export const mirror = defineMirror({
  name: 'norway-legislation-mcp-server',
  store: {
    ...store,
    syncLease: {
      ...syncLease,
      async claim(owner, ttlMs) {
        lease = await syncLease.claim(owner, ttlMs);
        return lease;
      },
    },
  },
  syncLeaseTtlMs: 10 * 60_000,
  async *sync({ signal }) {
    const db = await store.raw();
    let builds: PackageBuild[];
    try {
      builds = await fetchManifest(signal);
    } catch (error) {
      fenced(db, signal, () =>
        db
          .prepare('UPDATE manifest_state SET failure_code = ?, failure_at = ? WHERE id = 1')
          .run(failureCode(error), new Date().toISOString()),
      );
      throw error;
    }
    const missing = fenced(db, signal, () => recordManifest(db, builds, new Date().toISOString()));
    const readyPackage = db.prepare(
      `SELECT 1 FROM packages WHERE filename = ? AND status = 'ready'`,
    );
    const retained = fenced(db, signal, () =>
      reclaimPartials(builds.filter((build) => !readyPackage.get(build.filename))),
    );
    const writeDocument = documentWriter(db);
    let failed: unknown;
    for (const build of builds) {
      const retired = missing
        .filter((previous) => replaces(build, previous.filename))
        .map((previous) => previous.filename);
      const ready = readyPackage.get(build.filename);
      if (ready && !retired.length) {
        yield {
          records: [
            {
              filename: build.filename,
              last_modified: build.lastModified,
              size_bytes: build.sizeBytes,
            },
          ],
          cursor: build.filename,
        };
        continue;
      }
      try {
        let work: Work | undefined;
        let partial: string | undefined;
        if (!ready) {
          await ensureSpace(build);
          const stage = fenced(db, signal, () => beginStage(db, build));
          work = stage;
          const path = fenced(db, signal, (owner) => ownPartial(build, owner, retained));
          partial = path;
          await download(build, path, signal);
          try {
            await readArchive(path, build, signal, (html, member) => {
              const document = parseDocument(html, {
                filename: build.filename,
                member,
                lastModified: build.lastModified,
              });
              fenced(db, signal, () => {
                checkWriter(db, stage);
                writeDocument(stage.generation, document);
              });
            });
          } catch (error) {
            signal.throwIfAborted();
            if (
              error instanceof MirrorFailure &&
              [
                'invalid_archive',
                'missing_tar_terminator',
                'invalid_archive_member',
                'duplicate_archive_member',
                'invalid_archive_directory',
                'invalid_document',
                'empty_archive',
              ].includes(error.code)
            ) {
              fenced(db, signal, () => rmSync(path, { force: true }));
            }
            throw error;
          }
        }
        const rechecked = await fetchManifest(signal);
        if (
          !sameBuild(
            build,
            rechecked.find((entry) => entry.filename === build.filename),
          ) ||
          retired.some((filename) => rechecked.some((entry) => entry.filename === filename))
        ) {
          throw new MirrorFailure('manifest_build_changed');
        }
        fenced(db, signal, () => publish(db, build, work, retired));
        fenced(db, signal, () =>
          db
            .prepare(`DELETE FROM generations
          WHERE filename IN (SELECT filename FROM packages WHERE filename = ? OR superseded = 1)
          AND NOT EXISTS (SELECT 1 FROM packages p WHERE p.active_generation = generations.id)`)
            .run(build.filename),
        );
        db.exec('PRAGMA wal_checkpoint(PASSIVE)');
        if (partial) {
          const path = partial;
          fenced(db, signal, () => rmSync(path, { force: true }));
        }
        yield {
          records: [
            {
              filename: build.filename,
              last_modified: build.lastModified,
              size_bytes: build.sizeBytes,
            },
          ],
          tombstones: retired,
          cursor: build.filename,
        };
      } catch (error) {
        fenced(db, signal, () =>
          db
            .prepare(`UPDATE packages SET status = CASE WHEN active_generation IS NULL THEN 'failed' ELSE 'stale' END,
          failure_code = ?, failure_at = ?, writer_token = NULL WHERE filename = ?`)
            .run(failureCode(error), new Date().toISOString(), build.filename),
        );
        failed ??= error;
      }
    }
    if (failed !== undefined) throw failed;
    yield {
      records: [],
      tombstones: db
        .prepare<{ filename: string }>('SELECT filename FROM packages WHERE superseded = 1')
        .all()
        .map((row) => row.filename),
      checkpoint: builds
        .map((build) => build.lastModified)
        .sort()
        .at(-1),
    };
  },
});
