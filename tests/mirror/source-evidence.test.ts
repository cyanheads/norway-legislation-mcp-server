/** @fileoverview Search coverage and paired amendment evidence from imported source markup. @module tests/mirror/source-evidence */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { PARSER_VERSION } from '@/domain/document.js';
import { parseDocument } from '@/domain/parse-document.js';

const directory = await mkdtemp(join(tmpdir(), 'norlaw-source-evidence-'));
vi.stubEnv('NORLAW_MIRROR_DIR', directory);
const [
  { store },
  { documentWriter },
  { searchText },
  { listAmendments },
  { searchDocuments },
  { lookupCitation },
] = await Promise.all([
  import('@/mirror/store.js'),
  import('@/mirror/write-document.js'),
  import('@/mcp-server/tools/definitions/search-text.tool.js'),
  import('@/mcp-server/tools/definitions/list-amendments.tool.js'),
  import('@/mcp-server/tools/definitions/search-documents.tool.js'),
  import('@/mcp-server/tools/definitions/lookup-citation.tool.js'),
]);

const act = 'lov/2007-06-29-75';
const amendment = 'lov/2024-04-15-2';
const build = '2025-11-01T00:00:00.000Z';
const filename = 'gjeldende-lover.tar.bz2';
const record = (refId: string, title: string, body: string, headers = '', language = 'nb') =>
  `<html lang="${language}"><header class="documentHeader"><dl><dd class="refid">${refId}</dd><dd class="dokid">NL/${refId}</dd><dd class="title">${title}</dd><dd class="dateInForce">2024-05-01</dd>${headers}</dl></header><main class="documentBody">${body}</main></html>`;

beforeAll(async () => {
  const db = await store.raw();
  db.transaction(() => {
    db.prepare(
      "INSERT INTO packages(filename,family,last_modified,size_bytes,status) VALUES (?,'laws',?,512,'ready')",
    ).run(filename, build);
    const generation = Number(
      db
        .prepare(
          'INSERT INTO generations(filename,last_modified,size_bytes,built_at,parser_version) VALUES (?,?,512,?,?)',
        )
        .run(filename, build, build, PARSER_VERSION).lastInsertRowid,
    );
    const write = documentWriter(db);
    write(
      generation,
      parseDocument(
        record(
          act,
          'Testloven',
          `<div><div><p>Fjærlyng.</p></div>
      <article class="legalArticle" data-name="§19-2"><h2>§ 19-2</h2>
      <article class="legalP">Fjellbjørk.</article>
      <article class="changesToParent">Fjellbjørk og <a href="${amendment}">lovendring</a>.</article>
      </article></div>`,
        ),
        { filename, member: 'nl/nl-20070629-075.xml', lastModified: build },
      ),
    );
    write(
      generation,
      parseDocument(
        record(
          amendment,
          'Endringslov',
          `<article class="document-change"><article class="change" id="endring-1" data-move-part="${act}/§19-2/ledd/10;;${act}/§19-2/ledd/11 ${act}/§19-2/ledd/11;;${act}/§20-1/ledd/12"><p>Flytting av ledd.</p></article></article>`,
        ),
        { filename, member: 'nl/nl-20240415-002.xml', lastModified: build },
      ),
    );
    const predecessor = 'lov/1977-02-04-4';
    for (const [member, markup] of [
      [
        'nl/nl-19770204-004.xml',
        record(predecessor, 'Lov om arbeidervern og arbeidsmiljø', '<p>Tidligere lov.</p>'),
      ],
      [
        'nl/nl-20050617-062.xml',
        record(
          'lov/2005-06-17-62',
          'Lov om arbeidsmiljø, arbeidstid og stillingsvern mv. (arbeidsmiljøloven)',
          '<p>Tidligere lov oppheves.</p>',
          `<dd class="titleShort">Arbeidsmiljøloven – aml</dd><dd class="changesToDocuments"><a href="${predecessor}">${predecessor}</a></dd>`,
        ),
      ],
      [
        'nl/nl-20230101-001.xml',
        record(
          'lov/2023-01-01-1',
          'Lov om endringar i arbeidsmiljøloven',
          '<p>Endring i en annen lov.</p>',
        ),
      ],
      [
        'nl/nl-20230101-002.xml',
        record(
          'lov/2023-01-01-2',
          'Lov om opphevelse av arbeidsmiljøloven',
          '<p>Opphevelse av en annen lov.</p>',
        ),
      ],
      [
        'nl/nl-20230101-003.xml',
        record('lov/2023-01-01-3', 'Lov om endring av juridisk kjønn', '<p>Et eget regelverk.</p>'),
      ],
      [
        'nl/nl-20230101-004.xml',
        record(
          'lov/2023-01-01-4',
          'Lov om endring av lov om kringkasting',
          '<p>Endring i en annen lov.</p>',
        ),
      ],
      [
        'nl/nl-18140517-000.xml',
        record(
          'lov/1814-05-17',
          'Kongeriket Norges Grunnlov',
          '<article class="legalArticle" data-name="§100" id="paragraf-100"><h2>§ 100.</h2><p>Ytringsfrihet.</p></article>',
          '<dd class="titleShort">Grunnloven (bokmål) – Grl.</dd>',
        ),
      ],
      [
        'nl/nl-18140517-000-nn.xml',
        record(
          'lov/1814-05-17',
          'Kongeriket Noregs grunnlov',
          '<article class="legalArticle" data-name="§100" id="paragraf-100"><h2>§ 100.</h2><p>Ytringsfridom.</p></article>',
          '<dd class="titleShort">Grunnlova (nynorsk) – Grl.</dd>',
          'nn',
        ),
      ],
    ] as const) {
      write(generation, parseDocument(markup, { filename, member, lastModified: build }));
    }
    db.prepare('UPDATE packages SET active_generation=? WHERE filename=?').run(
      generation,
      filename,
    );
    db.exec(`INSERT INTO search_units(id,doc_id,title,heading,body)
      SELECT p.id,p.doc_id,d.title,COALESCE(p.heading,''),p.plain_text
      FROM parts p JOIN active_documents d ON d.id = p.doc_id
      WHERE p.searchable = 1 AND p.plain_text <> ''`);
  });
});

