/** @fileoverview Resolve published titles containing part markers across all citation inputs. @module tests/tools/whole-title.test */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from '@cyanheads/mcp-ts-core';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const directory = await mkdtemp(join(tmpdir(), 'norlaw-whole-title-'));
vi.stubEnv('NORLAW_MIRROR_DIR', directory);
const [
  { store },
  { documentWriter },
  { parseDocument },
  { seedMirror, act },
  { lookupCitation },
  { getDocument },
  { getProvision },
  { searchText },
  { findRegulations },
  { listAmendments },
] = await Promise.all([
  import('@/mirror/store.js'),
  import('@/mirror/write-document.js'),
  import('@/domain/parse-document.js'),
  import('./mirror-fixture.js'),
  import('@/mcp-server/tools/definitions/lookup-citation.tool.js'),
  import('@/mcp-server/tools/definitions/get-document.tool.js'),
  import('@/mcp-server/tools/definitions/get-provision.tool.js'),
  import('@/mcp-server/tools/definitions/search-text.tool.js'),
  import('@/mcp-server/tools/definitions/find-regulations.tool.js'),
  import('@/mcp-server/tools/definitions/list-amendments.tool.js'),
]);

const instrument = 'lov/2020-01-15-2';
const title = 'Prøvearkivloven § 1';
const short = 'Arkivvedtak del VI';
const ambiguous = 'Forskrift om vedlegg I';
const gazette = 'Prøvearkivloven § 2';

beforeAll(async () => {
  await seedMirror();
  const db = await store.raw();
  const write = documentWriter(db);
  db.transaction(() => {
    for (const [refId, base, language, name, alias, abbreviation, date, member] of [
      [instrument, 'NL', 'nn', title, short, 'PA kap. 3', '2020-01-15', 'nl/whole.xml'],
      ['lov/2024-02-01-1', 'NL', 'nb', ambiguous, short, 'PA art. 4', '2030-01-01', 'nl/later.xml'],
      [
        'lov/2024-02-02-2',
        'NL',
        'nb',
        ambiguous,
        'Sak om § 1 og § 2',
        'PA art. 4',
        '2030-01-01',
        'nl/other.xml',
      ],
      [
        'lov/2024-02-03-3',
        'LTI',
        'nb',
        gazette,
        'Kun i tidende',
        'Tid.',
        '2024-02-03',
        'lti/only.xml',
      ],
      [
        'lov/1814-05-17',
        'NL',
        'nb',
        'Grunnloven del I',
        'Grunnloven',
        'Grl.',
        '1814-05-17',
        'nl/nl-18140517-000.xml',
      ],
      [
        'lov/1814-05-17',
        'NL',
        'nn',
        'Grunnlova',
        'Grunnlova',
        'Grl.',
        '1814-05-17',
        'nl/nl-18140517-000-nn.xml',
      ],
    ] as const) {
      const filename = base === 'NL' ? 'gjeldende-lover.tar.bz2' : 'lovtidend-avd1-2024.tar.bz2';
      const build = db
        .prepare<{ active_generation: number; last_modified: string }>(
          'SELECT active_generation,last_modified FROM packages WHERE filename=?',
        )
        .get(filename);
      if (!build) throw new Error('Expected active fixture package');
      const html = `<html lang="${language}"><header class="documentHeader"><dl>
        <dd class="refid">${refId}</dd><dd class="dokid">${base}/${refId}</dd>
        <dd class="title">${name}</dd><dd class="titleShort">${alias}</dd>
        <dd class="abbreviation">${abbreviation}</dd><dd class="dateInForce">${date}</dd></dl></header>
        <main class="documentBody"><article class="legalArticle" data-name="§ 7"><h2>§ 7</h2>
        <p class="legalP">Vern av <a href="/dokument/NL/${instrument}/§7">arkiv</a>.</p></article></main></html>`;
      write(
        build.active_generation,
        parseDocument(html, { filename, member, lastModified: build.last_modified }),
      );
    }
    db.exec(`INSERT INTO search_units(id,doc_id,title,heading,body)
      SELECT p.id,p.doc_id,d.title,COALESCE(p.heading,''),p.plain_text
      FROM parts p JOIN active_documents d ON d.id=p.doc_id
      WHERE p.searchable=1 AND p.plain_text<>'' AND p.id NOT IN (SELECT id FROM search_units)`);
  });
});

