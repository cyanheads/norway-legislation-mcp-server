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
  { getProvision },
  { lookupCitation },
  { findRegulations },
  { listAmendments },
  { listReference },
  { searchText },
  { documentWriter },
  { parseDocument },
] = await Promise.all([
  import('@/mirror/store.js'),
  import('./mirror-fixture.js'),
  import('@/mcp-server/tools/definitions/get-document.tool.js'),
  import('@/mcp-server/tools/definitions/get-provision.tool.js'),
  import('@/mcp-server/tools/definitions/lookup-citation.tool.js'),
  import('@/mcp-server/tools/definitions/find-regulations.tool.js'),
  import('@/mcp-server/tools/definitions/list-amendments.tool.js'),
  import('@/mcp-server/tools/definitions/list-reference.tool.js'),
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
      <section data-name="kap2A"><h1>Kapittel 2 A. Varsling</h1>
        <article class="legalArticle" data-name="§2A-6" id="p-2a-6"><h2>§ 2 A-6.</h2>
          <p class="legalP" id="p-2a-6-l1">Første ledd i kapittel 2 A.</p>
          <p class="legalP" id="p-2a-6-l2">Andre ledd i kapittel 2 A.</p>
        </article>
      </section>
      <section data-name="kap14A"><h1>Kapittel 14 A. Konkurranse</h1>
        <article class="legalArticle" data-name="§14A-1" id="p-14a-1"><h2>§ 14 A-1.</h2>
          <p class="legalP">Konkurranseklausul.</p>
        </article>
      </section>
    </main></body></html>`;
  const gdprHtml = `<html lang="nb"><body><header class="documentHeader"><dl>
    <dd class="refid">lov/2018-06-15-38</dd><dd class="dokid">NL/lov/2018-06-15-38</dd>
    <dd class="title">Lov om behandling av personopplysninger</dd>
    <dd class="titleShort">Personopplysningsloven</dd><dd class="dateInForce">2018-07-20</dd>
    </dl></header><main class="documentBody">
      <article class="legalArticle" data-name="gdpr/a6" id="gdpr-a6"><h2>Artikkel 6</h2>
        <p class="legalP" id="gdpr-a6-l1">Behandling er bare lovlig dersom ett vilkår er oppfylt.</p>
      </article>
    </main></body></html>`;
  const grunnlovNb = `<html lang="nb"><body><header class="documentHeader"><dl>
    <dd class="refid">lov/1814-05-17</dd><dd class="dokid">NL/lov/1814-05-17</dd>
    <dd class="title">Kongeriket Norges Grunnlov</dd><dd class="dateInForce">1814-05-17</dd>
    </dl></header><main class="documentBody">
      <article class="legalArticle" data-name="§ 100" id="grl-100"><h2>§ 100</h2><p class="legalP">Ytringsfrihet.</p></article>
    </main></body></html>`;
  const grunnlovNn = `<html lang="nn"><body><header class="documentHeader"><dl>
    <dd class="refid">lov/1814-05-17</dd><dd class="dokid">NL/lov/1814-05-17</dd>
    <dd class="title">Kongeriket Noregs grunnlov</dd><dd class="dateInForce">1814-05-17</dd>
    </dl></header><main class="documentBody">
      <article class="legalArticle" data-name="§ 100" id="grl-100"><h2>§ 100</h2><p class="legalP">Ytringsfridom.</p></article>
    </main></body></html>`;
  db.transaction(() => {
    const write = documentWriter(db);
    for (const [member, markup] of [
      ['nl/nl-20260115-002.xml', html],
      ['nl/nl-20180615-038.xml', gdprHtml],
      ['nl/nl-18140517-000.xml', grunnlovNb],
      ['nl/nl-18140517-000-nn.xml', grunnlovNn],
    ] as const) {
      write(
        build.active_generation,
        parseDocument(markup, { filename, member, lastModified: build.last_modified }),
      );
    }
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

it('rejects lists, unreadable labels, missing and ambiguous groups in relationship filters', async () => {
  for (const tool of [findRegulations, listAmendments] as const) {
    for (const section of [
      '§ 14-9 og § 14-10',
      '§ 14-9 første og annet ledd',
      '§ 14-9 (2), (3)',
      '§ 14-9 (2) a, (3)',
      '§ 14-9 første ledd bokstav a, annet ledd',
      '§ 10 nr. 1 bokstav a, nr. 2',
      '§ 14-9 annet ledd første punktum, tredje ledd',
      '§§ 1 til 3',
      'unreadable',
      '§ 2 - 1 2',
      'old-key',
      '§1/ledd',
      'kapittel 99',
      'kapittel VIII',
    ]) {
      failure(
        await runToolContract(tool, { document: refId, section }),
        'invalid_section_filter',
        '§ 4',
      );
    }
  }
});

it('paginates distinct regulations after filtering direct and delegated authority', async () => {
  const input = { document: act, section: 'kapittel I', limit: 1 };
  expect(success(await runToolContract(findRegulations, input))).toMatchObject({
    total: 2,
    nextOffset: 1,
    items: [
      { document: { refId: 'forskrift/2021-02-01-2' }, paths: [{ type: 'direct', section: '§1' }] },
    ],
  });
  expect(success(await runToolContract(findRegulations, { ...input, offset: 1 }))).toMatchObject({
    total: 2,
    items: [
      {
        document: { refId: regulation },
        paths: [
          { type: 'direct', section: '§1' },
          { type: 'via_delegation', section: '§1' },
        ],
      },
    ],
  });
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

it('resolves host-less Lovdata paths, unrooted dokument/eli, and alphanumeric chapter/section labels', async () => {
  const citations = [
    `${refId}/§2-1`,
    `${refId}/kap8`,
    `${refId}/kap2A`,
    `${refId}/§2A-6`,
    `${refId}/§2A-6/ledd/2`,
    `${refId}#p-2a-6`,
    `NL/${refId}/§2-1`,
    `dokument/NL/${refId}/§2-1`,
    `dokument/${refId}`,
    `eli/lov/2026/01/15/2`,
    `eli/lov/2026/01/15/002/§2-1`,
    `eli/lov/1814/05/17/0`,
    `eli/lov/1814/05/17/0/§100`,
    `lov/2018-06-15-38/gdpr/a6`,
    `${refId} § 2-1`,
    `lov/2018-06-15-38 gdpr/a6`,
    `${regulation}/§1`,
    `forskrift/2021-02-10-3/§1`,
    `evil.example/${refId}/§2-1`,
    `http://lovdata.no/${refId}/§2-1`,
    `eli/lov/2023/02/30/1`,
  ];
  const result = success(await runToolContract(lookupCitation, { citations }));
  expect(result).toMatchObject({
    results: [
      {
        outcome: 'found',
        availability: 'found',
        document: { refId },
        provisionCitation: { label: '§ 2-1' },
      },
      {
        outcome: 'found',
        availability: 'found',
        document: { refId },
        provisionCitation: { label: 'Kapittel 8' },
      },
      {
        outcome: 'found',
        availability: 'found',
        document: { refId },
        provisionCitation: { label: 'kap2A' },
      },
      {
        outcome: 'found',
        availability: 'found',
        document: { refId },
        provisionCitation: { elementId: 'p-2a-6' },
      },
      {
        outcome: 'found',
        availability: 'found',
        document: { refId },
        provision: { label: '§2a-6', tail: [{ kind: 'ledd', value: 2 }] },
        provisionCitation: { elementId: 'p-2a-6-l2' },
      },
      {
        outcome: 'found',
        availability: 'found',
        document: { refId },
        provisionCitation: { elementId: 'p-2a-6' },
      },
      {
        outcome: 'found',
        availability: 'found',
        document: { refId },
        provisionCitation: { label: '§ 2-1' },
      },
      {
        outcome: 'found',
        availability: 'found',
        document: { refId },
        provisionCitation: { label: '§ 2-1' },
      },
      { outcome: 'found', document: { refId } },
      { outcome: 'found', document: { refId } },
      {
        outcome: 'found',
        availability: 'found',
        document: { refId },
        provisionCitation: { label: '§ 2-1' },
      },
      { outcome: 'found', document: { refId: 'lov/1814-05-17' } },
      {
        outcome: 'found',
        availability: 'found',
        document: { refId: 'lov/1814-05-17' },
        provisionCitation: { elementId: 'grl-100' },
      },
      {
        outcome: 'found',
        availability: 'found',
        document: { refId: 'lov/2018-06-15-38' },
        provisionCitation: { elementId: 'gdpr-a6' },
      },
      {
        outcome: 'found',
        availability: 'found',
        document: { refId },
        provisionCitation: { label: '§ 2-1' },
      },
      {
        outcome: 'found',
        availability: 'found',
        document: { refId: 'lov/2018-06-15-38' },
        provisionCitation: { elementId: 'gdpr-a6' },
      },
      { outcome: 'found', availability: 'not_found', document: { refId: regulation } },
      { outcome: 'found', availability: 'not_found', document: { refId: regulation } },
      { outcome: 'not_found', match: 'unparsed' },
      { outcome: 'not_found', match: 'unparsed' },
      { outcome: 'not_found', match: 'unparsed' },
    ],
  });

  // Alphanumeric chapter labels and alphanumeric chapter-prefixed section labels.
  for (const [part, sourcePath] of [
    ['kapittel 2A', [3]],
    ['Kapittel 2 A', [3]],
    ['kap2A', [3]],
    ['kapittel 14A', [4]],
    ['§ 2A-6', [3, 1]],
    ['§ 2 A-6', [3, 1]],
    ['§2A-6', [3, 1]],
    ['2A-6', [3, 1]],
    ['§ 14A-1', [4, 1]],
    ['§ 14 A-1', [4, 1]],
  ] satisfies [DocumentPartInput, number[]][]) {
    expect(success(await runToolContract(getDocument, { document: refId, part }))).toMatchObject({
      view: 'text',
      selection: [{ sourcePath }],
    });
  }
  expect(
    success(
      await runToolContract(getProvision, {
        document: refId,
        provisions: ['§ 2A-6 annet ledd', '§ 2 A-6 annet ledd', 'kapittel 2A § 2A-6'],
      }),
    ),
  ).toMatchObject({
    provisions: [
      { outcome: 'found', part: { elementId: 'p-2a-6-l2' } },
      { outcome: 'found', part: { elementId: 'p-2a-6-l2' } },
      { outcome: 'found', part: { elementId: 'p-2a-6' } },
    ],
  });

  // Reject punktum/pkt. subdivision filters in relationship tools while keeping §1/ledd intact.
  expect(parseSectionFilter('§1/ledd')).toEqual(['§1/ledd']);
  for (const section of [
    '§ 1 første punktum',
    '§ 1 1. punktum',
    '§ 1 1. pkt.',
    '§ 1 pkt. 2',
    '§ 1 siste punktum',
    '§ 1/punktum/1',
  ]) {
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

  const refTopic = success(
    await runToolContract(listReference, { topic: 'provision_addresses' }),
  ) as { reference: { entries: { key: string; description: string }[] } };
  const joined = refTopic.reference.entries.map((e) => `${e.key} ${e.description}`).join('\n');
  expect(joined).toContain('punktum');
  expect(joined).toContain('/ledd/');
});

