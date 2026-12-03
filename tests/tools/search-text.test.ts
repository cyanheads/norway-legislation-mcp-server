/** @fileoverview Full-text grammar and authored-link search contracts. @module tests/tools/search-text */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { ftsExpression } from '@/search/fts-expression.js';

const directory = await mkdtemp(join(tmpdir(), 'norlaw-text-search-'));
vi.stubEnv('NORLAW_MIRROR_DIR', directory);
const [
  { searchText },
  { getProvision },
  { store },
  { seedMirror, act },
  { parseDocument },
  { documentWriter },
] = await Promise.all([
  import('@/mcp-server/tools/definitions/search-text.tool.js'),
  import('@/mcp-server/tools/definitions/get-provision.tool.js'),
  import('@/mirror/store.js'),
  import('./mirror-fixture.js'),
  import('@/domain/parse-document.js'),
  import('@/mirror/write-document.js'),
]);

const citing = 'lov/2025-01-15-2';
const gazette = 'lovtidend-avd1-2024.tar.bz2';
const laws = 'gjeldende-lover.tar.bz2';
const instrument = { document: 'Prøvearkivloven' };
const cites = { ...instrument, section: '§ 1' };

beforeAll(async () => {
  await seedMirror();
  const db = await store.raw();
  const write = documentWriter(db);
  const body = `<section data-name="Del A"><section data-name="Kapittel 1">
    <article class="legalArticle" data-name="§ 5"><h2>§ 5</h2><ul><li><p class="legalP">Vern følger <a href="/lov/2020-01-15-1/§1/ledd/2">§ 1 andre ledd</a> og <a href="/lov/2020-01-15-1/1">§ 1</a>.</p></li></ul></article>
    <article class="legalArticle" data-name="§ 6"><h2>§ 6</h2><p>Vern følger <a href="/lov/2020-01-15-1">Prøvearkivloven</a> eller <a href="/lov/2024-04-15-2/§1">en annen § 1</a>.</p></article>
    </section></section>`;
  db.transaction(() => {
    for (const { filename, base, member, refId, markup } of [
      { filename: laws, base: 'NL', member: 'nl/nl-20250115-002.xml', refId: citing, markup: body },
      {
        filename: laws,
        base: 'NL',
        member: 'nl/nl-20200115-001-test.xml',
        refId: 'lov/2020-01-15-1-test',
        markup: '<p>Særskilt lovtekst.</p>',
      },
      {
        filename: gazette,
        base: 'LTI',
        member: 'lti/2024/nl-20240416-001.xml',
        refId: 'lov/2024-04-16-1',
        markup: '<p>Vern følger <a href="/lov/2020-01-15-1/§1">§ 1</a>.</p>',
      },
    ]) {
      const build = db
        .prepare<{ active_generation: number; last_modified: string }>(
          'SELECT active_generation,last_modified FROM packages WHERE filename=?',
        )
        .get(filename);
      if (!build) throw new Error('Expected an active fixture package.');
      const html = `<header class="documentHeader"><dl><dd class="refid">${refId}</dd><dd class="dokid">${base}/${refId}</dd><dd class="title">Vern i prøvearkivet</dd><dd class="dateInForce">2024-05-01</dd></dl></header><main class="documentBody">${markup}</main>`;
      write(
        build.active_generation,
        parseDocument(html, { filename, member, lastModified: build.last_modified }),
      );
      db.prepare(`INSERT INTO search_units(id,doc_id,title,heading,body)
        SELECT p.id,p.doc_id,d.title,COALESCE(p.heading,''),p.plain_text FROM parts p
        JOIN active_documents d ON d.id=p.doc_id WHERE d.ref_id=? AND p.searchable=1 AND p.plain_text<>''`).run(
        refId,
      );
    }
  });
});
afterAll(async () => {
  await store.close();
  vi.unstubAllEnvs();
  await rm(directory, { force: true, recursive: true });
});

