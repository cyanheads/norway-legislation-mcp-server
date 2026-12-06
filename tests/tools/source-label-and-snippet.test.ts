/** @fileoverview Regressions for source selectors and FTS column excerpts. @module tests/tools/source-label-and-snippet.test */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const directory = await mkdtemp(join(tmpdir(), 'norlaw-label-snippet-'));
vi.stubEnv('NORLAW_MIRROR_DIR', directory);
const [
  { getDocument },
  { lookupCitation },
  { searchText },
  { store },
  { seedMirror },
  { documentWriter },
  { parseDocument },
] = await Promise.all([
  import('@/mcp-server/tools/definitions/get-document.tool.js'),
  import('@/mcp-server/tools/definitions/lookup-citation.tool.js'),
  import('@/mcp-server/tools/definitions/search-text.tool.js'),
  import('@/mirror/store.js'),
  import('./mirror-fixture.js'),
  import('@/mirror/write-document.js'),
  import('@/domain/parse-document.js'),
]);

const refId = 'lov/2025-01-15-2';
const secondRefId = 'lov/2025-01-15-3';
const filename = 'gjeldende-lover.tar.bz2';

beforeAll(async () => {
  await seedMirror();
  const db = await store.raw();
  const build = db
    .prepare<{ active_generation: number; last_modified: string }>(
      'SELECT active_generation,last_modified FROM packages WHERE filename = ?',
    )
    .get(filename);
  if (!build) throw new Error('Expected an active laws package in the fixture.');
  const html = `<html lang="nb"><body><header class="documentHeader"><dl>
    <dd class="refid">${refId}</dd><dd class="dokid">NL/${refId}</dd>
    <dd class="title">Lov om stikktittel</dd><dd class="dateInForce">2024-05-01</dd>
    </dl></header><main class="documentBody">
      <section data-name="gdpr"><section data-name="Kapittel I">
        <article class="legalArticle" data-name="gdpr/a1"><h2>Første artikkel</h2><p>Ordningen gjelder prøveceller.</p></article>
        <article class="legalArticle" data-name="gdpr/p1/a2"><h2>Andre artikkel</h2><p>Prøveceller har vern.</p></article>
      </section></section>
      <section id="duplikat" data-name="duplikat"><p>Første duplikat.</p></section>
      <section data-name="duplikat"><p>Andre duplikat.</p></section>
    </main></body></html>`;
  const secondHtml = `<html lang="nb"><body><header class="documentHeader"><dl>
    <dd class="refid">${secondRefId}</dd><dd class="dokid">NL/${secondRefId}</dd>
    <dd class="title">Lov om stikktittel del to</dd><dd class="dateInForce">2024-05-01</dd>
    </dl></header><main class="documentBody">
      <article class="legalArticle" data-name="§1"><h2>§ 1</h2><p>Første del uten søkeord.</p></article>
      <article class="legalArticle" data-name="§2"><h2>§ 2</h2><p>Andre del uten søkeord.</p></article>
    </main></body></html>`;
  db.transaction(() => {
    const write = documentWriter(db);
    for (const [id, member, markup] of [
      [refId, 'nl/nl-20250115-002.xml', html],
      [secondRefId, 'nl/nl-20250115-003.xml', secondHtml],
    ] as const) {
      write(
        build.active_generation,
        parseDocument(markup, { filename, member, lastModified: build.last_modified }),
      );
      db.prepare(`INSERT INTO search_units(id,doc_id,title,heading,body)
        SELECT p.id,p.doc_id,d.title,COALESCE(p.heading,''),p.plain_text
        FROM parts p JOIN active_documents d ON d.id = p.doc_id
        WHERE d.ref_id = ? AND p.searchable = 1 AND p.plain_text <> ''`).run(id);
    }
  });
});