it('resolves space-separated ISO date citations and rejects invalid calendar dates', async () => {
  const citations = [
    'lov 2026-01-15-2',
    'LOV   2026-01-15-002',
    'forskrift 2021-02-10-3',
    'for 2021-02-10-3',
    'FOR 2021-02-10-03',
    'lov 1814-05-17',
    'lov 1814-05-17-nn',
    'lov 2026-01-15-2 § 2-1',
    'lov 2026-01-15-2-§2-1',
    'lov 2026-01-15-2 kapittel 8',
    'lov 2018-06-15-38 gdpr/a6',
    'lov 2018-06-15-38-gdpr/a6',
    'forskrift 2021-02-10-3 § 1',
    'lov 15. januar 2026 nr. 2',
    'lov 2023-02-30-1',
  ];
  const result = success(await runToolContract(lookupCitation, { citations }));
  expect(result).toMatchObject({
    results: [
      { outcome: 'found', document: { refId } },
      { outcome: 'found', document: { refId } },
      { outcome: 'found', document: { refId: regulation } },
      { outcome: 'found', document: { refId: regulation } },
      { outcome: 'found', document: { refId: regulation } },
      { outcome: 'found', document: { refId: 'lov/1814-05-17', language: 'nb' } },
      { outcome: 'found', document: { refId: 'lov/1814-05-17-nn', language: 'nn' } },
      {
        outcome: 'found',
        availability: 'found',
        document: { refId },
        provisionCitation: { label: '§ 2-1' },
      },
      {
        outcome: 'found',
        availability: 'found',
        document: { refId },
        provisionCitation: { label: '§ 2-1' },
      },
      {
        outcome: 'found',
        availability: 'found',
        document: { refId },
        provisionCitation: { label: 'Kapittel 8' },
      },
      {
        outcome: 'found',
        availability: 'found',
        document: { refId: 'lov/2018-06-15-38' },
        provisionCitation: { elementId: 'gdpr-a6' },
      },
      {
        outcome: 'found',
        availability: 'found',
        document: { refId: 'lov/2018-06-15-38' },
        provisionCitation: { elementId: 'gdpr-a6' },
      },
      { outcome: 'found', availability: 'not_found', document: { refId: regulation } },
      { outcome: 'found', document: { refId } },
      { outcome: 'not_found', match: 'unparsed' },
    ],
  });
});