function success(result: Awaited<ReturnType<typeof runToolContract>>, expected: object) {
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toMatchObject(expected);
  const [content] = result.content;
  if (content?.type !== 'text') throw new Error('Expected a formatted JSON result.');
  const structured: { notice?: unknown } = result.structuredContent ?? {};
  const { notice, ...data } = structured;
  expect(JSON.parse(content.text)).toEqual(data);
  if (typeof notice === 'string') {
    expect(result.content).toContainEqual({ type: 'text', text: expect.stringContaining(notice) });
  }
  return result.structuredContent;
}

function failure(
  result: Awaited<ReturnType<typeof runToolContract>>,
  reason: string,
  hint: string,
) {
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({ error: { data: { reason } } });
  expect(result.content).toContainEqual({ type: 'text', text: expect.stringContaining(hint) });
}

it('preserves full-text expressions and the ranked text-only reply', async () => {
  expect(ftsExpression('§ 14-9 AND ("fast ansettelse" OR prøvecell*) NOT vikar')).toBe(
    '"14-9" AND ( "fast ansettelse" OR "prøvecell"* ) NOT "vikar"',
  );
  const result = await runToolContract(searchText, {
    query: '"Måker og skjærgård" OR utvide*',
    documents: [act],
    limit: 1,
  });
  success(result, {
    total: 2,
    limit: 1,
    offset: 0,
    nextOffset: 1,
    unresolved: [],
    ranking:
      'Local FTS5 BM25 weights title 4, heading 2 and body 1. Excerpts come from a matching title, heading or body and mark matches with ⟦ and ⟧.',
    groups: [
      {
        document: { refId: act },
        hits: [{ position: 1, snippet: '§ 2 Prøvearkivet ⟦utvides⟧ i 2028.' }],
      },
    ],
  });
  failure(
    await runToolContract(searchText, { query: 'prøveceller + vern' }),
    'invalid_fts_query',
    'Use words, a quoted phrase',
  );
});

it('accepts ordinary punctuation and Norwegian phrases', async () => {
  for (const [query, plain] of [
    ['gjeldende mv.', 'gjeldende mv'],
    ['midlertidig ansettelse, vikariat', 'midlertidig ansettelse vikariat'],
    ['jf. § 14-9', 'jf § 14-9'],
    ['plan/bygg', 'plan bygg'],
    ['vikariat?', 'vikariat'],
    ['fast: ansettelse', 'fast ansettelse'],
    ['«Måker og skjærgård»', '"Måker og skjærgård"'],
    ['«Sitert "ord"»', '"Sitert ""ord"""'],
  ] as const) {
    expect.soft(ftsExpression(query)).toBe(ftsExpression(plain));
  }
  const normal = await runToolContract(searchText, {
    query: '"Måker og skjærgård"',
    documents: [act],
  });
  const punctuated = await runToolContract(searchText, {
    query: '«Måker og skjærgård»',
    documents: [act],
  });
  expect(punctuated.structuredContent).toEqual(normal.structuredContent);
  expect(punctuated.content).toEqual(normal.content);
});

it('identifies misplaced syntax and keeps the grammar bounded', async () => {
  for (const [query, place] of [
    ['body:vikariat', 'position 5'],
    ['vikariat AND', 'position 13'],
    ['(vikariat', 'position 10'],
    ['«vikariat', 'position 1'],
    ['"vikariat', 'position 1'],
    ['vikariat *', 'position 10'],
    ['vikariat**', 'position 10'],
    ['.,/?', 'position 5'],
  ] as const) {
    const result = await runToolContract(searchText, { query });
    failure(result, 'invalid_fts_query', 'Use words, a quoted phrase');
    expect(result.content).toContainEqual({ type: 'text', text: expect.stringContaining(place) });
  }
});