it('keeps the principal replacement Act in default search and retains its amendment evidence', async () => {
  const query = {
    query: 'arbeidsmiljøloven',
    kinds: ['law' as const],
    sort: 'title' as const,
    limit: 1,
  };
  expect(payload(await runToolContract(searchDocuments, query))).toMatchObject({
    total: 1,
    items: [{ refId: 'lov/2005-06-17-62' }],
  });
  expect(
    payload(await runToolContract(searchDocuments, { ...query, amendingActs: 'only' })),
  ).toMatchObject({
    total: 2,
    nextOffset: 1,
    items: [{ refId: 'lov/2023-01-01-1' }],
  });
  expect(
    payload(await runToolContract(searchDocuments, { ...query, amendingActs: 'only', offset: 1 })),
  ).toMatchObject({
    total: 2,
    items: [{ refId: 'lov/2023-01-01-2' }],
  });
  expect(
    payload(
      await runToolContract(searchDocuments, {
        ...query,
        amendingActs: 'include',
        offset: 3,
        limit: 501,
      }),
    ),
  ).toMatchObject({
    total: 3,
    items: [],
    limit: 500,
    requestedLimit: 501,
  });
  expect(
    payload(
      await runToolContract(searchDocuments, { ...query, query: 'endring av juridisk kjønn' }),
    ),
  ).toMatchObject({
    total: 1,
    items: [{ refId: 'lov/2023-01-01-3' }],
  });
  expect(
    payload(
      await runToolContract(searchDocuments, {
        ...query,
        query: 'kringkasting',
        amendingActs: 'only',
      }),
    ),
  ).toMatchObject({ total: 1, items: [{ refId: 'lov/2023-01-01-4' }] });
  expect(
    payload(await runToolContract(searchDocuments, { ...query, query: 'kringkasting' })),
  ).toMatchObject({
    total: 0,
    items: [],
    notice: expect.stringContaining('norlaw_search_text'),
  });
  expect(
    payload(await runToolContract(listAmendments, { document: 'lov/1977-02-04-4' })),
  ).toMatchObject({
    total: 1,
    items: [
      {
        amendingRefId: 'lov/2005-06-17-62',
        kind: 'amendment',
        evidence: [
          {
            source: 'announcement_header',
            edition: 'consolidated',
            language: 'nb',
            build: { filename, lastModified: build },
          },
        ],
      },
    ],
  });
  const invalid = await runToolContract(searchDocuments, { ...query, offset: -1 });
  expect(invalid.isError).toBe(true);
  expect(invalid.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.InvalidParams },
  });
  expect(invalid.content).toContainEqual({
    type: 'text',
    text: expect.stringContaining('offset'),
  });
});

