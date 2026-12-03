/** @fileoverview Amendment listing and exact reads over imported Lovdata note excerpts. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { z } from '@cyanheads/mcp-ts-core';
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
        `<section data-name="Kapittel 14"><div>${section('14-9', note(amlNote))}${section('14-10', note(`${actLink(modifier, '17 juni 2022 nr. 42')} (i kraft straks).`))}</div></section>`,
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
  expect(JSON.parse(content.text)).toEqual(response.structuredContent);
  return listAmendments.output.parse(response.structuredContent);
}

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