it('resolves dated citations as Lovdata prints them and rejects comma-joined parts as section filters', async () => {
  const citations = [
    'lov av 15. jan. 2020 nr 1 § 1, andre ledd',
    'Lov 15 jan 2020 nr1 § 1 (2)',
    'res. 10 feb 2021 nr. 3',
    'Kgl.res. av 10. februar 2021 nr.3',
    'Lov om prøvearkiv § 1, andre ledd',
    'lov 31. sep. 2023 nr. 1',
    'lov 15. januar 2020 nr1x',
  ];
  const secondParagraph = { label: '§1', tail: [{ kind: 'ledd', value: 2 }] };
  const subdivision = {
    outcome: 'found',
    document: { refId: act },
    provision: secondParagraph,
    availability: 'found',
  };
  expect(success(await runToolContract(lookupCitation, { citations }))).toMatchObject({
    results: [
      subdivision,
      subdivision,
      { outcome: 'found', document: { refId: regulation } },
      { outcome: 'found', document: { refId: regulation } },
      subdivision,
      { outcome: 'not_found', match: 'unparsed' },
      { outcome: 'not_found', match: 'unparsed' },
    ],
  });
  // A trailing comma after a whole section reads as that section, not as an unmatched label.
  expect(parseSectionFilter('§ 14-9,')).toEqual(['§14-9', '14-9']);
  for (const tool of [findRegulations, listAmendments] as const) {
    expect(success(await runToolContract(tool, { document: act, section: '§ 1,' }))).toEqual(
      success(await runToolContract(tool, { document: act, section: '§ 1' })),
    );
  }
  for (const section of ['§ 1, andre ledd', '§ 1 (2) a)']) {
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
    failure(
      await runToolContract(searchText, { cites: { document: act, section } }),
      'invalid_section_filter',
      '§ 4',
    );
  }
});
