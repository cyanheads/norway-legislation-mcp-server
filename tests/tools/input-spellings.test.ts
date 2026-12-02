/** @fileoverview Spelling normalization for source addresses and section filters. @module tests/tools/input-spellings.test */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from '@cyanheads/mcp-ts-core';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { DocumentPartInput } from '@/lookup/document-view.js';
import { parseSectionFilter } from '@/lookup/parse-section-filter.js';

const directory = await mkdtemp(join(tmpdir(), 'norlaw-input-spellings-'));
vi.stubEnv('NORLAW_MIRROR_DIR', directory);
const [
  { store },
  { act, amendment, regulation, seedMirror },
  { getDocument },
  { lookupCitation },
  { findRegulations },
  { listAmendments },
  { searchText },
  { documentWriter },
  { parseDocument },
] = await Promise.all([
  import('@/mirror/store.js'),
  import('./mirror-fixture.js'),
  import('@/mcp-server/tools/definitions/get-document.tool.js'),
  import('@/mcp-server/tools/definitions/lookup-citation.tool.js'),
  import('@/mcp-server/tools/definitions/find-regulations.tool.js'),
  import('@/mcp-server/tools/definitions/list-amendments.tool.js'),
  import('@/mcp-server/tools/definitions/search-text.tool.js'),
  import('@/mirror/write-document.js'),
  import('@/domain/parse-document.js'),
]);

const refId = 'lov/2026-01-15-2';
const filename = 'gjeldende-lover.tar.bz2';

beforeAll(async () => {
  await seedMirror();
  const db = await store.raw();
  const build = db
    .prepare<{ active_generation: number; last_modified: string }>(
      'SELECT active_generation,last_modified FROM packages WHERE filename = ?',
    )
    .get(filename);
  if (!build) throw new Error('Expected a readable laws package.');
  const html = `<html lang="nb"><body><header class="documentHeader"><dl>
    <dd class="refid">${refId}</dd><dd class="dokid">NL/${refId}</dd>
    <dd class="title">Lov om prøvenumre</dd><dd class="dateInForce">2025-01-01</dd>
    </dl></header><main class="documentBody">
      <section data-name="Kapittel 8">
        <article class="legalArticle" data-name="§ 2-1"><h2>§ 2-1. Numeralprøve</h2><p>Arabisk hoveddel.</p></article>
        <article class="legalArticle" data-name="§ 2-2"><h2>§ 2-2. Neste paragraf</h2><p>Neste paragraf.</p></article>
        <section data-name="Kapittel VIII"><p>Romersk underdel.</p></section>
      </section>
      <section data-name="Kapittel 7"><p>Arabisk sju.</p></section>
      <section data-name="Kapittel 9"><section data-name="Kapittel VIII">
        <p>En annen romersk underdel.</p>
      </section></section>
    </main></body></html>`;
  db.transaction(() => {
    documentWriter(db)(
      build.active_generation,
      parseDocument(html, {
        filename,
        member: 'nl/nl-20260115-002.xml',
        lastModified: build.last_modified,
      }),
    );
    db.prepare(
      `INSERT INTO search_units(id,doc_id,title,heading,body)
       SELECT p.id,p.doc_id,d.title,COALESCE(p.heading,''),p.plain_text
       FROM parts p JOIN active_documents d ON d.id = p.doc_id
       WHERE d.ref_id = ? AND p.searchable = 1 AND p.plain_text <> ''`,
    ).run(refId);
  });
});

afterAll(async () => {
  await store.close();
  vi.unstubAllEnvs();
  await rm(directory, { force: true, recursive: true });
});

type Contract = Awaited<ReturnType<typeof runToolContract>>;

function success(result: Contract) {
  expect(result.isError).not.toBe(true);
  const [block] = result.content;
  if (block?.type !== 'text') throw new Error('Expected formatted JSON.');
  const structured = z.record(z.string(), z.unknown()).parse(result.structuredContent);
  const { notice, ...data } = structured;
  expect(JSON.parse(block.text)).toEqual(data);
  if (typeof notice === 'string')
    expect(result.content).toContainEqual({ type: 'text', text: expect.stringContaining(notice) });
  return data;
}

function failure(result: Contract, reason: string, recovery: string) {
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    error: { data: { reason, recovery: { hint: expect.stringContaining(recovery) } } },
  });
  expect(result.content).toContainEqual({ type: 'text', text: expect.stringContaining(recovery) });
}

