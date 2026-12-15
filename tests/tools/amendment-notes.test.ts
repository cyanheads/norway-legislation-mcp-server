/** @fileoverview Amendment listing and exact reads over imported Lovdata note excerpts. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { PARSER_VERSION } from '@/domain/document.js';
import { parseDocument } from '@/domain/parse-document.js';

const directory = await mkdtemp(join(tmpdir(), 'norlaw-amendment-notes-'));
vi.stubEnv('NORLAW_MIRROR_DIR', directory);
const [{ store }, { documentWriter }, { listAmendments }, { getProvision }] = await Promise.all([
  import('@/mirror/store.js'),
  import('@/mirror/write-document.js'),
  import('@/mcp-server/tools/definitions/list-amendments.tool.js'),
  import('@/mcp-server/tools/definitions/get-provision.tool.js'),
]);
const build = '2026-12-02T02:31:00.000Z';
const filename = 'gjeldende-lover.tar.bz2';
const act = 'lov/2005-06-17-62';
const parent = 'lov/2022-03-18-10';
const modifier = 'lov/2022-06-17-42';
const resolution = 'forskrift/2022-03-18-412';
const next = 'lov/2023-03-17-3';
const affectedRegulation = 'forskrift/1963-05-31-9813';
const earlierRegulation = 'forskrift/2001-04-20-415';
const commencementRegulation = 'forskrift/2002-07-01-694';
const modifyingRegulation = 'forskrift/2002-07-01-693';
const pollutionRegulation = 'forskrift/2004-06-01-931';
const pollutionAmendment = 'forskrift/2023-09-29-1587';
const actLink = (id: string, label: string) => `<a href="/${id}">${label}</a>`;
const note = (body: string) => `<article class="changesToParent">${body}</article>`;
const section = (label: string, body: string) =>
  `<article class="legalArticle" data-name="§ ${label}"><h2>§ ${label}</h2>${body}</article>`;
const amlNote = `Endret ved lover ${actLink(parent, '18 mars 2022 nr. 10')} (i kraft 1 juli 2022 iflg. ${actLink(resolution, 'res. 18 mars 2022 nr. 412')}, endring endret ved lov ${actLink(modifier, '17 juni 2022 nr. 42')}), ${actLink(next, '17 mars 2023 nr. 3')} (i kraft 1 jan 2024).`;
let cold: Awaited<ReturnType<typeof runToolContract>>;

beforeAll(async () => {
  cold = await runToolContract(listAmendments, { document: act });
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
    for (const [refId, base, title, body, commencement] of [
      [
        act,
        'NL',
        'Arbeidsmiljøloven',
        `<section data-name="Kapittel 14"><div>${section(
          '14-1 a',
          note(
            `Tilføyd ved lov ${actLink('lov/2013-06-14-32', '14 juni 2013 nr. 32')} (ikr. 1 jan 2014 iflg. ${actLink('forskrift/2013-06-14-617', 'res. 14 juni 2013 nr. 617')}), opphevet ved lov ${actLink(next, '17 mars 2023 nr. 3')} (i kraft 1 jan 2024 iflg. ${actLink('forskrift/2023-03-17-341', 'res. 17 mars 2023 nr. 341')}).`,
          ),
        )}${section('14-9', note(amlNote))}${section('14-10', note(`${actLink(modifier, '17 juni 2022 nr. 42')} (i kraft straks).`))}</div></section>`,
        '',
      ],
      [
        'lov/2020-01-01-42',
        'NL',
        'Lov om beregning',
        section(
          '2-6',
          '<article class="legalP"><span class="latexInline">\\(f=\\frac{100\\%}{A}\\)</span> &amp;Delta;</article>',
        ),
        '',
      ],
      [
        'lov/1915-08-13-5',
        'NL',
        'Domstolloven',
        section(
          '73',
          note(
            `Endret ved ${actLink('lov/2013-06-21-82', '21 juni 2013 nr. 82')} (ikr. 1 juli 2014 iflg. ${actLink('forskrift/2013-09-27-1132', 'res. 27 sep 2013 nr. 1132')} som endret ved ${actLink('forskrift/2013-12-13-1449', 'res. 13 des 2013 nr. 1449')}).`,
          ),
        ),
        '',
      ],
      [
        'forskrift/1983-07-08-1252',
        'SF',
        'Forskrift om tilsetningsstoffer',
        section(
          '16a',
          note(
            `Tilføyd ved ${actLink('forskrift/1998-06-18-799', 'forskrift 18 juni 1998 nr. 799')} (i kraft 1 jan 1999 ifølge ${actLink('forskrift/1998-09-24-985', 'forskrift 24 sep 1998 nr. 985')} som endret ved ${actLink('forskrift/1998-12-18-1449', 'forskrift 18 des 1998 nr. 1449')}, med unntak av den delen av godkjenningsordningen som omfatter genmodifiserte tilsetningsstoffer, hvis ikrafttredelse utsettes til Kongen fatter beslutning om dette). Endret ved ${actLink('forskrift/2004-01-15-227', 'forskrift 15 jan 2004 nr. 227')}.`,
          ),
        ),
        '',
      ],
      [
        modifier,
        'LTI',
        'Endringslov til sosialtjenesteloven og arbeidsmiljøloven',
        '<p>Loven for øvrig trer i kraft straks.</p>',
        '2022-06-17, 2022-09-01, 2023-01-01',
      ],
      [
        affectedRegulation,
        'SF',
        'Forskrift om nordisk inndriving',
        section(
          '5',
          note(
            `Opphevet ved ${actLink(earlierRegulation, 'forskrift 20 april 2001 nr. 415')} (i kraft 1 juli 2002, endring endret ved forskrift ${actLink(commencementRegulation, '1 juli 2002 nr. 694')}).`,
          ),
        ) +
          section(
            '6',
            note(
              `${actLink(earlierRegulation, 'forskrift 20 april 2001 nr. 415')} (i kraft 1 juli 2002, endring endret ved forskrift ${actLink(modifyingRegulation, '1 juli 2002 nr. 693')}).`,
            ),
          ),
        '',
      ],
      [
        commencementRegulation,
        'LTI',
        'Ikrafttredelse av forskrift av 20. april 2001 nr. 415 om endring i forskrift til gjennomføring av konvensjonen',
        '<p>Forskrift av 20. april 2001 nr. 415 trer i kraft straks.</p>',
        '2002-07-01',
      ],
      [
        modifyingRegulation,
        'LTI',
        'Forskrift om endring i forskrift om endring i forskrift til gjennomføring av konvensjonen',
        '<p>Endringen trer i kraft straks.</p>',
        '2002-07-01',
      ],
      [
        pollutionRegulation,
        'SF',
        'Forskrift om begrensning av forurensning',
        section(
          '18-12',
          note(
            `Tilføyd ved forskrift ${actLink(pollutionAmendment, '29 sep 2023 nr. 1587')} (i kraft straks, men 1 jan 2025 for statsforvalteren).`,
          ),
        ),
        '',
      ],
      [
        pollutionAmendment,
        'LTI',
        'Forskrift om endring i forurensningsforskriften, avfallsforskriften og produktforskriften',
        '<p>Forskriften trer i kraft straks.</p>',
        '2023-09-29, 2025-01-01',
      ],
    ] as const) {
      const doc = parseDocument(
        `<html lang="nb"><header class="documentHeader"><dl><dd class="refid">${refId}</dd><dd class="dokid">${base}/${refId}</dd><dd class="title">${title}</dd><dd class="dateInForce">${commencement}</dd></dl></header><main class="documentBody">${body}</main></html>`,
        { filename, member: `${base.toLowerCase()}/${refId}.xml`, lastModified: build },
      );
      write(generation, doc);
    }
    db.prepare('UPDATE packages SET active_generation=? WHERE filename=?').run(
      generation,
      filename,
    );
  });
});

afterAll(async () => {
  await store.close();
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

async function list(args: z.input<typeof listAmendments.input>) {
  const response = await runToolContract(listAmendments, args);
  if (!('structuredContent' in response)) throw new Error('Expected amendments');
  const content = response.content[0];
  expect(content?.type).toBe('text');
  if (content?.type !== 'text') throw new Error('Expected amendment text');
  const { notice, ...payload } = z
    .record(z.string(), z.unknown())
    .parse(response.structuredContent);
  expect(JSON.parse(content.text)).toEqual(payload);
  if (notice !== undefined) {
    expect(response.content).toContainEqual({
      type: 'text',
      text: expect.stringContaining(z.string().parse(notice)),
    });
  }
  return { ...listAmendments.output.parse(payload), notice: z.string().optional().parse(notice) };
}

it('keeps unresolved documents distinct from past-end pages and empty histories', async () => {
  const unresolved = await list({ document: 'Ukjent lov' });
  expect(unresolved.notice).toContain('norlaw_search_documents');
  expect(unresolved.document).toBeUndefined();
  const end = await list({ document: act, section: '14-9', offset: 3 });
  expect(end).toMatchObject({ total: 3, items: [] });
  expect(end.notice).toBeUndefined();
  const empty = await list({ document: 'lov/2020-01-01-42' });
  expect(empty).toMatchObject({ total: 0, items: [], document: { refId: 'lov/2020-01-01-42' } });
  expect(empty.coverage.incomplete).toContain('gazette1');
});

it('explains empty histories using only applied filters and loaded evidence', async () => {
  const missing = await list({
    document: act,
    section: '14-9',
    promulgation: { from: '2035-01-01' },
  });
  expect(missing.total).toBe(0);
  expect(missing.notice).toMatch(/section.*promulgation/);
  expect(missing.notice).toContain('Try');
  expect(missing.notice).toContain('coverage.incomplete');
  const embedded = await list({
    document: 'Arbeidsmiljøloven § 14-9 annet ledd',
    inForce: { from: '2035-01-01' },
    includePending: false,
    promulgation: { from: ' ' },
  });
  expect(embedded.notice).toMatch(/whole section.*section.*inForce.*includePending: false/);
  expect(embedded.notice).not.toContain('promulgation');
  const none = await list({ document: 'lov/2020-01-01-42', section: ' ', inForce: {} });
  expect(none.notice).toMatch(/no linked amendment evidence.*loaded packages.*scope/i);
  expect(none.notice).not.toMatch(/inForce|includeWithdrawn|widen/);
});

it('returns literal formulas and references from stored provisions on both surfaces', async () => {
  const result = await runToolContract(getProvision, {
    document: 'lov/2020-01-01-42',
    provisions: ['§ 2-6 første ledd'],
  });
  expect(result.isError).not.toBe(true);
  const [block] = result.content;
  if (block?.type !== 'text') throw new Error('Expected provision text');
  expect(JSON.parse(block.text)).toEqual(result.structuredContent);
  expect(result.structuredContent).toMatchObject({
    provisions: [
      { outcome: 'found', part: { markdown: '\\\\(f=\\\\frac{100\\\\%}{A}\\\\) \\&Delta;' } },
    ],
  });
});

it('keeps the direct July amendment and excludes its commencement citation from amendment rows', async () => {
  const result = await list({ document: act, section: '§ 14-9' });
  expect(result.items).toContainEqual(
    expect.objectContaining({
      amendingRefId: parent,
      effectiveDates: ['2022-07-01'],
      statusBasis: 'target_commencement',
    }),
  );
  expect(result.items.map((row) => row.amendingRefId)).not.toContain(resolution);
  const repeal = await list({ document: affectedRegulation, section: '§ 5' });
  expect(repeal.items.map((row) => row.amendingRefId)).toEqual([earlierRegulation]);
});

it('keeps a direct som endret ved modifier and the separate linked commencement citation in its wording', () => {
  const html = `<header class="documentHeader"><dd class="refid">${act}</dd><dd class="dokid">NL/${act}</dd><dd class="title">Arbeidsmiljøloven</dd></header><main class="documentBody">${section('14-9', note(`Endret ved ${actLink(parent, '18 mars 2022 nr. 10')} som endret ved lov ${actLink(modifier, '17 juni 2022 nr. 42')} (i kraft 1 juli 2022 iflg. ${actLink(resolution, 'res. 18 mars 2022 nr. 412')}).`))}</main>`;
  const parsed = parseDocument(html, {
    filename,
    member: 'nl/nl-20050617-062.xml',
    lastModified: build,
  });
  expect(parsed.amendments).toMatchObject([
    { amendingRefId: parent, commencement: { dates: ['2022-07-01'] } },
    {
      amendingRefId: modifier,
      modifiesAmendmentRefId: parent,
      raw: expect.stringContaining(resolution),
      commencement: { dates: ['2022-07-01'] },
    },
  ]);
});

it('keeps modifications of commencement instruments in the note instead of producing amendment rows', async () => {
  for (const [
    document,
    label,
    amendment,
    support,
    supportModifier,
    effectiveDate,
    nextAmendment,
  ] of [
    [
      'lov/1915-08-13-5',
      '§ 73',
      'lov/2013-06-21-82',
      'forskrift/2013-09-27-1132',
      'forskrift/2013-12-13-1449',
      '2014-07-01',
      undefined,
    ],
    [
      'forskrift/1983-07-08-1252',
      '§ 16a',
      'forskrift/1998-06-18-799',
      'forskrift/1998-09-24-985',
      'forskrift/1998-12-18-1449',
      '1999-01-01',
      'forskrift/2004-01-15-227',
    ],
  ] as const) {
    const result = await list({ document, section: label });
    expect(result.items.map((row) => row.amendingRefId)).toEqual(
      nextAmendment ? [nextAmendment, amendment] : [amendment],
    );
    expect(result.items.at(-1)).toMatchObject({
      effectiveDates: [effectiveDate],
      evidence: [{ wording: expect.stringContaining(support) }],
    });
    expect(result.items.at(-1)?.evidence[0]?.wording).toContain(supportModifier);
  }
});

it('keeps introductory language with the clause it introduces', async () => {
  const result = await list({ document: 'forskrift/1983-07-08-1252', section: '§ 16a' });
  expect(result.items[0]?.evidence[0]?.wording).toBe(
    'Endret ved [forskrift 15 jan 2004 nr. 227](<https://lovdata.no/forskrift/2004-01-15-227>).',
  );
  const earlier = result.items.find(
    ({ amendingRefId }) => amendingRefId === 'forskrift/1998-06-18-799',
  );
  expect(earlier?.evidence[0]?.wording).not.toMatch(/Endret ved$/u);
});

it('uses the consolidated header’s explicit commencement role even without Gazette coverage', () => {
  const html = `<header class="documentHeader"><dd class="refid">${affectedRegulation}</dd><dd class="dokid">SF/${affectedRegulation}</dd><dd class="title">Forskrift om nordisk inndriving</dd><dd class="miscInformation"><strong>Endret</strong> ved forskrifter ${actLink(earlierRegulation, '20 april 2001 nr. 415')} som endret ${actLink(modifyingRegulation, '1 juli 2002 nr. 693')} og satt i kraft ${actLink(commencementRegulation, '1 juli 2002 nr. 694')}.</dd></header><main class="documentBody">${section('5', note(`Opphevet ved ${actLink(earlierRegulation, 'forskrift 20 april 2001 nr. 415')} (i kraft 1 juli 2002, endring endret ved forskrift ${actLink(commencementRegulation, '1 juli 2002 nr. 694')}).`))}</main>`;
  const parsed = parseDocument(html, {
    filename,
    member: 'sf/sf-19630531-9813.xml',
    lastModified: build,
  });
  expect(parsed.amendments.map(({ amendingRefId }) => amendingRefId)).toEqual([earlierRegulation]);
  expect(parsed.amendments[0]?.raw).toContain(commencementRegulation);
});

it('falls back for raw-only target commencement and filters with the record dates', async () => {
  expect(
    await list({
      document: pollutionRegulation,
      section: '§ 18-12',
      inForce: { from: '2023-09-29', to: '2023-09-29' },
    }),
  ).toMatchObject({
    items: [
      {
        amendingRefId: pollutionAmendment,
        status: 'in_force',
        statusBasis: 'amending_record_commencement',
        effectiveDates: ['2023-09-29', '2025-01-01'],
        evidence: [
          { commencement: { raw: 'straks', dates: [], flags: [], qualifiers: ['straks'] } },
        ],
      },
    ],
  });
  expect(
    (await list({ document: act })).items.find((row) => row.amendingRefId === modifier),
  ).toMatchObject({ statusBasis: 'target_commencement', effectiveDates: ['2022-07-01'] });
});

it('binds modifiers to the affected change with or without an intervening resolution', async () => {
  expect(
    await list({
      document: act,
      section: '§ 14-9',
      inForce: { from: '2022-07-01', to: '2022-07-01' },
    }),
  ).toMatchObject({
    total: 2,
    items: [
      {
        amendingRefId: modifier,
        effectiveDates: ['2022-07-01'],
        statusBasis: 'target_commencement',
        evidence: [{ modifiesAmendmentRefId: parent }],
        records: [{ commencement: { dates: ['2022-06-17', '2022-09-01', '2023-01-01'] } }],
      },
      { amendingRefId: parent },
    ],
  });
  expect(
    await list({
      document: act,
      section: '§ 14-9',
      inForce: { from: '2022-09-01', to: '2022-09-01' },
    }),
  ).toMatchObject({ total: 0, items: [] });
  expect(await list({ document: affectedRegulation, section: '§ 6' })).toMatchObject({
    total: 2,
    items: [
      {
        amendingRefId: modifyingRegulation,
        evidence: [{ modifiesAmendmentRefId: earlierRegulation }],
      },
      { amendingRefId: earlierRegulation },
    ],
  });
  expect(await list({ document: affectedRegulation, section: '§ 5' })).toMatchObject({
    items: [
      {
        amendingRefId: earlierRegulation,
        evidence: [{ wording: expect.stringContaining(commencementRegulation) }],
      },
    ],
  });
});

it('links each clause to the exact source node while keeping the complete authored note readable', async () => {
  const { items, limit, requestedLimit } = await list({
    document: act,
    section: '§ 14-9',
    limit: 501,
  });
  expect([limit, requestedLimit]).toEqual([500, 501]);
  const latest = items.find((item) => item.amendingRefId === next)?.evidence[0];
  const modified = items.find((item) => item.amendingRefId === modifier)?.evidence[0];
  expect(latest?.wording).toBe(
    '[17 mars 2023 nr. 3](<https://lovdata.no/lov/2023-03-17-3>) (i kraft 1 jan 2024).',
  );
  expect(modified?.wording).toContain('res. 18 mars 2022 nr. 412');
  expect(modified?.wording).not.toContain('17 mars 2023 nr. 3');
  if (!modified || !latest) throw new Error('Expected modifier and adjacent amendment');
  const locator = modified.noteLocator;
  expect(locator).toMatchObject({ sourcePath: expect.any(Array), build: modified.build });
  if (!locator) throw new Error('Expected note locator');
  expect(locator.sourcePath.length).toBeGreaterThan(2);
  const read = await runToolContract(getProvision, {
    document: modified.recordId,
    provisions: [locator],
  });
  expect(read).toMatchObject({
    structuredContent: {
      provisions: [
        { outcome: 'found', part: { markdown: expect.stringContaining(modified.wording) } },
      ],
    },
  });
  expect(read).toMatchObject({
    structuredContent: {
      provisions: [{ part: { markdown: expect.stringContaining(latest.wording) } }],
    },
  });
});

it('preserves amendment paging and reports invalid or unavailable scope on both surfaces', async () => {
  const first = await list({ document: act, section: '§ 14-9', limit: 1 });
  expect(first).toMatchObject({ total: 3, nextOffset: 1, items: [{ amendingRefId: next }] });
  expect(
    await list({ document: act, section: '§ 14-9', limit: 1, offset: first.nextOffset }),
  ).toMatchObject({ total: 3, nextOffset: 2, items: [{ amendingRefId: modifier }] });
  expect(await list({ document: act, section: '§ 14-9', offset: 4 })).toMatchObject({
    total: 3,
    items: [],
  });
  expect(await list({ document: act, section: '§ 55' })).toMatchObject({ total: 0, items: [] });
  const invalid = await runToolContract(listAmendments, {
    document: act,
    section: '§ 14-9 første ledd',
  });
  expect(invalid.structuredContent).toMatchObject({
    error: {
      data: {
        reason: 'invalid_section_filter',
        recovery: { hint: expect.stringContaining('section label') },
      },
    },
  });
  expect(invalid.content).toContainEqual({
    type: 'text',
    text: expect.stringContaining('Supply only the section label'),
  });
  const reversed = await runToolContract(listAmendments, {
    document: act,
    inForce: { from: '2023-01-01', to: '2022-01-01' },
  });
  expect(reversed.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.InvalidParams },
  });
  expect(reversed.content).toContainEqual({
    type: 'text',
    text: expect.stringContaining('first date'),
  });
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
});

it('attaches comma-joined, Nynorsk, and bold pending change verbs to their own clauses (#32)', async () => {
  const result = await list({ document: act, section: '§ 14-1a' });
  const added = result.items.find((item) => item.amendingRefId === 'lov/2013-06-14-32');
  const repealed = result.items.find((item) => item.amendingRefId === next);
  expect(added?.evidence[0]?.wording).toBe(
    'Tilføyd ved lov [14 juni 2013 nr. 32](<https://lovdata.no/lov/2013-06-14-32>) (ikr. 1 jan 2014 iflg. [res. 14 juni 2013 nr. 617](<https://lovdata.no/forskrift/2013-06-14-617>))',
  );
  expect(repealed?.evidence[0]?.wording).toBe(
    'opphevet ved lov [17 mars 2023 nr. 3](<https://lovdata.no/lov/2023-03-17-3>) (i kraft 1 jan 2024 iflg. [res. 17 mars 2023 nr. 341](<https://lovdata.no/forskrift/2023-03-17-341>)).',
  );

  const parseNote = (body: string, ref = 'lov/1981-04-08-7') =>
    parseDocument(
      `<html lang="nn"><header class="documentHeader"><dl><dd class="refid">${ref}</dd><dd class="dokid">NL/${ref}</dd><dd class="title">Testlov</dd></dl></header><main class="documentBody">${section('1', note(body))}</main></html>`,
      { filename, member: 'nl/test.xml', lastModified: build },
    ).amendments;

  const nynorsk = parseNote(
    `Føyd til ved lov ${actLink('lov/2004-11-26-74', '26 nov 2004 nr. 74')} (ikr. 1 des 2004), endra med lov ${actLink('lov/2006-06-09-17', '9 juni 2006 nr. 17')}, oppheva med lov ${actLink('lov/2007-06-29-92', '29 juni 2007 nr. 92')} (ikr. 1 juli 2007).`,
  );
  expect(nynorsk.map((item) => [item.amendingRefId, item.noteClause])).toEqual([
    [
      'lov/2004-11-26-74',
      'Føyd til ved lov [26 nov 2004 nr. 74](<https://lovdata.no/lov/2004-11-26-74>) (ikr. 1 des 2004)',
    ],
    [
      'lov/2006-06-09-17',
      'endra med lov [9 juni 2006 nr. 17](<https://lovdata.no/lov/2006-06-09-17>)',
    ],
    [
      'lov/2007-06-29-92',
      'oppheva med lov [29 juni 2007 nr. 92](<https://lovdata.no/lov/2007-06-29-92>) (ikr. 1 juli 2007).',
    ],
  ]);

  const variants = parseNote(
    `Tilføyet ved lov ${actLink('lov/2020-01-01-1', '1 jan 2020 nr. 1')}, føyt til med lov ${actLink('lov/2021-01-01-2', '1 jan 2021 nr. 2')}, endrast ved lov ${actLink('lov/2022-01-01-3', '1 jan 2022 nr. 3')}, tilføyes ved lov ${actLink('lov/2023-01-01-4', '1 jan 2023 nr. 4')}, tilføyast ved lov ${actLink('lov/2024-01-01-5', '1 jan 2024 nr. 5')}, føyes til ved lov ${actLink('lov/2025-01-01-6', '1 jan 2025 nr. 6')}, føyast til ved lov ${actLink('lov/2025-06-01-7', '1 juni 2025 nr. 7')}, oppheves ved lov ${actLink('lov/2026-01-01-8', '1 jan 2026 nr. 8')}, opphevast ved lov ${actLink('lov/2026-06-01-9', '1 juni 2026 nr. 9')}.`,
  );
  expect(variants.map((item) => item.noteClause?.split(' [')[0])).toEqual([
    'Tilføyet ved lov',
    'føyt til med lov',
    'endrast ved lov',
    'tilføyes ved lov',
    'tilføyast ved lov',
    'føyes til ved lov',
    'føyast til ved lov',
    'oppheves ved lov',
    'opphevast ved lov',
  ]);

  const pendingBold = parseNote(
    `Endret ved lov ${actLink('lov/1992-07-17-100', '17 juli 1992 nr. 100')}. <strong>Endres</strong> ved lov ${actLink('lov/2013-06-14-44', '14 juni 2013 nr. 44')} (ikr. fra den tid Kongen bestemmer).`,
    'lov/1981-05-22-25',
  );
  expect(pendingBold.map((item) => [item.amendingRefId, item.noteClause])).toEqual([
    [
      'lov/1992-07-17-100',
      'Endret ved lov [17 juli 1992 nr. 100](<https://lovdata.no/lov/1992-07-17-100>).',
    ],
    [
      'lov/2013-06-14-44',
      '**Endres** ved lov [14 juni 2013 nr. 44](<https://lovdata.no/lov/2013-06-14-44>) (ikr. fra den tid Kongen bestemmer).',
    ],
  ]);

  const afterModifier = parseNote(
    `Endret ved lover ${actLink(parent, '18 mars 2022 nr. 10')} (i kraft 1 juli 2022 iflg. ${actLink(resolution, 'res. 18 mars 2022 nr. 412')}, endring endret ved lov ${actLink(modifier, '17 juni 2022 nr. 42')}), endret ved lover ${actLink(next, '17 mars 2023 nr. 3')} (i kraft 1 jan 2024).`,
    act,
  );
  expect(afterModifier).toMatchObject([
    {
      amendingRefId: parent,
      commencement: { dates: ['2022-07-01'] },
      noteClause: expect.stringMatching(/17 juni 2022 nr\. 42.*?\)\)$/),
    },
    {
      amendingRefId: modifier,
      modifiesAmendmentRefId: parent,
      commencement: { dates: ['2022-07-01'] },
    },
    {
      amendingRefId: next,
      commencement: { dates: ['2024-01-01'] },
      noteClause:
        'endret ved lover [17 mars 2023 nr. 3](<https://lovdata.no/lov/2023-03-17-3>) (i kraft 1 jan 2024).',
    },
  ]);

  const nynorskModifier = parseNote(
    `Endra med ${actLink('lov/1962-03-09-1', 'lover 9 mars 1962 nr. 1')}, ${actLink('lov/2005-06-17-90', '17 juni 2005 nr. 90')} (ikr. 1 jan 2008 iflg. ${actLink('forskrift/2007-01-26-88', 'res. 26 jan 2007 nr. 88')}, endring endra med ${actLink('lov/2007-01-26-3', 'lov 26 jan 2007 nr. 3')}).`,
    'lov/1959-12-18-1',
  );
  expect(nynorskModifier).toMatchObject([
    { amendingRefId: 'lov/1962-03-09-1' },
    { amendingRefId: 'lov/2005-06-17-90', commencement: { dates: ['2008-01-01'] } },
    {
      amendingRefId: 'lov/2007-01-26-3',
      modifiesAmendmentRefId: 'lov/2005-06-17-90',
      commencement: { dates: ['2008-01-01'] },
    },
  ]);
});

it('keeps parenthetical transitional-rule links to the amending act as supporting text', () => {
  const ftrl = 'lov/1997-02-28-19';
  const html = `<html lang="nb"><header class="documentHeader"><dl><dd class="refid">${ftrl}</dd><dd class="dokid">NL/${ftrl}</dd><dd class="title">Folketrygdloven</dd></dl></header><main class="documentBody">${section(
    '14-9',
    note(
      `Endret ved lover ${actLink('lov/2022-03-18-11', '18 mars 2022 nr. 11')} (i kraft 2 aug 2022 iflg. ${actLink('forskrift/2022-03-18-416', 'res. 18 mars 2022 nr. 416')}, se endringsloven del III for overgangsregler), ${actLink('lov/2024-05-14-21', '14 mai 2024 nr. 21')} (i kraft 1 juli 2024 iflg. ${actLink('forskrift/2024-05-14-772', 'res. 14 mai 2024 nr. 772')}, se endringslovens <a href="/lov/2024-05-14-21/kapIII">del III</a> for overgangsregel).`,
    ),
  )}${section(
    '14-10',
    note(
      `Føyd til ved lov ${actLink('lov/2009-06-19-98', '19 juni 2009 nr. 98')} (ikr. 1 juli 2009 iflg. ${actLink('forskrift/2009-06-26-848', 'res. 26 juni 2009 nr. 848')}, sjå lovas <a href="/lov/2009-06-19-98/kapIX">IX</a>), oppheva med lov ${actLink('lov/2015-06-19-65', '19 juni 2015 nr. 65')}.`,
    ),
  )}</main></html>`;
  const parsed = parseDocument(html, { filename, member: 'nl/ftrl.xml', lastModified: build });
  const s149 = parsed.amendments.filter((item) => item.section === '§14-9');
  expect(s149.map((item) => item.amendingRefId)).toEqual([
    'lov/2022-03-18-11',
    'lov/2024-05-14-21',
  ]);
  expect(s149[1]).toMatchObject({
    amendingRefId: 'lov/2024-05-14-21',
    commencement: { dates: ['2024-07-01'] },
    noteClause:
      '[14 mai 2024 nr. 21](<https://lovdata.no/lov/2024-05-14-21>) (i kraft 1 juli 2024 iflg. [res. 14 mai 2024 nr. 772](<https://lovdata.no/forskrift/2024-05-14-772>), se endringslovens [del III](<https://lovdata.no/lov/2024-05-14-21/kapIII>) for overgangsregel).',
  });
  const s1410 = parsed.amendments.filter((item) => item.section === '§14-10');
  expect(s1410.map((item) => item.amendingRefId)).toEqual([
    'lov/2009-06-19-98',
    'lov/2015-06-19-65',
  ]);
  expect(s1410[0]?.noteClause).toContain(
    'sjå lovas [IX](<https://lovdata.no/lov/2009-06-19-98/kapIX>)',
  );
  expect(s1410[1]?.noteClause).toBe(
    'oppheva med lov [19 juni 2015 nr. 65](<https://lovdata.no/lov/2015-06-19-65>).',
  );
});

it('classifies announcement-header-only commencement resolutions while keeping amendments intact (#33)', async () => {
  const db = await store.raw();
  const target = 'lov/2020-05-01-99';
  const generation = Number(
    db
      .prepare<{ active_generation: number }>(
        'SELECT active_generation FROM packages WHERE filename = ?',
      )
      .get(filename)?.active_generation,
  );
  const cases: readonly [string, string, 'commencement' | 'amendment', boolean?][] = [
    [
      'forskrift/2023-06-16-943',
      'Ikraftsetting av lov 16. juni 2023 nr. 37 om endringer i arbeidsmiljøloven',
      'commencement',
    ],
    ['forskrift/2023-06-16-944', 'Ikrafttsetting av lov 16. juni 2023 nr. 37', 'commencement'],
    ['forskrift/2023-06-16-945', 'Ikraftsetjing av lov 16. juni 2023 nr. 37', 'commencement'],
    ['forskrift/2023-06-16-946', 'Ikrafttredelse av lov 16. juni 2023 nr. 37', 'commencement'],
    ['forskrift/2023-06-16-947', 'Ikraftredelse av lov 16. juni 2023 nr. 37', 'commencement'],
    ['forskrift/2023-06-16-948', 'Ikrafttreden av lov 16. juni 2023 nr. 37', 'commencement'],
    ['forskrift/2023-06-16-949', 'Ikraftsettelse av lov 16. juni 2023 nr. 37', 'commencement'],
    ['forskrift/2023-06-16-950', 'Delt ikraftsetting av lov 16. juni 2023 nr. 37', 'commencement'],
    [
      'forskrift/2023-06-16-951',
      'Delvis ikrafttredelse av lov 16. juni 2023 nr. 37',
      'commencement',
    ],
    [
      'forskrift/2023-06-16-952',
      'Utsatt ikrafttredelse av lov 16. juni 2023 nr. 37',
      'commencement',
    ],
    [
      'forskrift/2023-06-16-953',
      'Meddelelse om ikrafttredelse av lov 16. juni 2023 nr. 37',
      'commencement',
    ],
    [
      'forskrift/2023-06-16-954',
      'Vedtak om utsatt ikrafttredelse av forskrift 16. juni 2023 nr. 37',
      'commencement',
    ],
    [
      'forskrift/2023-06-16-955',
      'Beslutning om ny ikraftsetting av lov 16. juni 2023 nr. 37',
      'commencement',
    ],
    [
      'forskrift/2023-06-16-956',
      'Forskrift om delt ikrafttredelse av lov 16. juni 2023 nr. 37',
      'commencement',
    ],
    [
      'forskrift/2023-06-16-957',
      'Endring av delt ikraftsetting av lov 16. juni 2023 nr. 37',
      'commencement',
    ],
    [
      'forskrift/2023-06-16-958',
      'Endring i ikraftsetting av lov 16. juni 2023 nr. 37',
      'commencement',
    ],
    [
      'forskrift/2023-06-16-959',
      'Fremskynding av ikrafttredelse av lov 16. juni 2023 nr. 37',
      'commencement',
    ],
    [
      'forskrift/2023-06-16-960',
      'Utsettelse av ikrafttredelse av lov 16. juni 2023 nr. 37',
      'commencement',
    ],
    [
      'forskrift/2023-06-16-961',
      'Vedtak om endring i ikrafttredelse av lov 16. juni 2023 nr. 37',
      'commencement',
    ],
    [
      'lov/2015-06-19-65',
      'Lov om ikraftsetting av straffeloven 2005 (straffelovens ikraftsettingslov)',
      'amendment',
    ],
    [
      'forskrift/2023-06-16-962',
      'Forskrift om endring i forskrift om kapitalkrav (utsatt ikrafttredelse)',
      'amendment',
    ],
    ['forskrift/2023-06-16-963', 'Ikraftsetting av lov med note-evidens', 'amendment'],
    ['forskrift/2023-06-16-964', 'Ikraftsetting av lov med strukturert endring', 'amendment', true],
  ];
  const write = documentWriter(db);
  db.transaction(() => {
    write(
      generation,
      parseDocument(
        `<html lang="nb"><header class="documentHeader"><dl><dd class="refid">${target}</dd><dd class="dokid">NL/${target}</dd><dd class="title">Prøvelov for ikraftsetting</dd></dl></header><main class="documentBody">${section(
          '1',
          note(
            `Endret ved lov ${actLink('lov/2010-01-01-1', '1 jan 2010 nr. 1')}, ${actLink('forskrift/2023-06-16-963', '16 juni 2023 nr. 963')}.`,
          ),
        )}</main></html>`,
        { filename, member: 'nl/kind-target.xml', lastModified: build },
      ),
    );
    for (const [refId, title, , hasTarget] of cases) {
      const body = hasTarget
        ? `<article class="document-change"><article class="change" data-change-part="${target}/§1"><p>Endring.</p></article></article>`
        : '<p>I kraft 2024-01-01.</p>';
      write(
        generation,
        parseDocument(
          `<html lang="nb"><header class="documentHeader"><dl><dd class="refid">${refId}</dd><dd class="dokid">LTI/${refId}</dd><dd class="title">${title}</dd><dd class="dateInForce">2024-01-01</dd><dd class="changesToDocuments"><a href="/${target}">${target}</a></dd></dl></header><main class="documentBody">${body}</main></html>`,
          { filename, member: `lti/${refId}.xml`, lastModified: build },
        ),
      );
    }
  });

  const result = await list({ document: target, limit: 100 });
  expect(result.total).toBe(24);
  expect(result.items.filter((item) => item.kind === 'commencement')).toHaveLength(19);
  const byId = new Map(result.items.map((item) => [item.amendingRefId, item]));
  for (const [refId, , expectedKind] of cases) {
    expect(byId.get(refId)?.kind, refId).toBe(expectedKind);
  }
  expect(byId.get('lov/2010-01-01-1')?.kind).toBe('amendment');
  expect(byId.get('lov/2010-01-01-1')?.title).toBeUndefined();
  expect(PARSER_VERSION).toBe(10);
  expect(listAmendments.output.shape.items.element.shape.kind.description).toMatch(/commencement/i);

  const amendments = await list({ document: target, kind: 'amendment', limit: 501 });
  expect(amendments).toMatchObject({ total: 5, limit: 500, requestedLimit: 501 });
  expect(amendments.items.map((item) => item.amendingRefId)).toEqual([
    'forskrift/2023-06-16-962',
    'forskrift/2023-06-16-963',
    'forskrift/2023-06-16-964',
    'lov/2015-06-19-65',
    'lov/2010-01-01-1',
  ]);
  const input = { document: target, kind: 'commencement', limit: 1 } as const;
  const first = await list(input);
  expect(first).toMatchObject({
    total: 19,
    nextOffset: 1,
    items: [
      {
        amendingRefId: 'forskrift/2023-06-16-943',
        kind: 'commencement',
        evidence: [{ source: 'announcement_header' }],
      },
    ],
  });
  const end = await list({ ...input, offset: 19 });
  expect(end).toMatchObject({ total: 19, items: [] });
  expect(end.nextOffset).toBeUndefined();
  expect(end.notice).toBeUndefined();
  const empty = await list({ ...input, section: '1' });
  expect(empty.total).toBe(0);
  expect(empty.notice).toContain('kind');
  const bad = await runToolContract<Parameters<typeof runToolContract>[0]>(listAmendments, {
    document: target,
    kind: 'law',
  });
  expect(bad.structuredContent).toMatchObject({ error: { code: JsonRpcErrorCode.InvalidParams } });
  expect(bad.content).toContainEqual({ type: 'text', text: expect.stringContaining('kind') });
});

it('narrows changeNotes[].raw to each act clause in norlaw_get_provision while preserving single-act fallback (#34)', async () => {
  const multi = await runToolContract(getProvision, {
    document: act,
    provisions: ['§ 14-9', '§ 14-10'],
  });
  expect(multi.isError).not.toBe(true);
  const [textBlock] = multi.content;
  if (textBlock?.type !== 'text') throw new Error('Expected JSON text block');
  expect(JSON.parse(textBlock.text)).toEqual(multi.structuredContent);
  const parsed = getProvision.output.parse(multi.structuredContent);
  if (!parsed.found || !parsed.provisions) throw new Error('Expected found document');
  const [s149, s1410] = parsed.provisions;
  if (s149?.outcome !== 'found' || s1410?.outcome !== 'found' || !s149.part || !s1410.part)
    throw new Error('Expected found provisions');

  expect(s149.part.changeNotes).toHaveLength(3);
  const parentNote = s149.part.changeNotes.find((n) => n.amendingRefId === parent);
  const modifierNote = s149.part.changeNotes.find((n) => n.amendingRefId === modifier);
  const nextNote = s149.part.changeNotes.find((n) => n.amendingRefId === next);
  expect(parentNote?.raw).toContain('18 mars 2022 nr. 10');
  expect(parentNote?.raw).toContain('17 juni 2022 nr. 42');
  expect(parentNote?.raw).not.toContain('17 mars 2023 nr. 3');
  expect(modifierNote?.modifiesAmendmentRefId).toBe(parent);
  expect(modifierNote?.raw).toBe(parentNote?.raw);
  expect(nextNote?.raw).toBe(
    '[17 mars 2023 nr. 3](<https://lovdata.no/lov/2023-03-17-3>) (i kraft 1 jan 2024).',
  );
  expect(new Set(s149.part.changeNotes.map((n) => n.raw)).size).toBe(2);
  expect(s149.part.markdown).toContain('18 mars 2022 nr. 10');
  expect(s149.part.markdown).toContain('17 mars 2023 nr. 3');

  expect(s1410.part.changeNotes).toHaveLength(1);
  expect(s1410.part.changeNotes[0]?.raw).toBe(
    '[17 juni 2022 nr. 42](<https://lovdata.no/lov/2022-06-17-42>) (i kraft straks).',
  );
});

it('keeps undated amendment rows under a date range with neither bound (#46)', async () => {
  const constitution = 'lov/1814-05-17';
  const undated = 'forskrift/1984-07-27-1479';
  const dated = 'forskrift/2003-06-27-767';
  const db = await store.raw();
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
        `<html lang="nb"><header class="documentHeader"><dl><dd class="refid">${constitution}</dd><dd class="dokid">NL/${constitution}</dd><dd class="title">Kongeriket Norges Grunnlov</dd></dl></header><main class="documentBody">${section(
          '57',
          note(
            `Endret ved grunnlovsvedtak 30 mai 1984 kunngjort ved ${actLink(undated, 'res. 27 juli 1984 nr. 1479')}, 26 mai 2003 kunngjort ved ${actLink(dated, 'res. 27 juni 2003 nr. 767')}.`,
          ),
        )}</main></html>`,
        { filename, member: 'nl/date-range-constitution.xml', lastModified: build },
      ),
    );
    write(
      generation,
      parseDocument(
        `<html lang="no"><header class="documentHeader"><dl><dd class="dokid">LTI/${dated}</dd><dd class="dateInForce">2003-05-26</dd><dd class="changesToDocuments"><ul><li>${constitution}</li></ul></dd><dd class="dateOfPublication">2003-06-27</dd><dd class="journalNumber">2003-0570</dd><dd class="title">Kunngjøring av Grunnlovsbestemmelse om endring av Grunnloven § 57.</dd><dd class="refid">${dated}</dd></dl></header><main class="documentBody"><p>Stortinget har 26. mai 2003 vedtatt følgende endring i Grunnloven.</p></main></html>`,
        { filename, member: 'lti/date-range-announcement.xml', lastModified: build },
      ),
    );
  });

  const omitted = await runToolContract(listAmendments, { document: constitution });
  expect(listAmendments.output.parse(omitted.structuredContent)).toMatchObject({
    total: 2,
    items: [
      { amendingRefId: dated, promulgationDate: '2003-06-27', effectiveDates: ['2003-05-26'] },
      {
        amendingRefId: undated,
        status: 'unknown',
        statusBasis: 'unavailable',
        effectiveDates: [],
        sources: ['note'],
        records: [],
      },
    ],
  });
  expect(
    listAmendments.output.parse(omitted.structuredContent).items[1]?.promulgationDate,
  ).toBeUndefined();
  for (const ranges of [
    { promulgation: {} },
    { inForce: {} },
    { promulgation: {}, inForce: {} },
    { promulgation: { from: '  ', to: '' }, inForce: { from: '', to: '\n' } },
  ]) {
    const result = await runToolContract(listAmendments, { document: constitution, ...ranges });
    expect(result.structuredContent, JSON.stringify(ranges)).toEqual(omitted.structuredContent);
    expect(result.content, JSON.stringify(ranges)).toEqual(omitted.content);
  }
  for (const ranges of [
    { promulgation: { from: '1800-01-01' } },
    { promulgation: { to: '2999-12-31' } },
    { inForce: { from: '1800-01-01' } },
    { inForce: { to: '2999-12-31' } },
    { inForce: { from: '2003-05-26', to: '' } },
    { promulgation: { from: ' ', to: '2003-06-27' } },
  ]) {
    expect(await list({ document: constitution, ...ranges }), JSON.stringify(ranges)).toMatchObject(
      { total: 1, items: [{ amendingRefId: dated }] },
    );
  }
});
