/** @fileoverview Commencement and issuer contracts over imported source markup. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { PARSER_VERSION } from '@/domain/document.js';
import { parseDocument } from '@/domain/parse-document.js';

const directory = await mkdtemp(join(tmpdir(), 'norlaw-status-'));
vi.stubEnv('NORLAW_MIRROR_DIR', directory);
const [
  { store },
  { documentWriter },
  { searchDocuments },
  { searchText },
  { findRegulations },
  { getDocument },
  { listReference },
  { listAmendments },
] = await Promise.all([
  import('@/mirror/store.js'),
  import('@/mirror/write-document.js'),
  import('@/mcp-server/tools/definitions/search-documents.tool.js'),
  import('@/mcp-server/tools/definitions/search-text.tool.js'),
  import('@/mcp-server/tools/definitions/find-regulations.tool.js'),
  import('@/mcp-server/tools/definitions/get-document.tool.js'),
  import('@/mcp-server/tools/definitions/list-reference.tool.js'),
  import('@/mcp-server/tools/definitions/list-amendments.tool.js'),
]);

const act = 'lov/2000-01-01-1';
const regulation = 'forskrift/2020-01-01-1';
const amendment = 'forskrift/2022-01-01-1';
const published = '2025-01-01T23:30:00Z';
const ministries = ['Helse- og omsorgsdepartementet', 'Landbruks- og matdepartementet'];
const authority = `<dd class="basedOn"><a href="${act}">${act}</a></dd>`;

function source(dokId: string, title: string, headers: string, body: string) {
  const ref = dokId.slice(dokId.indexOf('/') + 1);
  return `<header class="documentHeader"><dl><dd class="refid">${ref}</dd><dd class="dokid">${dokId}</dd><dd class="title">${title}</dd>${headers}</dl></header><main class="documentBody">${body}</main>`;
}

beforeAll(async () => {
  const db = await store.raw();
  const write = documentWriter(db);
  const laws = 'gjeldende-lover.tar.bz2';
  const central = 'gjeldende-sentrale-forskrifter.tar.bz2';
  const gazette = 'lovtidend-avd1-2001-2025.tar.bz2';
  const local = 'lovtidend-avd2-2001-2025.tar.bz2';
  const generations = new Map<string, number>();
  for (const [family, filename] of Object.entries({
    laws,
    central,
    gazette1: gazette,
    gazette2: local,
  })) {
    db.prepare(
      "INSERT INTO packages(filename,family,last_modified,size_bytes,status) VALUES (?,?,?,512,'ready')",
    ).run(filename, family, published);
    const generation = Number(
      db
        .prepare(
          'INSERT INTO generations(filename,last_modified,size_bytes,built_at,parser_version) VALUES (?,?,512,?,?)',
        )
        .run(filename, published, published, PARSER_VERSION).lastInsertRowid,
    );
    generations.set(filename, generation);
    db.prepare('UPDATE packages SET active_generation=? WHERE filename=?').run(
      generation,
      filename,
    );
  }
  const provision =
    '<article class="legalArticle" data-name="§1"><h2>§ 1</h2><article class="legalP">Fjærlyng.</article></article>';
  const dated = '<dd class="dateInForce">2020-01-01</dd>';
  const future =
    '<article class="futureLegalArticle" data-name="§ 1"><h2>§ 1</h2><p>Ny tekst.</p></article>';
  const note = `<article class="changesToParent">Endret ved <a href="${amendment}">forskrift</a> (i kraft 2 jan 2025).</article>`;
  const additionalNotes = [
    ['§2', '3 jan 2025'],
    ['§3', 'Kongen bestemmer'],
    ['§4', ''],
  ]
    .map(
      ([section, effect]) =>
        `<article class="legalArticle" data-name="${section}"><h2>${section}</h2><p>Prøvetekst.</p><article class="changesToParent">Endret ved <a href="${amendment}">forskrift</a>${effect ? ` (i kraft ${effect})` : ''}.</article></article>`,
    )
    .join('');
  const rows = [
    [laws, 'nl/nl-20000101-001.xml', source(`NL/${act}`, 'Prøveloven', '', provision)],
    [
      central,
      'sf/sf-20200101-001.xml',
      source(
        `SF/${regulation}`,
        'Matforskriften',
        `${authority}<dd class="ministry"><ul>${ministries.map((name) => `<li><span>${name}</span></li>`).join('')}<li>${ministries[0]}</li></ul></dd>`,
        provision.replace('</article></article>', `</article>${note}</article>`) + additionalNotes,
      ),
    ],
    [
      central,
      'sf/sf-20200101-002.xml',
      source(
        'SF/forskrift/2020-01-01-2',
        'Venteforskriften',
        `${authority}<dd class="dateInForce">2030-01-01</dd><dd class="ministry">Finansdepartementet</dd>`,
        provision,
      ),
    ],
    [
      central,
      'sf/sf-20220101-001.xml',
      source(
        `SF/${amendment}`,
        'Endringsforskrift',
        '<dd class="dateInForce">2020-01-01, Kongen bestemmer</dd>',
        provision,
      ),
    ],
    [
      gazette,
      'lti/2022/sf-20220101-001.xml',
      source(`LTI/${amendment}`, 'Endringsforskrift', dated, future),
    ],
    [
      gazette,
      'lti/2022/sf-20220101-002.xml',
      source(
        'LTI/forskrift/2022-01-01-2',
        'Senere endring',
        dated,
        future.replace('data-name', 'data-date-in-force="2030-01-01" data-name'),
      ),
    ],
    [
      gazette,
      'lti/2022/sf-20220101-004.xml',
      source(
        'LTI/forskrift/2022-01-01-4',
        'Tilbaketrukket endring',
        dated,
        `<article class="change" data-date-in-force="2030-01-01" data-add-new-part="${regulation}/§5"><p>Ny tekst.</p></article><article class="gazettenote" data-gazette-note-type="Utgått">Meldingen er trukket.</article>`,
      ),
    ],
    [
      local,
      'ltii/2022/sf-20220101-003.xml',
      source(
        'LTII/forskrift/2022-01-01-3',
        'Prøvevikforskriften',
        `${authority}${dated}`,
        provision,
      ),
    ],
  ] as const;
  for (const [filename, member, markup] of rows) {
    const generation = generations.get(filename);
    if (generation === undefined) throw new Error('Missing generation');
    write(generation, parseDocument(markup, { filename, member, lastModified: published }));
  }
  db.exec(`INSERT INTO search_units(id,doc_id,title,heading,body)
    SELECT p.id,p.doc_id,d.title,COALESCE(p.heading,''),p.plain_text
    FROM parts p JOIN active_documents d ON d.id=p.doc_id
    WHERE p.searchable=1 AND p.plain_text <> ''`);
});

afterAll(async () => {
  await store.close();
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

function success(result: Awaited<ReturnType<typeof runToolContract>>) {
  expect(result.isError).not.toBe(true);
  const json = result.content.find((block) => block.type === 'text' && block.text.startsWith('{'));
  if (json?.type !== 'text') throw new Error('Expected formatted JSON');
  const data: { notice?: unknown } = result.structuredContent ?? {};
  const { notice, ...fields } = data;
  expect(JSON.parse(json.text)).toEqual(
    JSON.parse(JSON.stringify(result.content.length > 1 && notice ? fields : data)),
  );
  return data;
}

it('keeps strict status filters and gazette commencement separate', async () => {
  expect(
    success(
      await runToolContract(searchDocuments, { query: 'Venteforskriften', status: 'not_in_force' }),
    ),
  ).toMatchObject({ total: 1, items: [{ status: 'not_in_force' }] });
  expect(
    success(await runToolContract(findRegulations, { document: act, includeLocal: true })),
  ).toMatchObject({
    items: expect.arrayContaining([
      expect.objectContaining({
        document: expect.objectContaining({ kind: 'local_regulation' }),
        statusBasis: 'announcement_commencement',
        paths: expect.any(Array),
      }),
    ]),
  });
});

it('includes unknown status in consolidated default searches without claiming commencement', async () => {
  for (const status of [undefined, 'current', 'unknown'] as const) {
    expect(
      success(await runToolContract(searchDocuments, { query: 'Prøveloven', status })),
    ).toMatchObject({ total: 1, items: [{ status: 'unknown' }] });
  }
  expect(
    success(await runToolContract(searchDocuments, { query: 'Prøveloven', status: 'in_force' })),
  ).toMatchObject({ total: 0 });
  expect(
    success(await runToolContract(searchText, { query: 'fjærlyng', kinds: ['law'] })),
  ).toMatchObject({ total: 1 });
  expect(success(await runToolContract(findRegulations, { document: act }))).toMatchObject({
    total: 1,
    items: [{ document: { status: 'unknown' } }],
  });
});

it('finds joint issuers independently and lists the authored names once', async () => {
  const publishedMinistry =
    'Helse- og omsorgsdepartementet Landbruks- og matdepartementet Helse- og omsorgsdepartementet';
  for (const ministry of [...ministries, publishedMinistry]) {
    expect(
      success(await runToolContract(searchDocuments, { ministry, status: 'any', limit: 1 })),
    ).toMatchObject({
      total: 1,
      items: [{ refId: regulation, ministries, ministry: publishedMinistry }],
    });
    expect(
      success(await runToolContract(findRegulations, { document: act, ministry, status: 'any' })),
    ).toMatchObject({ total: 1, items: [{ ministries }] });
  }
  expect(
    success(
      await runToolContract(searchDocuments, { ministry: 'Kulturdepartementet', status: 'any' }),
    ),
  ).toMatchObject({ total: 0, items: [] });
  expect(
    success(
      await runToolContract(searchDocuments, {
        ministry: 'Finansdepartementet',
        status: 'any',
        offset: 1,
        limit: 501,
      }),
    ),
  ).toMatchObject({ total: 1, limit: 500, requestedLimit: 501, items: [] });
  expect(success(await runToolContract(getDocument, { document: regulation }))).toMatchObject({
    ministries,
  });
  expect(success(await runToolContract(listReference, { topic: 'ministries' }))).toMatchObject({
    reference: {
      entries: ['Finansdepartementet', ...ministries].map((name) => ({
        key: name,
        description: name,
      })),
    },
  });
});

it('distinguishes gazette replacement markup from dated pending text', async () => {
  expect(
    success(
      await runToolContract(searchDocuments, {
        edition: 'promulgated',
        query: 'Endringsforskrift',
        amendingActs: 'include',
      }),
    ),
  ).toMatchObject({ items: [{ refId: amendment, status: 'in_force' }] });
  expect(
    success(await runToolContract(getDocument, { document: amendment, edition: 'promulgated' })),
  ).toMatchObject({ document: { status: 'in_force' } });
  expect(
    success(
      await runToolContract(getDocument, {
        document: 'forskrift/2022-01-01-2',
        edition: 'promulgated',
      }),
    ),
  ).toMatchObject({ document: { status: 'partly_pending' } });
});

it('uses the matching provision commencement and the source build day in Oslo', async () => {
  expect(
    success(await runToolContract(listAmendments, { document: regulation, section: '§ 1' })),
  ).toMatchObject({
    items: [
      {
        status: 'in_force',
        statusBasis: 'target_commencement',
        effectiveDates: ['2025-01-02'],
        records: [{ status: 'in_force' }, { status: 'partly_pending' }],
      },
    ],
  });
});

it('preserves future, mixed, fallback and withdrawn amendment evidence', async () => {
  for (const [section, status, statusBasis, effectiveDates] of [
    ['§ 2', 'pending', 'target_commencement', ['2025-01-03']],
    ['§ 3', 'pending', 'target_commencement', []],
    ['§ 4', 'partly_pending', 'amending_record_commencement', ['2020-01-01']],
  ] as const) {
    expect(
      success(await runToolContract(listAmendments, { document: regulation, section })),
    ).toMatchObject({
      items: [{ status, statusBasis, effectiveDates }],
    });
  }
  for (const filter of [{ includePending: false }, { inForce: { from: '2025-01-04' } }]) {
    expect(
      success(
        await runToolContract(listAmendments, { document: regulation, section: '§ 2', ...filter }),
      ),
    ).toMatchObject({ items: [], total: 0 });
  }
  expect(success(await runToolContract(listAmendments, { document: regulation }))).toMatchObject({
    items: [
      {
        status: 'partly_pending',
        statusBasis: 'target_commencement',
        effectiveDates: ['2025-01-02', '2025-01-03'],
      },
    ],
  });
  expect(
    success(
      await runToolContract(listAmendments, {
        document: regulation,
        section: '§ 5',
        includeWithdrawn: true,
      }),
    ),
  ).toMatchObject({
    items: [
      {
        status: 'withdrawn',
        statusBasis: 'withdrawal',
        effectiveDates: ['2030-01-01'],
        evidence: [{ source: 'structured_target' }],
      },
    ],
  });
});

it('emits one status vocabulary across document and regulation tools', async () => {
  expect(
    success(await runToolContract(searchDocuments, { query: 'Matforskriften', status: 'any' })),
  ).toMatchObject({ items: [{ statusBasis: 'consolidated_commencement' }] });
  expect(
    success(
      await runToolContract(findRegulations, {
        document: act,
        status: 'any',
        kinds: ['central_regulation'],
      }),
    ),
  ).toMatchObject({
    items: [
      { statusBasis: 'consolidated_commencement' },
      { statusBasis: 'consolidated_commencement' },
    ],
  });
  expect(success(await runToolContract(getDocument, { document: regulation }))).toMatchObject({
    statusBasis: 'consolidated_commencement',
  });
  expect(
    success(
      await runToolContract(searchDocuments, {
        query: 'Prøvevikforskriften',
        kinds: ['local_regulation'],
      }),
    ),
  ).toMatchObject({ items: [{ statusBasis: 'announcement_commencement' }] });
  expect(
    success(
      await runToolContract(getDocument, {
        document: 'forskrift/2022-01-01-3',
        edition: 'promulgated',
      }),
    ),
  ).toMatchObject({ statusBasis: 'announcement_commencement' });
  const values = ['consolidated_commencement', 'announcement_commencement'];
  expect(searchDocuments.output.shape.items.element.shape.statusBasis.options).toEqual(values);
  expect(findRegulations.output.shape.items.element.shape.statusBasis.options).toEqual(values);
  expect(getDocument.output.shape.statusBasis.unwrap().options).toEqual(values);
});
