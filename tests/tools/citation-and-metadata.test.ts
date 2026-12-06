/** @fileoverview Citation boundaries and indexed metadata filter contracts. @module tests/tools/citation-and-metadata.test */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const directory = await mkdtemp(join(tmpdir(), 'norlaw-citation-metadata-'));
vi.stubEnv('NORLAW_MIRROR_DIR', directory);
const [
  { store },
  { parseDocument },
  { documentWriter },
  { documentParts, selectPart },
  { act, seedMirror },
  { lookupCitation },
  { searchDocuments },
] = await Promise.all([
  import('@/mirror/store.js'),
  import('@/domain/parse-document.js'),
  import('@/mirror/write-document.js'),
  import('@/lookup/select-part.js'),
  import('./mirror-fixture.js'),
  import('@/mcp-server/tools/definitions/lookup-citation.tool.js'),
  import('@/mcp-server/tools/definitions/search-documents.tool.js'),
]);

beforeAll(seedMirror);
afterAll(async () => {
  await store.close();
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

function verifySurfaces(result: Awaited<ReturnType<typeof runToolContract>>, expected: object) {
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toMatchObject(expected);
  const [content] = result.content;
  if (content?.type !== 'text') throw new Error('Expected a formatted tool result.');
  expect(JSON.parse(content.text)).toMatchObject(expected);
}

it('separates printed groups and nested parts from instrument citations', async () => {
  const citations = [
    'Lov om prøvearkiv\tDel\u00a0II, § 1 andre ledd',
    'Lov 15. januar 2020 nr. 1 om prøvearkiv  Vedlegg 2',
    'Lov om prøvearkiv   Kap. 1 § 1 andre ledd',
    'Lov om del av et vedlegg',
  ];
  verifySurfaces(await runToolContract(lookupCitation, { citations }), {
    results: [
      {
        outcome: 'found',
        document: { refId: act },
        provision: { label: '§1', chapterPath: ['delII'], tail: [{ kind: 'ledd', value: 2 }] },
        availability: 'not_found',
      },
      {
        outcome: 'found',
        document: { refId: act },
        provision: { label: 'vedlegg2' },
        availability: 'not_found',
      },
      {
        outcome: 'found',
        document: { refId: act },
        provision: { label: '§1', chapterPath: ['kap1'], tail: [{ kind: 'ledd', value: 2 }] },
        availability: 'found',
      },
      { outcome: 'not_found', match: 'unmatched' },
    ],
  });
});

it('requires every title and place token, with fixed SQL for each filter', async () => {
  const db = await store.raw();
  const prepare = vi.spyOn(db, 'prepare');
  const edition = 'promulgated';
  const localRef = 'forskrift/2024-03-08-4';
  try {
    for (const [query, appliesTo] of [
      ['prøvearkiv', 'prøvevik'],
      ['prøvearkiv lokal prøvearkiv', 'kommune prøvevik kommune'],
    ]) {
      verifySurfaces(await runToolContract(searchDocuments, { edition, query, appliesTo }), {
        total: 1,
        items: [{ refId: localRef }],
      });
    }
    const countQueries = prepare.mock.calls
      .map(([sql]) => sql)
      .filter((sql) => sql.startsWith('SELECT COUNT(*) AS n FROM active_documents'));
    expect(countQueries).toHaveLength(2);
    expect(countQueries[1]).toBe(countQueries[0]);
    const plan = db
      .prepare<{ detail: string }>(`EXPLAIN QUERY PLAN ${countQueries[0]}`)
      .all(edition, 0, '["provearkiv"]', '["provevik"]')
      .map(({ detail }) => detail);
    expect(plan).toContainEqual(expect.stringContaining('title_terms_reverse'));
    expect(plan).toContainEqual(expect.stringContaining('place_terms_reverse'));
  } finally {
    prepare.mockRestore();
  }

  for (const [query, appliesTo] of [
    ['prøvearkiv tilsyn', 'prøvevik kommune'],
    ['lokal prøvearkiv', 'prøvevik fylke'],
  ]) {
    const result = await runToolContract(searchDocuments, { edition, query, appliesTo });
    verifySurfaces(result, { total: 0, items: [] });
    expect(result.structuredContent).toMatchObject({
      notice: expect.stringContaining('Try a broader status'),
    });
    expect(result.content).toContainEqual({
      type: 'text',
      text: expect.stringContaining('Try a broader status'),
    });
  }

  verifySurfaces(
    await runToolContract(searchDocuments, {
      edition,
      query: 'lokal prøvearkiv',
      appliesTo: 'kommune prøvevik',
      offset: 2,
      limit: 501,
    }),
    { total: 1, offset: 2, requestedLimit: 501, limit: 500, items: [] },
  );

  const invalid = await runToolContract(searchDocuments, { edition, appliesTo: '…' });
  expect(invalid.isError).toBe(true);
  expect(invalid.structuredContent).toMatchObject({ error: { data: { reason: 'empty_terms' } } });
  expect(invalid.content).toContainEqual({
    type: 'text',
    text: expect.stringContaining('Supply at least one letter or digit in search terms.'),
  });
});

it('resolves named-group URL anchors by label when elementId differs while keeping exact elementId priority', async () => {
  const db = await store.raw();
  const build = '2025-11-01T00:00:00.000Z';
  const filename = 'gjeldende-lover.tar.bz2';
  const generation = Number(
    db
      .prepare<{ active_generation: number }>(
        'SELECT active_generation FROM packages WHERE filename = ?',
      )
      .get(filename)?.active_generation,
  );
  const write = documentWriter(db);
  db.transaction(() => {
    write(
      generation,
      parseDocument(
        `<html lang="nb"><header class="documentHeader"><dl><dd class="refid">lov/2018-06-15-38</dd><dd class="dokid">NL/lov/2018-06-15-38</dd><dd class="title">Personopplysningsloven</dd><dd class="dateInForce">2018-07-20</dd></dl></header><main class="documentBody"><section data-name="gdpr" id="kapittel-10"><h1>GDPR</h1><article class="legalArticle" data-name="gdpr/a6" id="kapittel-10-artikkel-6"><h2>Artikkel 6</h2><p class="legalP">Behandlingens lovlighet.</p></article></section><section data-name="vedlegg" id="vedlegg-id"><h1>Vedlegg</h1></section><section data-name="vedlegg-id" id="annet-id"><h1>Label kollisjon</h1></section></main></html>`,
        { filename, member: 'nl/nl-20180615-038.xml', lastModified: build },
      ),
    );
    write(
      generation,
      parseDocument(
        `<html lang="nb"><header class="documentHeader"><dl><dd class="refid">lov/1992-11-27-109</dd><dd class="dokid">NL/lov/1992-11-27-109</dd><dd class="title">EØS-loven</dd><dd class="dateInForce">1994-01-01</dd></dl></header><main class="documentBody"><section data-name="eøsl" id="kapittel-1"><h1>Avtale om EØS</h1><article class="legalArticle" data-name="eøsl/a1" id="kapittel-1-artikkel-1"><h2>Artikkel 1</h2><p class="legalP">Formål.</p></article></section></main></html>`,
        { filename, member: 'nl/nl-19921127-109.xml', lastModified: build },
      ),
    );
  });

  verifySurfaces(
    await runToolContract(lookupCitation, {
      citations: [
        'https://lovdata.no/lov/2018-06-15-38/gdpr',
        '/lov/2018-06-15-38/GDPR',
        'https://lovdata.no/lov/1992-11-27-109/eøsl',
        'https://lovdata.no/lov/2018-06-15-38/vedlegg-id',
      ],
    }),
    {
      results: [
        {
          outcome: 'found',
          availability: 'found',
          provision: { label: 'gdpr', elementId: 'gdpr' },
          provisionCitation: { label: 'gdpr', elementId: 'kapittel-10' },
        },
        {
          outcome: 'found',
          availability: 'found',
          provision: { label: 'GDPR', elementId: 'GDPR' },
          provisionCitation: { label: 'gdpr', elementId: 'kapittel-10' },
        },
        {
          outcome: 'found',
          availability: 'found',
          provision: { label: 'eøsl', elementId: 'eøsl' },
          provisionCitation: { label: 'eøsl', elementId: 'kapittel-1' },
        },
        {
          outcome: 'found',
          availability: 'found',
          provisionCitation: { label: 'vedlegg', elementId: 'vedlegg-id' },
        },
      ],
    },
  );

  const doc = db
    .prepare<Parameters<typeof documentParts>[1]>(
      "SELECT * FROM active_documents WHERE ref_id = 'lov/2018-06-15-38'",
    )
    .get();
  if (!doc) throw new Error('Expected seeded GDPR document');
  const parts = documentParts(db, doc);
  expect(selectPart(parts, doc, { label: 'gdpr', elementId: 'wrong-id' })).toEqual({
    kind: 'not_found',
  });
});