it('keeps existing marked section filters, empty pages and range spellings', async () => {
  const found = success(await runToolContract(findRegulations, { document: act, section: '§ 1' }));
  expect(found).toMatchObject({
    total: 2,
    items: expect.arrayContaining([
      expect.objectContaining({ document: expect.objectContaining({ refId: regulation }) }),
    ]),
  });
  const amendments = success(
    await runToolContract(listAmendments, { document: act, section: '§ 1' }),
  );
  expect(amendments).toMatchObject({ total: 1, items: [{ amendingRefId: amendment }] });
  expect(
    success(await runToolContract(listAmendments, { document: act, section: '§ 1', offset: 1 })),
  ).toMatchObject({ total: 1, items: [] });
  for (const part of [
    '§ 2-1–§ 2-2',
    '§ 2–1–§ 2–2',
    '§ 2-1 til § 2-2',
    '§ 2-1 - § 2-2',
    {
      from: { label: '§ 2-1' },
      to: { label: '§ 2-2' },
    },
  ]) {
    expect(success(await runToolContract(getDocument, { document: refId, part }))).toMatchObject({
      view: 'text',
      selection: [{ sourcePath: [0, 0] }, { sourcePath: [0, 1] }],
    });
  }
});

it('accepts bare sections in both relationship tools and rejects an addressed subdivision', async () => {
  expect(parseSectionFilter('§1/ledd')).toEqual(['§1/ledd']);
  const found = success(await runToolContract(findRegulations, { document: act, section: '1' }));
  expect(found).toMatchObject({
    total: 2,
    items: expect.arrayContaining([
      expect.objectContaining({ document: expect.objectContaining({ refId: regulation }) }),
    ]),
  });
  const amendments = success(
    await runToolContract(listAmendments, { document: act, section: '1' }),
  );
  expect(amendments).toMatchObject({ total: 1, items: [{ amendingRefId: amendment }] });
  for (const section of ['§ 1 andre ledd', '§ 1 bokstav a', '§ 1/ledd/2']) {
    failure(
      await runToolContract(findRegulations, { document: act, section }),
      'invalid_section_filter',
      '§ 4',
    );
    failure(
      await runToolContract(listAmendments, { document: act, section }),
      'invalid_section_filter',
      '§ 4',
    );
  }
});

it('matches section signs in full text while preserving operators and invalid expressions', async () => {
  const input = { documents: [refId], limit: 1 };
  const plain = success(
    await runToolContract(searchText, { ...input, query: '2-1 AND numeralprøve' }),
  );
  const withSection = success(
    await runToolContract(searchText, { ...input, query: '§2-1 AND numeralprøve' }),
  );
  expect(withSection).toMatchObject({
    groups: [{ document: { refId }, hits: [{ snippet: expect.stringMatching(/numeralprøve/i) }] }],
  });
  expect(withSection.groups).toEqual(plain.groups);
  for (const query of ['§', '§ 2-1 OR', '§ 2-1 + numeralprøve'])
    failure(
      await runToolContract(searchText, { ...input, query }),
      'invalid_fts_query',
      'quoted phrase',
    );
});

it('resolves both schemeless Lovdata hosts and inline provision codes safely', async () => {
  const citations = [
    'https://lovdata.no/lov/2026-01-15-2/§2-1',
    'lovdata.no/lov/2026-01-15-2/§2-1',
    'www.lovdata.no/lov/2026-01-15-2/§2-1',
    'LOV-2026-01-15-2-§2-1',
    'FOR-2021-02-10-3-§1',
    'https://lovdata.no.example.org/lov/2026-01-15-2/§2-1',
    'https://lovdata.no@evil.example/lov/2026-01-15-2/§2-1',
  ];
  const result = success(await runToolContract(lookupCitation, { citations }));
  expect(result).toMatchObject({
    results: [
      ...Array(4).fill({
        outcome: 'found',
        availability: 'found',
        document: { refId },
        provisionCitation: { label: '§ 2-1' },
      }),
      { outcome: 'found', availability: 'not_found', document: { refId: regulation } },
      { outcome: 'not_found', match: 'unparsed' },
      { outcome: 'not_found', match: 'unparsed' },
    ],
  });
});

it('prefers the written group numeral after path filtering and keeps true ambiguity', async () => {
  for (const [part, sourcePath] of [
    ['kapittel 8', [0]],
    [{ label: 'kapittel 8', chapterPath: ['kapittel 9'] }, [2, 0]],
    ['kapittel VII', [1]],
    ['§ 2–1', [0, 0]],
    ['§ 2—1', [0, 0]],
  ] satisfies [DocumentPartInput, number[]][]) {
    const result = await runToolContract(getDocument, { document: refId, part });
    expect(success(result)).toMatchObject({ view: 'text', selection: [{ sourcePath }] });
  }
  const result = success(
    await runToolContract(getDocument, { document: refId, part: 'kapittel VIII' }),
  );
  expect(result).toMatchObject({
    partReason: 'ambiguous',
    partCandidates: [{ locator: { sourcePath: [0, 2] } }, { locator: { sourcePath: [2, 0] } }],
  });
});
