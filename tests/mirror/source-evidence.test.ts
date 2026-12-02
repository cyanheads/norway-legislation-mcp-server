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
const [{ store, parserVersion }, { documentWriter }, { searchText }, { listAmendments }] =
  await Promise.all([
    import('@/mirror/store.js'),
    import('@/mirror/write-document.js'),
    import('@/mcp-server/tools/definitions/search-text.tool.js'),
    import('@/mcp-server/tools/definitions/list-amendments.tool.js'),
  ]);

const act = 'lov/2007-06-29-75';
const amendment = 'lov/2024-04-15-2';
const build = '2025-11-01T00:00:00.000Z';
const filename = 'gjeldende-lover.tar.bz2';
const record = (refId: string, title: string, body: string) =>
  `<header class="documentHeader"><dl><dd class="refid">${refId}</dd><dd class="dokid">NL/${refId}</dd><dd class="title">${title}</dd><dd class="dateInForce">2024-05-01</dd></dl></header><main class="documentBody">${body}</main>`;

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
  expect(JSON.parse(content.text)).toEqual(JSON.parse(JSON.stringify(result.structuredContent)));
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
