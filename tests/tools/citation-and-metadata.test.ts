/** @fileoverview Citation boundaries and indexed metadata filter contracts. @module tests/tools/citation-and-metadata.test */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const directory = await mkdtemp(join(tmpdir(), 'norlaw-citation-metadata-'));
vi.stubEnv('NORLAW_MIRROR_DIR', directory);
const [{ store }, { act, seedMirror }, { lookupCitation }, { searchDocuments }] = await Promise.all(
  [
    import('@/mirror/store.js'),
    import('./mirror-fixture.js'),
    import('@/mcp-server/tools/definitions/lookup-citation.tool.js'),
    import('@/mcp-server/tools/definitions/search-documents.tool.js'),
  ],
);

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
