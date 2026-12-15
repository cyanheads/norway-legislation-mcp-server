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
const aml = 'lov/2005-06-17-62';
const titleOnlyAct = 'lov/2015-04-24-20';
const secondTitleOnlyAct = 'lov/2016-05-20-10';
const gazette = 'lovtidend-avd1-2024.tar.bz2';
const laws = 'gjeldende-lover.tar.bz2';
const central = 'gjeldende-sentrale-forskrifter.tar.bz2';
const celex = '32016R0679';
const euLink = '<a href="eu/32016r0679">(EU) 2016/679</a>';
const law = 'lov/2025-06-20-105';
const regulation = 'forskrift/2004-06-25-988';
const headerOnly = 'lov/2025-06-20-106';
const instrument = { document: 'Prøvearkivloven' };
const cites = { ...instrument, section: '§ 1' };
const expectedTextRanking =
  'Heading and body matches rank ahead of title-only matches, each ordered by local FTS5 BM25 (title 4, heading 2, body 1). Documents with only title matches return one hit at the earliest source position. Excerpts show matching body or heading text when present, otherwise the matching title, marking hits with ⟦ and ⟧.';

beforeAll(async () => {
  await seedMirror();
  const db = await store.raw();
  const write = documentWriter(db);
  const body = `<section data-name="Del A"><section data-name="Kapittel 1">
    <article class="legalArticle" data-name="§ 5"><h2>§ 5</h2><ul><li><p class="legalP">Vern følger <a href="/lov/2020-01-15-1/§1/ledd/2">§ 1 andre ledd</a> og <a href="/lov/2020-01-15-1/1">§ 1</a>.</p></li></ul></article>
    <article class="legalArticle" data-name="§ 6"><h2>§ 6</h2><p>Vern følger <a href="/lov/2020-01-15-1">Prøvearkivloven</a> eller <a href="/lov/2024-04-15-2/§1">en annen § 1</a>.</p></article>
    </section></section>`;
  const amlBody = `<section data-name="kap12"><h2>Kapittel 12. Rett til permisjon</h2>
    <article class="legalArticle" data-name="§12-2"><h3>§ 12-2. Svangerskapspermisjon</h3><p class="legalP">Arbeidstaker som er gravid har rett til permisjon i inntil tolv uker under svangerskapet.</p></article>
    <article class="legalArticle" data-name="§12-6"><h3>§ 12-6. Delvis permisjon</h3><p class="legalP">Permisjon etter § 12-2 kan tas ut som delvis permisjon.</p></article>
    </section>
    <section data-name="kap14"><h2>Kapittel 14. Ansettelse mv.</h2>
    <article class="legalArticle" data-name="§14-9"><h3>§ 14-9. Fast og midlertidig ansettelse</h3><p class="legalP">(1) Arbeidstaker skal ansettes fast.</p><p class="legalP">(2) Avtale om midlertidig ansettelse kan likevel inngås når arbeidet er av midlertidig karakter.</p></article>
    </section>`;
  const titleOnlyBody = `<h1>Lov om endringer i arbeidsmiljøloven og sosialtjenesteloven (adgang til midlertidig ansettelse mv. og vilkår om aktivitet for stønad til livsopphold).</h1>
    <section data-name="kapII"><h2>II</h2>
      <p>I lov 18. desember 2009 nr. 131 om sosiale tjenester i arbeids- og velferdsforvaltningen gjøres følgende endringer:</p>
      <p>– – –</p>
      <article class="futureLegalArticle" data-name="§20"><h3>§ 20. Bruk av vilkår</h3><p class="legalP">Det skal stilles vilkår om aktivitet for tildeling av økonomisk stønad.</p></article>
    </section>
    <section data-name="kapIII"><h2>III</h2>
      <p>Endringene i <a href="/lov/2005-06-17-62/§14-9">arbeidsmiljøloven § 14-9</a> gjelder etter ikrafttredelsestidspunktet.</p>
      <p>Loven trer i kraft fra den tid Kongen bestemmer.</p>
    </section>`;
  const secondTitleOnlyBody = `<section data-name="kapI"><h2>I</h2>
      <article class="legalArticle" data-name="§1"><h3>§ 1. Oppheving</h3><p class="legalP">Reglene følger <a href="/lov/2005-06-17-62/§14-9">§ 14-9</a>.</p></article>
      <article class="legalArticle" data-name="§2"><h3>§ 2. Overgang</h3><p class="legalP">Overgang følger også <a href="/lov/2005-06-17-62/§14-9">§ 14-9</a>.</p></article>
    </section>`;
  db.transaction(() => {
    for (const { filename, base, member, refId, title, extraHeaders, markup } of [
      {
        filename: laws,
        base: 'NL',
        member: 'nl/nl-20250620-105.xml',
        refId: law,
        title: 'Personopplysninger',
        extraHeaders:
          '<dd class="legalArea"><a href="legal-areas/02.03">EU/EØS-rett</a><a href="legal-areas/33a.03">Transport</a></dd>',
        markup: `<section data-name="Kapittel 1">
          <article class="legalArticle" data-name="§ 1-3"><p>Innsyn ${euLink} og ${euLink} jf. <a href="/${aml}/§12-2">§ 12-2</a>.</p></article>
          <article class="legalArticle" data-name="§ 1-4"><p>Sletting (EU) 2016/679 jf. <a href="/${aml}/§12-6">§ 12-6</a>.</p></article>
          <article class="legalArticle" data-name="§ 1-5"><p>Arkivering ${euLink}.</p></article>
        </section>`,
      },
      {
        filename: central,
        base: 'SF',
        member: 'sf/sf-20040625-988.xml',
        refId: regulation,
        title: 'Forskrift om innsyn',
        extraHeaders: '',
        markup: `<article class="legalArticle" data-name="§ 35"><p>Regler ${euLink}.</p></article>`,
      },
      {
        filename: laws,
        base: 'NL',
        member: 'nl/nl-20250620-106.xml',
        refId: headerOnly,
        title: 'Lov om arkivering',
        extraHeaders: `<dd class="eeaReferences">${euLink}</dd>`,
        markup: '<p>(EU) 2016/679. § 14-9 e-post ½ ₽ 🫠 \ue000 a\u0301 a"b.</p>',
      },
      {
        filename: laws,
        base: 'NL',
        member: 'nl/nl-20250115-002.xml',
        refId: citing,
        title: 'Vern i prøvearkivet',
        extraHeaders: '',
        markup: body,
      },
      {
        filename: laws,
        base: 'NL',
        member: 'nl/nl-20200115-001-test.xml',
        refId: 'lov/2020-01-15-1-test',
        title: 'Vern i prøvearkivet',
        extraHeaders: '',
        markup: '<p>Særskilt lovtekst.</p>',
      },
      {
        filename: gazette,
        base: 'LTI',
        member: 'lti/2024/nl-20240416-001.xml',
        refId: 'lov/2024-04-16-1',
        title: 'Vern i prøvearkivet',
        extraHeaders: '',
        markup: `<p>Vern følger <a href="/lov/2020-01-15-1/§1">§ 1</a> og ${euLink}.</p>`,
      },
      {
        filename: laws,
        base: 'NL',
        member: 'nl/nl-20050617-062.xml',
        refId: aml,
        title: 'Lov om arbeidsmiljø, arbeidstid og stillingsvern mv. (arbeidsmiljøloven)',
        extraHeaders: '<dd class="titleShort">Arbeidsmiljøloven – aml</dd>',
        markup: amlBody,
      },
      {
        filename: laws,
        base: 'NL',
        member: 'nl/nl-20150424-020.xml',
        refId: titleOnlyAct,
        title:
          'Lov om endringer i arbeidsmiljøloven og sosialtjenesteloven (adgang til midlertidig ansettelse mv. og vilkår om aktivitet for stønad til livsopphold)',
        extraHeaders: '',
        markup: titleOnlyBody,
      },
      {
        filename: laws,
        base: 'NL',
        member: 'nl/nl-20160520-010.xml',
        refId: secondTitleOnlyAct,
        title: 'Lov om oppheving av regler om midlertidig ansettelse',
        extraHeaders: '',
        markup: secondTitleOnlyBody,
      },
    ]) {
      const build = db
        .prepare<{ active_generation: number; last_modified: string }>(
          'SELECT active_generation,last_modified FROM packages WHERE filename=?',
        )
        .get(filename);
      if (!build) throw new Error('Expected an active fixture package.');
      const html = `<header class="documentHeader"><dl><dd class="refid">${refId}</dd><dd class="dokid">${base}/${refId}</dd><dd class="title">${title}</dd><dd class="dateInForce">2024-05-01</dd>${extraHeaders}</dl></header><main class="documentBody">${markup}</main>`;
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

it('keeps indexable quoted symbols and compound words as bound FTS phrases', async () => {
  for (const term of ['14-9', 'e-post', '½', '§ 14-9', '₽', '🫠', '\ue000', 'a\u0301', 'a"b']) {
    const query = `«${term}»*`;
    expect(await ftsExpression(query)).toBe(`"${term.replaceAll('"', '""')}"*`);
    success(await runToolContract(searchText, { query, documents: [headerOnly] }), {
      total: 1,
      unresolved: [],
    });
  }
  expect(await ftsExpression('14-9 e-post ½')).toBe('"14-9" AND "e-post" AND "½"');
});

it('preserves full-text expressions and the ranked text-only reply', async () => {
  expect(await ftsExpression('§ 14-9 AND ("fast ansettelse" OR prøvecell*) NOT vikar')).toBe(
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
    ranking: expectedTextRanking,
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
    expect.soft(await ftsExpression(query)).toBe(await ftsExpression(plain));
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
    ['vikariat - innleie', 'position 10'],
    ['"a\0b"', 'position 1'],
  ] as const) {
    const result = await runToolContract(searchText, { query });
    failure(result, 'invalid_fts_query', 'Use words, a quoted phrase');
    expect(result.content).toContainEqual({ type: 'text', text: expect.stringContaining(place) });
  }
});

it.each(['---', '_', '"..."', '"§"', '«  »', '---*', '"😀"', '"\u0301"', '""""'])(
  'rejects tokenless %s at the operand position',
  async (term) => {
    for (const prefix of ['', 'vikariat AND ', 'vikariat OR ', 'vikariat NOT ', 'vikariat ', '(']) {
      const query = prefix + term + (prefix === '(' ? ')' : '');
      const result = await runToolContract(searchText, { query });
      failure(result, 'invalid_fts_query', 'indexable');
      expect(result.content).toContainEqual({
        type: 'text',
        text: expect.stringContaining(`position ${prefix.length + 1}`),
      });
    }
  },
);

it('searches only CELEX-linked passages, with stable global paging and build-bound locators', async () => {
  const first = searchText.output.parse(
    success(await runToolContract(searchText, { celex: ' 32016r0679 ', limit: 2 }), {
      total: 3,
      nextOffset: 2,
      groups: [
        {
          document: { refId: regulation },
          hits: [{ position: 1, label: '§ 35', snippet: expect.stringContaining('Regler') }],
        },
        {
          document: { refId: law },
          hits: [{ position: 2, label: '§ 1-3', locator: { sourcePath: [0, 0] } }],
        },
      ],
    }),
  );
  const group = first.groups[1];
  const hit = group?.hits[0];
  if (!group || !hit) throw new Error('Missing EU citation');
  success(
    await runToolContract(getProvision, {
      document: group.document.recordId,
      provisions: [hit.locator],
    }),
    {
      provisions: [
        {
          outcome: 'found',
          part: { links: expect.arrayContaining([expect.objectContaining({ celex })]) },
        },
      ],
    },
  );
  success(await runToolContract(searchText, { celex, offset: 2 }), {
    total: 3,
    groups: [{ hits: [{ position: 3, label: '§ 1-5' }] }],
  });
  success(await runToolContract(searchText, { celex, offset: 1, limit: 2 }), {
    total: 3,
    groups: [
      {
        document: { refId: law },
        hits: [
          { position: 2, label: '§ 1-3' },
          { position: 3, label: '§ 1-5' },
        ],
      },
    ],
  });
  expect(
    success(await runToolContract(searchText, { celex, offset: 3, limit: 501 }), {
      total: 3,
      groups: [],
      limit: 200,
    }),
  ).not.toHaveProperty('notice');
  success(await runToolContract(searchText, { celex, edition: 'promulgated', query: '  ' }), {
    total: 1,
    groups: [{ hits: [{ wholeBody: true }] }],
  });
});

it('preserves legal area codes and labels in the CELEX document scope', async () => {
  for (const legalArea of ['02.03', '33a.03', 'EU/EØS-rett']) {
    success(await runToolContract(searchText, { celex, legalArea }), {
      total: 2,
      groups: [{ document: { refId: law } }],
    });
  }
  success(await runToolContract(searchText, { celex, legalArea: ' ' }), { total: 3 });
  success(await runToolContract(searchText, { celex, legalArea: '14.2' }), {
    total: 0,
    notice: expect.stringContaining('No indexed'),
  });
});

it('intersects query, cites and celex before collapsing title-only matches', async () => {
  success(await runToolContract(searchText, { celex, query: 'innsyn' }), {
    total: 2,
    ranking: expectedTextRanking,
    groups: [
      { document: { refId: law }, hits: [{ snippet: expect.stringContaining('⟦Innsyn⟧') }] },
      { document: { refId: regulation }, hits: [{ snippet: expect.stringContaining('⟦innsyn⟧') }] },
    ],
  });
  success(await runToolContract(searchText, { celex, query: 'personopplysninger' }), {
    total: 1,
    groups: [{ hits: [{ label: '§ 1-3' }] }],
  });
  success(
    await runToolContract(searchText, {
      celex,
      query: 'innsyn',
      cites: { document: aml, section: '§ 12-2' },
    }),
    { total: 1, groups: [{ hits: [{ label: '§ 1-3' }] }] },
  );
  for (const filter of [{ query: 'sletting' }, { cites: { document: aml, section: '§ 12-6' } }]) {
    success(await runToolContract(searchText, { celex, ...filter }), {
      total: 0,
      notice: expect.stringContaining('linked passages'),
    });
  }
});

it('distinguishes document-only evidence from no CELEX match within the effective scope', async () => {
  const { searchDocuments } = await import(
    '@/mcp-server/tools/definitions/search-documents.tool.js'
  );
  expect((await runToolContract(searchDocuments, { celex })).structuredContent).toMatchObject({
    total: 3,
  });
  success(await runToolContract(searchText, { celex, documents: [headerOnly], query: '2016' }), {
    total: 0,
    notice: expect.stringMatching(/norlaw_search_documents.*amendingActs.*include/),
  });
  success(await runToolContract(searchText, { celex, documents: [act] }), {
    total: 0,
    notice: expect.stringContaining('No indexed'),
  });
  success(
    await runToolContract(searchText, {
      celex,
      cites: { document: 'Ukjent lov' },
      documents: [`${law} § 1-3`],
    }),
    {
      total: 0,
      unresolved: [{ input: 'Ukjent lov' }],
      notice: expect.stringContaining('not applied'),
    },
  );
  for (const result of [
    await runToolContract(searchText, { celex, kinds: ['local_regulation'] }),
    await runToolContract(searchDocuments, { celex, kinds: ['local_regulation'] }),
  ])
    expect(success(result, { total: 0 })).toMatchObject({
      notice: expect.stringMatching(/without celex.*consolidated/),
    });
  failure(
    await runToolContract(searchText, { celex: '  ', query: ' ' }),
    'missing_search_criteria',
    'query, cites, or celex',
  );
  success(await runToolContract(searchText, { celex: ' ', cites }), { total: 1 });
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
    'query, cites, or celex',
  );
  failure(
    await runToolContract(searchText, { cites: { ...cites, section: '§ 1 andre ledd' } }),
    'invalid_section_filter',
    'Supply only the section label',
  );
  for (const target of [
    { document: `${act} kapittel 2A` },
    { document: act, section: 'kapittel 2A' },
    { document: act, section: 'del 2A' },
    { document: act, section: 'vedlegg 1A' },
  ]) {
    failure(
      await runToolContract(searchText, { cites: target }),
      'invalid_citation_target',
      'Supply an instrument or one whole section',
    );
  }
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

it('ranks heading and body matches ahead of collapsed title-only documents', async () => {
  const full = searchText.output.parse(
    success(await runToolContract(searchText, { query: 'midlertidig ansettelse', limit: 40 }), {
      total: 3,
      ranking: expectedTextRanking,
    }),
  );
  const flat = full.groups.flatMap(({ document, hits }) =>
    hits.map((hit) => ({ refId: document.refId, ...hit })),
  );
  // Real heading/body match in aml § 14-9 ranks ahead of both title-only acts.
  expect(flat[0]).toMatchObject({
    refId: aml,
    label: '§14-9',
    position: 1,
    snippet: expect.stringMatching(/⟦midlertidig⟧ ⟦ansettelse⟧/i),
  });
  // lov/2015-04-24-20 has an <h1> title-echo [0], unlabelled blocks, and § 20 — collapses to 1 hit at [0].
  const collapsedEcho = flat.filter((h) => h.refId === titleOnlyAct);
  expect(collapsedEcho).toHaveLength(1);
  expect(collapsedEcho[0]).toMatchObject({
    locator: { sourcePath: [0] },
    snippet: expect.stringContaining('⟦midlertidig⟧ ⟦ansettelse⟧'),
  });
  expect(collapsedEcho[0]?.position).toBeGreaterThan(1);
  // Second title-only act collapses its group heading and two sections to one hit at its earliest part [0, 0].
  const collapsedSecond = flat.filter((h) => h.refId === secondTitleOnlyAct);
  expect(collapsedSecond).toHaveLength(1);
  expect(collapsedSecond[0]).toMatchObject({
    locator: { sourcePath: [0, 0] },
    snippet: 'Lov om oppheving av regler om ⟦midlertidig⟧ ⟦ansettelse⟧',
  });
  // Paging over collapsed hits matches the full ordering, global positions, and nextOffset.
  const pageTwo = searchText.output.parse(
    success(
      await runToolContract(searchText, { query: 'midlertidig ansettelse', limit: 1, offset: 1 }),
      { total: 3, limit: 1, offset: 1, nextOffset: 2 },
    ),
  );
  const expectedSecond = full.groups.flatMap(({ hits }) => hits).find((hit) => hit.position === 2);
  expect(expectedSecond).toBeDefined();
  expect(pageTwo.groups[0]?.hits[0]).toEqual(expectedSecond);
  // Past-end offset skips ranking/snippet queries and preserves the collapsed total.
  const db = await store.raw();
  const prepare = vi.spyOn(db, 'prepare');
  try {
    success(
      await runToolContract(searchText, { query: 'midlertidig ansettelse', limit: 201, offset: 3 }),
      { total: 3, limit: 200, requestedLimit: 201, offset: 3, groups: [] },
    );
    const searchStatements = prepare.mock.calls
      .map(([sql]) => sql)
      .filter((sql) => sql.includes('search_fts'));
    expect(searchStatements).toHaveLength(1);
    expect(searchStatements[0]).not.toContain('snippet(');
  } finally {
    prepare.mockRestore();
  }
});

it('drops title-only parts when a document also has heading or body hits and selects content excerpts on cross-column AND', async () => {
  // Mixed doc: lov/2015-04-24-20 matches title + <h1> echo on "midlertidig" AND § 20 body on "stønad".
  success(
    await runToolContract(searchText, {
      query: 'midlertidig OR stønad',
      documents: [titleOnlyAct],
    }),
    {
      total: 1,
      groups: [
        {
          document: { refId: titleOnlyAct },
          hits: [
            {
              position: 1,
              label: '§20',
              snippet: expect.stringContaining('⟦stønad⟧'),
            },
          ],
        },
      ],
    },
  );
  // Cross-column AND: 1 title match ("arbeidsmiljøloven") + 1 body match ("permisjon") returns body excerpt, not title.
  const cross = searchText.output.parse(
    success(await runToolContract(searchText, { query: 'arbeidsmiljøloven permisjon' }), {
      total: 3,
    }),
  );
  const amlGroup = cross.groups.find((g) => g.document.refId === aml);
  expect(amlGroup?.hits).toHaveLength(3);
  const sec122 = amlGroup?.hits.find((h) => h.label === '§12-2');
  expect(sec122?.snippet).toMatch(/⟦permisjon⟧/i);
  expect(sec122?.snippet).not.toContain('⟦arbeidsmiljøloven⟧');
  // Unlabelled chapter heading block [0, 0] ("Kapittel 12. Rett til permisjon") also gets its body excerpt, not the doc title.
  const chap12 = amlGroup?.hits.find((h) => !h.label);
  expect(chap12?.snippet).toContain('Kapittel 12. Rett til ⟦permisjon⟧');
  // Combined query + cites collapses title-only citing passages per document (2 citing sections in secondTitleOnlyAct -> 1 hit at §1).
  const citedQuery = {
    query: 'midlertidig ansettelse',
    cites: { document: 'arbeidsmiljøloven', section: '§ 14-9' },
  };
  const cited = searchText.output.parse(
    success(await runToolContract(searchText, citedQuery), { total: 2 }),
  );
  expect(cited.groups.map((g) => ({ refId: g.document.refId, count: g.hits.length }))).toEqual([
    { refId: secondTitleOnlyAct, count: 1 },
    { refId: titleOnlyAct, count: 1 },
  ]);
  expect(cited.groups[0]?.hits[0]).toMatchObject({
    label: '§1',
    position: 1,
    snippet: 'Lov om oppheving av regler om ⟦midlertidig⟧ ⟦ansettelse⟧',
  });
  success(await runToolContract(searchText, { ...citedQuery, limit: 1, offset: 1 }), {
    total: 2,
    limit: 1,
    offset: 1,
    groups: [
      {
        document: { refId: titleOnlyAct },
        hits: [
          {
            position: 2,
            snippet: expect.stringContaining('⟦midlertidig⟧ ⟦ansettelse⟧'),
          },
        ],
      },
    ],
  });
  success(await runToolContract(searchText, { ...citedQuery, limit: 1, offset: 2 }), {
    total: 2,
    limit: 1,
    offset: 2,
    groups: [],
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