it('resolves unqualified Constitution aliases in their published standards and preserves exact variants', async () => {
  const citations = [
    'Grunnloven § 100',
    'Grunnlova § 100',
    'Grunnloven (bokmål) § 100',
    'Grunnlova (nynorsk) § 100',
    'Grunnlova (bokmål) § 100',
  ];
  const result = lookupCitation.output.parse(
    payload(await runToolContract(lookupCitation, { citations })),
  );
  expect(result.results).toMatchObject(
    citations.map((citation, index) => {
      if (index === 4)
        return {
          citation,
          outcome: 'not_found',
          notice: expect.stringContaining('norlaw_search_documents'),
        };
      const language = index % 2 ? 'nn' : 'nb';
      return {
        citation,
        outcome: 'found',
        availability: 'found',
        document: {
          language,
          refId: language === 'nb' ? 'lov/1814-05-17' : 'lov/1814-05-17-nn',
          shortTitle: language === 'nb' ? 'Grunnloven (bokmål)' : 'Grunnlova (nynorsk)',
        },
        provisionCitation: { label: '§100', elementId: 'paragraf-100' },
      };
    }),
  );
  const batch = lookupCitation.output.parse(
    payload(
      await runToolContract(lookupCitation, {
        citations: [...Array<string>(25).fill('Grunnloven § 100'), 'Grunnlova § 100'],
      }),
    ),
  );
  expect(batch.results).toHaveLength(25);
  expect(batch.deferred).toEqual(['Grunnlova § 100']);
});

afterAll(async () => {
  await store.close();
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

function payload(result: Awaited<ReturnType<typeof runToolContract>>) {
  const content = result.content.find(
    (block) => block.type === 'text' && block.text.startsWith('{'),
  );
  expect(result.isError).not.toBe(true);
  if (content?.type !== 'text') throw new Error('Expected formatted JSON');
  const structured: { notice?: unknown } = result.structuredContent ?? {};
  const { notice, ...data } = structured;
  if (typeof notice === 'string' && result.content.length > 1) {
    expect(result.content).toContainEqual({ type: 'text', text: expect.stringContaining(notice) });
    expect(JSON.parse(content.text)).toEqual(JSON.parse(JSON.stringify(data)));
  } else {
    expect(JSON.parse(content.text)).toEqual(JSON.parse(JSON.stringify(result.structuredContent)));
  }
  return result.structuredContent;
}

it('indexes each body span once and keeps standalone text outside a provision searchable', async () => {
  expect(
    payload(await runToolContract(searchText, { query: 'Fjellbjørk', kinds: ['law'] })),
  ).toMatchObject({
    total: 1,
    groups: [{ hits: [{ label: '§19-2' }] }],
  });
  expect(
    payload(await runToolContract(searchText, { query: 'Fjærlyng', kinds: ['law'] })),
  ).toMatchObject({ total: 1 });
});

it('preserves paired move evidence, including selection by destination section', async () => {
  const movePairs = [
    {
      from: { refId: act, section: '§19-2', partPath: '§19-2/ledd/10' },
      to: { refId: act, section: '§19-2', partPath: '§19-2/ledd/11' },
    },
    {
      from: { refId: act, section: '§19-2', partPath: '§19-2/ledd/11' },
      to: { refId: act, section: '§20-1', partPath: '§20-1/ledd/12' },
    },
  ];
  const source = listAmendments.output.parse(
    payload(await runToolContract(listAmendments, { document: act, section: '§19-2' })),
  );
  const moves = source.items[0]?.evidence.filter((item) => item.action === 'move');
  const withProvenance = (move: unknown) => ({
    move,
    action: 'move',
    recordId: expect.stringMatching(/^norlaw:/),
    url: expect.stringContaining('#endring-1'),
  });
  expect(moves).toMatchObject(movePairs.map(withProvenance));
  const destination = listAmendments.output.parse(
    payload(await runToolContract(listAmendments, { document: act, section: '§20-1' })),
  );
  expect(destination.items[0]?.evidence).toMatchObject([withProvenance(movePairs[1])]);
  for (const bounds of [{ section: '§999' }, { offset: 1, limit: 501 }]) {
    expect(
      payload(await runToolContract(listAmendments, { document: act, ...bounds })),
    ).toMatchObject({
      items: [],
      ...('offset' in bounds ? { total: 1, limit: 500, requestedLimit: 501 } : { total: 0 }),
    });
  }
});

it('reports unavailable search coverage and invalid amendment paging on the wire', async () => {
  const cold = await runToolContract(searchText, {
    query: 'Fjærlyng',
    kinds: ['central_regulation'],
  });
  expect(cold.isError).toBe(true);
  expect(cold.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: {
        reason: 'mirror_not_ready',
        recovery: { hint: expect.stringContaining('freshness') },
      },
    },
  });
  expect(cold.content).toContainEqual({
    type: 'text',
    text: expect.stringContaining('norlaw_list_reference'),
  });
  const invalid = await runToolContract(listAmendments, { document: act, offset: -1 });
  expect(invalid.isError).toBe(true);
  expect(invalid.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.InvalidParams },
  });
  expect(invalid.content).toContainEqual({ type: 'text', text: expect.stringContaining('offset') });
});

