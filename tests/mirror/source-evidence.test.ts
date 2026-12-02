/** @fileoverview Search coverage and paired amendment evidence from imported source markup. @module tests/mirror/source-evidence */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { parseDocument } from '@/domain/parse-document.js';

const directory = await mkdtemp(join(tmpdir(), 'norlaw-source-evidence-'));
vi.stubEnv('NORLAW_MIRROR_DIR', directory);
const [
  { store, parserVersion },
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
        .run(filename, build, build, parserVersion).lastInsertRowid,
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
  const invalid = await runToolContract(lookupCitation, {
    citations: Array<string>(26).fill(citations[0] ?? ''),
  });
  expect(invalid.isError).toBe(true);
  expect(invalid.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.InvalidParams },
  });
  expect(invalid.content).toContainEqual({
    type: 'text',
    text: expect.stringContaining('citations'),
  });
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