it('verifies incorporated article citations without treating their prefixes as part of the document identity', async () => {
  const calls = [
    'Lov om stikktittel gdpr/a1',
    'lov/2025-01-15-2 gdpr/a1',
    'LOV-2025-01-15-2-gdpr/a1',
    'Lov om stikktittel § gdpr/a1',
    'Lov om stikktittel gdpr/p1/a2',
    'lovdata.no/lov/2025-01-15-2/gdpr/p1/a2',
    'Lov om stikktittel invented/p9/a99999',
  ];
  matchingPayload(await runToolContract(lookupCitation, { citations: calls }), {
    results: calls.map((citation, i) => ({
      citation,
      outcome: 'found',
      availability: i === 6 ? 'not_found' : 'found',
      ...(i < 6 && { provisionCitation: { label: i < 4 ? 'gdpr/a1' : 'gdpr/p1/a2' } }),
    })),
  });
  matchingPayload(await runToolContract(getDocument, { document: refId, part: 'gdpr/p1/a2' }), {
    view: 'text',
    markdown: expect.stringContaining('Prøveceller har vern.'),
  });
});

afterAll(async () => {
  await store.close();
  vi.unstubAllEnvs();
  await rm(directory, { force: true, recursive: true });
});

function matchingPayload(result: Awaited<ReturnType<typeof runToolContract>>, expected: object) {
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toMatchObject(expected);
  const [content] = result.content;
  if (content?.type !== 'text') throw new Error('Expected a formatted JSON result.');
  expect(JSON.parse(content.text)).toMatchObject(expected);
}

it('resolves an exact authored group string and preserves ambiguous and malformed selections', async () => {
  for (const part of ['gdpr', { label: 'gdpr' }]) {
    matchingPayload(await runToolContract(getDocument, { document: refId, part }), {
      view: 'text',
      markdown: expect.stringContaining('Prøveceller har vern.'),
      selection: [{ sourcePath: [0] }],
    });
  }
  matchingPayload(await runToolContract(getDocument, { document: refId, part: 'duplikat' }), {
    partReason: 'ambiguous',
    partCandidates: [{ label: 'duplikat' }, { label: 'duplikat' }],
  });
  matchingPayload(await runToolContract(getDocument, { document: refId, part: 'gdpr ...' }), {
    partReason: 'not_found',
    partCandidates: [],
  });
});

it('collapses title-only documents to one hit and uses a matching column excerpt across pages', async () => {
  matchingPayload(
    await runToolContract(searchText, {
      query: 'stikktittel',
      documents: [refId],
    }),
    {
      total: 1,
      groups: [
        {
          document: { refId },
          hits: [{ position: 1, label: 'gdpr/a1', snippet: 'Lov om ⟦stikktittel⟧' }],
        },
      ],
    },
  );
  matchingPayload(
    await runToolContract(searchText, {
      query: 'stikktittel',
      documents: [refId, secondRefId],
      limit: 1,
      offset: 1,
    }),
    {
      total: 2,
      limit: 1,
      offset: 1,
      groups: [
        {
          document: { refId: secondRefId },
          hits: [{ position: 2, label: '§1', snippet: 'Lov om ⟦stikktittel⟧ del to' }],
        },
      ],
    },
  );
  matchingPayload(
    await runToolContract(searchText, {
      query: 'stikktittel prøveceller',
      documents: [refId],
      limit: 1,
      offset: 0,
    }),
    {
      total: 2,
      groups: [{ hits: [{ position: 1, snippet: expect.stringMatching(/⟦prøveceller⟧/i) }] }],
    },
  );
  matchingPayload(
    await runToolContract(searchText, {
      query: 'prøveceller',
      documents: [refId],
      limit: 1,
      offset: 0,
    }),
    {
      total: 2,
      groups: [{ hits: [{ position: 1, snippet: expect.stringMatching(/⟦prøveceller⟧/i) }] }],
    },
  );
  matchingPayload(
    await runToolContract(searchText, {
      query: 'stikktittel',
      documents: [refId, secondRefId],
      limit: 201,
      offset: 5,
    }),
    { total: 2, limit: 200, requestedLimit: 201, offset: 5, groups: [] },
  );
});
