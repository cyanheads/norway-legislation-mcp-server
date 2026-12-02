/** @fileoverview Exact citation resolution when successive laws share a short title. @module tests/tools/citation-language.test */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const directory = await mkdtemp(join(tmpdir(), 'norlaw-citation-language-'));
vi.stubEnv('NORLAW_MIRROR_DIR', directory);
const [{ lookupCitation }, { store }, { seedMirror }, { documentWriter }, { parseDocument }] =
  await Promise.all([
    import('@/mcp-server/tools/definitions/lookup-citation.tool.js'),
    import('@/mirror/store.js'),
    import('./mirror-fixture.js'),
    import('@/mirror/write-document.js'),
    import('@/domain/parse-document.js'),
  ]);

const alias = 'Prøvevergeloven';
const currentRef = 'lov/1981-04-08-7';
const pendingRef = 'lov/2025-06-20-40';
const filename = 'gjeldende-lover.tar.bz2';

beforeAll(async () => {
  await seedMirror();
  const db = await store.raw();
  const build = db
    .prepare<{ active_generation: number; last_modified: string }>(
      'SELECT active_generation,last_modified FROM packages WHERE filename = ?',
    )
    .get(filename);
  if (!build) throw new Error('Expected the fixture laws package to be active.');
  const write = documentWriter(db);
  db.transaction(() => {
    for (const [refId, language, commencement, member] of [
      [currentRef, 'nn', '1982-01-01', 'nl/nl-19810408-007.xml'],
      [pendingRef, 'no', 'Kongen bestemmer', 'nl/nl-20250620-040.xml'],
    ] as const) {
      const html = `<html lang="${language}"><body>
      <header class="documentHeader"><dl>
        <dd class="refid">${refId}</dd><dd class="dokid">NL/${refId}</dd>
        <dd class="title">Lov om vergeordningen</dd><dd class="titleShort">${alias}</dd>
        <dd class="dateInForce">${commencement}</dd>
      </dl></header><main class="documentBody"><p>Vergen representerer barnet.</p></main>
      </body></html>`;
      write(
        build.active_generation,
        parseDocument(html, { filename, member, lastModified: build.last_modified }),
      );
    }
  });
});

afterAll(async () => {
  await store.close();
  vi.unstubAllEnvs();
  await rm(directory, { force: true, recursive: true });
});

it('applies the published language filter before preferring a current work', async () => {
  for (const [language, refId, otherRef, status] of [
    ['no', pendingRef, currentRef, 'not_in_force'],
    [undefined, currentRef, pendingRef, 'in_force'],
  ] as const) {
    const result = await runToolContract(lookupCitation, {
      citations: [alias],
      ...(language && { language }),
    });
    const expected = {
      results: [
        {
          citation: alias,
          outcome: 'found',
          document: { refId, status, language: language ?? 'nn' },
          alternatives: [{ refId: otherRef }],
        },
      ],
    };
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject(expected);
    const [content] = result.content;
    if (content?.type !== 'text') throw new Error('Expected a formatted citation response.');
    expect(JSON.parse(content.text)).toMatchObject(expected);
  }
});