it('matches distinct searchable passages and intersects link and text filters', async () => {
  const first = success(await runToolContract(searchText, { cites, limit: 1 }), {
    total: 1,
    unresolved: [],
    groups: [
      {
        document: { refId: citing },
        hits: [
          {
            label: '§ 5',
            locator: { sourcePath: [0, 0, 0] },
            position: 1,
            snippet: expect.stringContaining('andre ledd'),
            wholeBody: false,
          },
        ],
      },
    ],
  });
  const group = searchText.output.parse(first).groups[0];
  const hit = group?.hits[0];
  if (!group || !hit) throw new Error('Expected the cited passage.');
  expect(hit.snippet).not.toMatch(/[⟦⟧]/u);
  success(
    await runToolContract(getProvision, {
      document: group.document.recordId,
      provisions: [hit.locator],
    }),
    { provisions: [{ outcome: 'found' }] },
  );
  expect(
    (await runToolContract(searchText, { cites: { ...cites, section: '1' }, limit: 1 }))
      .structuredContent,
  ).toEqual(first);
  success(await runToolContract(searchText, { cites: instrument, limit: 1, offset: 1 }), {
    total: 2,
    groups: [{ hits: [{ label: '§ 6', position: 2 }] }],
  });
  success(await runToolContract(searchText, { query: 'vern', cites }), {
    total: 1,
    groups: [{ hits: [{ label: '§ 5', snippet: expect.stringMatching(/⟦vern⟧/iu) }] }],
  });
  success(await runToolContract(searchText, { query: 'skjærgård', cites }), {
    total: 0,
    groups: [],
  });
  success(await runToolContract(searchText, { cites, limit: 500, offset: 1 }), {
    total: 1,
    groups: [],
    limit: 200,
    requestedLimit: 500,
    offset: 1,
  });
  success(await runToolContract(searchText, { cites, edition: 'promulgated', kinds: ['law'] }), {
    total: 1,
    groups: [{ document: { refId: 'lov/2024-04-16-1' }, hits: [{ wholeBody: true }] }],
  });
});

it('reports unavailable targets without widening hits and validates link-only input', async () => {
  success(
    await runToolContract(searchText, { query: 'vern', cites: { document: 'manglende dokument' } }),
    {
      total: 0,
      groups: [],
      unresolved: [{ input: 'manglende dokument', reason: 'not_found' }],
    },
  );
  success(await runToolContract(searchText, { cites, documents: [act] }), { total: 0, groups: [] });
  failure(
    await runToolContract(searchText, {}),
    'missing_search_criteria',
    'Provide query, cites, or both.',
  );
  failure(
    await runToolContract(searchText, { cites: { ...cites, section: '§ 1 andre ledd' } }),
    'invalid_section_filter',
    'Supply only the section label',
  );
});

it('retains date-code instrument lookups and ordinary absence guidance', async () => {
  const instrumentReply = success(await runToolContract(searchText, { cites: instrument }), {
    total: 2,
  });
  expect(
    (await runToolContract(searchText, { cites: { document: 'LOV-2020-01-15-1' } }))
      .structuredContent,
  ).toEqual(instrumentReply);
  success(await runToolContract(searchText, { query: 'zzznoresult', documents: [act] }), {
    total: 0,
    groups: [],
    notice: 'Try Bokmål or Nynorsk spelling, a word prefix with *, or a wider status filter.',
  });
});

it('honors embedded whole-section addresses and equivalent explicit criteria', async () => {
  const reply = success(await runToolContract(searchText, { cites, limit: 1 }), {
    total: 1,
    groups: [{ hits: [{ locator: { sourcePath: [0, 0, 0] } }] }],
  });
  for (const document of [
    'lovdata.no/lov/2020-01-15-1/§1',
    'Prøvearkivloven § 1',
    'LOV-2020-01-15-1-§1',
  ]) {
    for (const target of [{ document }, { document, section: '1' }]) {
      expect(
        success(await runToolContract(searchText, { cites: target, limit: 1 }), { total: 1 }),
      ).toEqual(reply);
    }
  }
  success(await runToolContract(searchText, { cites: { document: 'LOV-2020-01-15-1-test-§1' } }), {
    total: 0,
    unresolved: [],
  });
});

it('rejects conflicting and unrepresentable embedded citation selectors', async () => {
  failure(
    await runToolContract(searchText, {
      cites: { document: 'Prøvearkivloven § 1', section: '§ 2' },
    }),
    'conflicting_cited_sections',
    'Use the same whole section',
  );
  for (const document of [
    'Prøvearkivloven § 1 andre ledd',
    'Prøvearkivloven kapittel 1 § 1',
    'Prøvearkivloven kapittel 1',
    'lovdata.no/lov/2020-01-15-1#element-only',
    'lovdata.no/lov/2020-01-15-1/§1/ledd/2',
    'Prøvearkivloven § ødelagt',
    'Ukjent lov § ødelagt',
  ]) {
    failure(
      await runToolContract(searchText, { cites: { document } }),
      'invalid_citation_target',
      'Supply an instrument or one whole section',
    );
  }
  failure(
    await runToolContract(searchText, { cites: { ...instrument, section: 'kapittel 2' } }),
    'invalid_citation_target',
    'Supply an instrument or one whole section',
  );
});