const pollutionAct = 'lov/1981-03-13-6';
const announcement = (refId: string, base: 'LTI' | 'SF', title: string, changes: string) =>
  `<html lang="nb"><header class="documentHeader"><dl><dd class="refid">${refId}</dd><dd class="dokid">${base}/${refId}</dd><dd class="title">${title}</dd><dd class="dateInForce">2025-10-09</dd><dd class="changesToDocuments"><ul>${changes}</ul></dd></dl></header><main class="documentBody"><p>Kunngjøring.</p></main></html>`;
const plainEntries = (...entries: string[]) => entries.map((entry) => `<li>${entry}</li>`).join('');
const linkedEntries = (...entries: string[]) =>
  entries.map((entry) => `<li><a href="${entry}">${entry}</a></li>`).join('');
const headerEvidence = (html: string, base: 'LTI' | 'SF') =>
  parseDocument(html, {
    filename,
    member: `${base.toLowerCase()}/header.xml`,
    lastModified: build,
  }).amendments.filter((entry) => entry.type === 'announcement_header');

it('keeps the section of each linked and plain-text changesToDocuments entry (#45)', () => {
  const sections = ['§88', '§74', '§3'].map((section) => `${pollutionAct}/${section}`);
  const expected = (raw: (entry: string) => string) =>
    ['§88', '§74', '§3'].map((section) => ({
      affectedRefId: pollutionAct,
      amendingRefId: 'forskrift/2025-10-09-2216',
      type: 'announcement_header',
      section,
      partPath: section,
      raw: raw(`${pollutionAct}/${section}`),
    }));
  const id = 'forskrift/2025-10-09-2216';
  expect(
    headerEvidence(announcement(id, 'LTI', 'Utvidelse', plainEntries(...sections)), 'LTI'),
  ).toEqual(expected((entry) => entry));
  expect(
    headerEvidence(announcement(id, 'SF', 'Utvidelse', linkedEntries(...sections)), 'SF'),
  ).toEqual(expected((entry) => entry));

  const whole = 'lov/2000-01-01-1';
  for (const [base, entries] of [
    ['LTI', plainEntries(whole, `${whole}/§3`, `${whole}/§3`, whole, `${id}/§1`)],
    ['SF', linkedEntries(whole, `${whole}/§3`, `${whole}/§3`, whole, `${id}/§1`)],
  ] as const) {
    expect(
      headerEvidence(announcement(id, base, 'Endring', entries), base).map(
        ({ affectedRefId, section, raw }) => ({ affectedRefId, section, raw }),
      ),
    ).toEqual([
      { affectedRefId: whole, section: undefined, raw: whole },
      { affectedRefId: whole, section: '§3', raw: `${whole}/§3` },
    ]);
  }
  expect(
    headerEvidence(
      announcement(id, 'LTI', 'Endring', plainEntries(`${whole}/§3/ledd/2`, `${whole}/kap3`)),
      'LTI',
    ),
  ).toMatchObject([
    { section: '§3', partPath: '§3/ledd/2' },
    { section: 'kap3', partPath: 'kap3' },
  ]);
});