afterAll(async () => {
  await store.close();
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

function success(result: Awaited<ReturnType<typeof runToolContract>>) {
  expect(result.isError).not.toBe(true);
  const [block] = result.content;
  if (block?.type !== 'text') throw new Error('Expected JSON text');
  const data = z.record(z.string(), z.unknown()).parse(result.structuredContent);
  const { notice, ...fields } = data;
  expect(JSON.parse(block.text)).toEqual(fields);
  if (typeof notice === 'string')
    expect(result.content).toContainEqual({ type: 'text', text: expect.stringContaining(notice) });
  return data;
}

it('keeps IDs and genuine citations with explicit sections intact', async () => {
  const citations = [
    instrument,
    'Prøvearkivloven § 3',
    `${act} § 1`,
    'lov 15. januar 2020 nr. 1 § 2',
  ];
  expect(success(await runToolContract(lookupCitation, { citations }))).toMatchObject({
    results: [
      { document: { refId: instrument } },
      ...['§3', '§1', '§2'].map((label) => ({
        document: { refId: act },
        provision: { label },
        availability: 'found',
      })),
    ],
  });
  for (const [document, section, reason] of [
    ['Ukjent lov § ødelagt', undefined, 'invalid_citation_target'],
    ['Prøvearkivloven § 3', '1', 'conflicting_cited_sections'],
  ] as const) {
    const fail = await runToolContract(searchText, { cites: { document, section } });
    expect(fail.structuredContent).toMatchObject({ error: { data: { reason } } });
    expect(fail.content).toContainEqual({
      type: 'text',
      text: expect.stringMatching(/instrument|sections/),
    });
  }
});

it('prefers a qualifying whole title, short title or abbreviation, including genuine ambiguity', async () => {
  const citations = [
    title,
    short,
    'PA kap. 3',
    ambiguous,
    'PA art. 4',
    'Sak om § 1 og § 2',
    gazette,
  ];
  const found = { outcome: 'found', document: { refId: instrument } };
  const shared = {
    outcome: 'ambiguous',
    candidates: [{ refId: 'lov/2024-02-01-1' }, { refId: 'lov/2024-02-02-2' }],
  };
  const result = success(await runToolContract(lookupCitation, { citations }));
  expect(result).toMatchObject({
    results: [
      found,
      found,
      found,
      shared,
      shared,
      { document: { refId: 'lov/2024-02-02-2' } },
      { document: { refId: 'lov/2024-02-03-3' } },
    ],
  });
  expect(result).not.toHaveProperty('results.0.provision');
  expect(result).not.toHaveProperty('results.5.availability');
  expect(
    success(await runToolContract(lookupCitation, { citations: [title, short], language: 'nb' })),
  ).toMatchObject({
    results: [
      { document: { refId: act }, provision: { label: '§1' } },
      { document: { refId: 'lov/2024-02-01-1' } },
    ],
  });
  expect(
    success(
      await runToolContract(lookupCitation, { citations: ['Grunnloven del I'], language: 'nn' }),
    ),
  ).toMatchObject({
    results: [{ document: { refId: 'lov/1814-05-17-nn' } }],
  });
  expect(
    success(
      await runToolContract(lookupCitation, { citations: [gazette], edition: 'consolidated' }),
    ),
  ).toMatchObject({
    results: [{ document: { refId: act }, provision: { label: '§2' } }],
  });
});

it('uses the selected work across readers, relationships and source filters', async () => {
  const document = { refId: instrument };
  expect(
    success(await runToolContract(getDocument, { document: title, part: '§ 7' })),
  ).toMatchObject({ document, view: 'text' });
  expect(
    success(await runToolContract(getProvision, { document: title, provisions: ['§ 7'] })),
  ).toMatchObject({
    document,
    provisions: [{ outcome: 'found' }],
  });
  expect(success(await runToolContract(findRegulations, { document: title }))).toMatchObject({
    act: document,
    total: 0,
  });
  expect(success(await runToolContract(listAmendments, { document: title }))).toMatchObject({
    document,
    total: 0,
  });
  const searched = success(
    await runToolContract(searchText, { query: 'vern', documents: [title] }),
  );
  expect(searched).toMatchObject({ total: 1, groups: [{ document }] });
  expect(searched.notice).toBeUndefined();
});

it('validates the resolved citation target and preserves an explicit target section', async () => {
  for (const document of [title, short]) {
    const response = success(
      await runToolContract(searchText, {
        cites: { document, section: '7' },
        documents: [instrument],
      }),
    );
    expect(response).toMatchObject({
      total: 1,
      unresolved: [],
      groups: [{ document: { refId: instrument } }],
    });
  }
  const multiple = success(await runToolContract(searchText, { cites: { document: ambiguous } }));
  expect(multiple).toMatchObject({ total: 0, unresolved: [{ reason: 'ambiguous' }] });
  const unparsed = success(
    await runToolContract(searchText, { cites: { document: 'Sak om § 1 og § 2' } }),
  );
  expect(unparsed).toMatchObject({ total: 0, unresolved: [] });
});