it('offers recovery for the filters actually used', async () => {
  success(await runToolContract(searchText, { query: 'vern', documents: ['ukjent lov'] }), {
    total: 0,
    unresolved: [{ input: 'ukjent lov' }],
    notice: expect.stringContaining('Resolve the source documents'),
  });
  success(await runToolContract(searchText, { cites: instrument, documents: [act] }), {
    total: 0,
    notice: 'Check the source scope and filters for passages linking to the cited instrument.',
  });
  success(await runToolContract(searchText, { query: 'zzznoresult', cites }), {
    total: 0,
    notice: expect.stringContaining('Try a broader text query'),
  });
});

it('backfills links for active and staged generations without changing their locators', async () => {
  const db = await store.raw();
  const built = '2026-02-01T00:00:00Z';
  const staged = Number(
    db
      .prepare(
        'INSERT INTO generations(filename,last_modified,size_bytes,built_at,parser_version) VALUES (?,?,?, ?,?)',
      )
      .run(laws, built, 768, built, 6).lastInsertRowid,
  );
  const replacement = parseDocument(
    `<header class="documentHeader"><dl><dd class="refid">${citing}</dd><dd class="dokid">NL/${citing}</dd><dd class="title">Oppdatert vern</dd><dd class="dateInForce">2024-05-01</dd></dl></header><main class="documentBody"><article class="legalArticle" data-name="§ 7"><p>Se <a href="/lov/2020-01-15-1/§1">§ 1</a>.</p></article></main>`,
    { filename: laws, member: 'nl/nl-20250115-002.xml', lastModified: built },
  );
  const target = parseDocument(
    `<header class="documentHeader"><dl><dd class="refid">${act}</dd><dd class="dokid">NL/${act}</dd><dd class="title">Lov om prøvearkiv</dd><dd class="titleShort">Prøvearkivloven</dd></dl></header><main class="documentBody"><p>Prøvearkiv.</p></main>`,
    { filename: laws, member: 'nl/nl-20200115-001.xml', lastModified: built },
  );
  const write = documentWriter(db);
  db.transaction(() => {
    write(staged, replacement);
    write(staged, target);
  });
  const input = { cites };
  const indexed = success(await runToolContract(searchText, input), {
    total: 1,
    groups: [{ hits: [{ label: '§ 5' }] }],
  });
  const links =
    'SELECT part_id,target_ref_id,section_key FROM part_links ORDER BY part_id,target_ref_id,section_key';
  const originalEdges = db.prepare(links).all();
  // Recreate the version-2 layout on the disposable fixture, retaining every source row.
  db.exec('DROP TABLE part_links; UPDATE schema_version SET version=2');
  await store.close();
  const migrated = await store.raw();
  expect(migrated.prepare(links).all()).toEqual(originalEdges);
  expect((await runToolContract(searchText, input)).structuredContent).toEqual(indexed);

  migrated.transaction(() => {
    const prior = migrated
      .prepare<{ active_generation: number }>(
        'SELECT active_generation FROM packages WHERE filename=?',
      )
      .get(laws);
    if (!prior) throw new Error('Expected the active laws generation.');
    migrated
      .prepare(
        'DELETE FROM search_units WHERE doc_id IN (SELECT id FROM documents WHERE generation_id=?)',
      )
      .run(prior.active_generation);
    migrated.prepare('UPDATE packages SET active_generation=? WHERE filename=?').run(staged, laws);
    migrated.prepare('DELETE FROM generations WHERE id=?').run(prior.active_generation);
  });
  success(await runToolContract(searchText, input), {
    total: 1,
    groups: [
      {
        hits: [
          {
            label: '§ 7',
            locator: { sourcePath: [0], build: { lastModified: built, parserVersion: 6 } },
          },
        ],
      },
    ],
  });
});