it('returns header-only instruments in section-filtered amendment traces with their unfiltered row fields (#45)', async () => {
  const db = await store.raw();
  const generation = Number(
    db
      .prepare<{ active_generation: number }>(
        'SELECT active_generation FROM packages WHERE filename = ?',
      )
      .get(filename)?.active_generation,
  );
  const extension = 'forskrift/2025-10-09-2216';
  const commencing = 'forskrift/2025-06-20-900';
  const mixed = 'forskrift/2025-03-01-10';
  const elsewhere = 'forskrift/2025-02-01-5';
  const noted = 'lov/2025-06-20-54';
  const write = documentWriter(db);
  db.transaction(() => {
    const extended = ['§88', '§74', '§3'].map((section) => `${pollutionAct}/${section}`);
    const widening = 'Utvidelse av virkeområdet til forurensningsloven';
    for (const [refId, base, title, entries] of [
      [extension, 'LTI', widening, plainEntries(...extended)],
      [extension, 'SF', widening, linkedEntries(...extended)],
      [commencing, 'LTI', 'Ikraftsetting av lov 20. juni 2025', plainEntries(`${pollutionAct}/§3`)],
      [mixed, 'LTI', 'Forskrift om endring', plainEntries(pollutionAct, `${pollutionAct}/§3`)],
      [elsewhere, 'LTI', 'Forskrift om avfall', plainEntries(`${pollutionAct}/§5`)],
    ] as const) {
      write(
        generation,
        parseDocument(announcement(refId, base, title, entries), {
          filename,
          member: `${base.toLowerCase()}/${refId}.xml`,
          lastModified: build,
        }),
      );
    }
    write(
      generation,
      parseDocument(
        record(
          pollutionAct,
          'Lov om vern mot forurensninger og om avfall (forurensningsloven)',
          `<article class="legalArticle" data-name="§3"><h2>§ 3</h2><article class="legalP">Virkeområde.</article><article class="changesToParent">Endret ved lov <a href="${noted}">20 juni 2025 nr. 54</a> (i kraft 1 juli 2025).</article></article>`,
        ),
        { filename, member: 'nl/nl-19810313-006.xml', lastModified: build },
      ),
    );
  });

  const trace = async (section?: string) =>
    listAmendments.output.parse(
      payload(
        await runToolContract(listAmendments, {
          document: pollutionAct,
          ...(section !== undefined && { section }),
        }),
      ),
    );
  const all = await trace();
  type Row = (typeof all.items)[number];
  const rowFields = ({ amendingRefId, kind, status, statusBasis, effectiveDates }: Row) => ({
    amendingRefId,
    kind,
    status,
    statusBasis,
    effectiveDates,
  });
  const unfiltered = new Map(all.items.map((row) => [row.amendingRefId, rowFields(row)]));
  expect(all.items.map((row) => row.amendingRefId)).toEqual([
    extension,
    commencing,
    noted,
    mixed,
    elsewhere,
  ]);
  /** Evidence per edition in source order; record IDs, not editions, order the stored rows. */
  const sectionOf = (refId: string, items = all.items) =>
    items
      .find((row) => row.amendingRefId === refId)
      ?.evidence.map((entry) => [entry.edition, entry.section, entry.wording])
      .sort(([a], [b]) => String(a).localeCompare(String(b)));
  expect(sectionOf(extension)).toEqual(
    ['consolidated', 'promulgated'].flatMap((edition) =>
      ['§88', '§74', '§3'].map((section) => [edition, section, `${pollutionAct}/${section}`]),
    ),
  );
  expect(sectionOf(mixed)).toEqual([
    ['promulgated', undefined, pollutionAct],
    ['promulgated', '§3', `${pollutionAct}/§3`],
  ]);

  const s3 = await trace('§ 3');
  expect(s3.items.map((row) => row.amendingRefId)).toEqual([extension, commencing, noted, mixed]);
  expect(s3.items.map(rowFields)).toEqual(s3.items.map((row) => unfiltered.get(row.amendingRefId)));
  expect(unfiltered.get(commencing)?.kind).toBe('commencement');
  expect(unfiltered.get(extension)).toMatchObject({
    kind: 'amendment',
    statusBasis: 'amending_record_commencement',
    effectiveDates: ['2025-10-09'],
  });
  expect(sectionOf(extension, s3.items)).toEqual([
    ['consolidated', '§3', `${pollutionAct}/§3`],
    ['promulgated', '§3', `${pollutionAct}/§3`],
  ]);
  expect(sectionOf(mixed, s3.items)).toEqual([['promulgated', '§3', `${pollutionAct}/§3`]]);

  const s88 = await trace('§ 88');
  expect(s88.items.map((row) => row.amendingRefId)).toEqual([extension]);
  expect((await trace('§ 5')).items.map((row) => row.amendingRefId)).toEqual([elsewhere]);
});

it('serves stored line-start escapes in provision Markdown and amendment wording (#44)', async () => {
  const { getProvision } = await import('@/mcp-server/tools/definitions/get-provision.tool.js');
  const db = await store.raw();
  const generation = Number(
    db
      .prepare<{ active_generation: number }>(
        'SELECT active_generation FROM packages WHERE filename = ?',
      )
      .get(filename)?.active_generation,
  );
  const law = 'lov/1999-12-22-105';
  db.transaction(() =>
    documentWriter(db)(
      generation,
      parseDocument(
        record(
          law,
          'Lov om rettshjelp',
          `<article class="legalArticle" data-name="§1"><h2>§ 1</h2><article class="numberedLegalP" data-numerator="1">1. Første punkt.</article><article class="legalP">1) Andre ledd.</article><article class="changesToParent">Endra ved lov <a href="lov/2024-06-14-38">14. juni 2024 nr. 38</a>.</article></article>`,
        ),
        { filename, member: 'nl/nl-19991222-105.xml', lastModified: build },
      ),
    ),
  );
  const read = getProvision.output.parse(
    payload(await runToolContract(getProvision, { document: law, provisions: ['§ 1'] })),
  );
  const provision = read.found ? read.provisions?.[0] : undefined;
  if (provision?.outcome !== 'found' || !provision.part) throw new Error('Expected § 1');
  expect(provision.part.markdown).toContain('1\\. Første punkt.\n\n1\\) Andre ledd.');
  expect(provision.part.markdown).not.toMatch(/\\\d/u);
  const trace = listAmendments.output.parse(
    payload(await runToolContract(listAmendments, { document: law })),
  );
  expect(trace.items[0]?.evidence[0]?.wording).toBe(
    'Endra ved lov [14\\. juni 2024 nr. 38](<https://lovdata.no/lov/2024-06-14-38>).',
  );
});

it('keeps letter-suffixed legal-area codes and finds the record by them', async () => {
  const law = 'lov/2017-06-16-43';
  const parsed = parseDocument(
    record(
      law,
      'Lov om prøvemiljø',
      '<p>Miljø.</p>',
      '<dd class="legalArea"><ul><li><a href="legal-areas/33a">Miljø</a> &gt; <a href="legal-areas/33a.03">Avfall</a></li><li><a href="legal-areas/17.02a">Skatt</a> &gt; <a href="legal-areas/24.04.07a">Toll</a></li><li><a href="legal-areas/11.03">Offentlig forvaltning</a></li></ul></dd>',
    ),
    { filename, member: 'nl/nl-20170616-043.xml', lastModified: build },
  );
  expect(parsed.legalAreas.map((area) => area.code)).toEqual([
    '33a',
    '33a.03',
    '17.02a',
    '24.04.07a',
    '11.03',
  ]);
  const db = await store.raw();
  const generation = Number(
    db
      .prepare<{ active_generation: number }>(
        'SELECT active_generation FROM packages WHERE filename = ?',
      )
      .get(filename)?.active_generation,
  );
  db.transaction(() => documentWriter(db)(generation, parsed));
  for (const legalArea of ['33a', '17.02A']) {
    expect(
      payload(await runToolContract(searchDocuments, { legalArea, kinds: ['law'] })),
    ).toMatchObject({ total: 1, items: [{ refId: law }] });
  }
});
