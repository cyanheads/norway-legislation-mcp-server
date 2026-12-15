/** @fileoverview Title ranking, term prefixes and joint issuer filters on persisted documents. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { parseDocument } from '@/domain/parse-document.js';

const directory = await mkdtemp(join(tmpdir(), 'norlaw-title-'));
vi.stubEnv('NORLAW_MIRROR_DIR', directory);
const [
  { store },
  { documentWriter },
  { searchDocuments },
  { findRegulations },
  { listReference },
  { seedMirror },
] = await Promise.all([
  import('@/mirror/store.js'),
  import('@/mirror/write-document.js'),
  import('@/mcp-server/tools/definitions/search-documents.tool.js'),
  import('@/mcp-server/tools/definitions/find-regulations.tool.js'),
  import('@/mcp-server/tools/definitions/list-reference.tool.js'),
  import('./mirror-fixture.js'),
]);
const name = 'Skatteloven';
const principal = 'lov/1999-03-26-14';
const successor = 'lov/2025-01-10-9';
const otherAct = 'lov/2020-01-01-2';
const reg = 'forskrift/2023-02-03-4';
const health = 'Helse- og omsorgsdepartementet';
const food = 'Landbruks- og matdepartementet';
const compound = 'Barne-, likestillings- og inkluderingsdepartementet';
const joined = `${health}, ${food} og ${compound}`;

beforeAll(async () => {
  await seedMirror();
  const db = await store.raw();
  const write = documentWriter(db);
  for (const [refId, title, headers] of [
    [principal, 'Lov om skatt', `<dd class="titleShort">${name}</dd>`],
    [otherAct, 'Lov om Jan Mayen-skatteloven', '<dd class="dateOfPublication">2020-02-02</dd>'],
    [
      successor,
      'Ny lov om skatt',
      `<dd class="titleShort">${name}</dd><dd class="dateInForce">2030-01-01</dd>`,
    ],
    [
      reg,
      'Forskrift om skatteloven skattebetaling',
      `<dd class="dateOfPublication">2023-02-03</dd><dd class="basedOn"><a href="${principal}">Skatteloven</a></dd><dd class="ministry"><ul><li>${joined}</li></ul></dd>`,
    ],
  ] as const) {
    const law = refId.startsWith('lov/');
    const filename = law ? 'gjeldende-lover.tar.bz2' : 'gjeldende-sentrale-forskrifter.tar.bz2';
    const generation = db
      .prepare<{ active_generation: number }>(
        'SELECT active_generation FROM packages WHERE filename=?',
      )
      .get(filename);
    if (!generation) throw new Error('Expected an active fixture generation');
    const markup = `<header class="documentHeader"><dl><dd class="refid">${refId}</dd><dd class="dokid">${law ? 'NL' : 'SF'}/${refId}</dd><dd class="title">${title}</dd>${headers}</dl></header><main class="documentBody"><p>Tekst.</p></main>`;
    write(
      generation.active_generation,
      parseDocument(markup, { filename, member: refId, lastModified: '2025-11-01T00:00:00.000Z' }),
    );
  }
});

afterAll(async () => {
  await store.close();
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

function success(result: Awaited<ReturnType<typeof runToolContract>>) {
  expect(result.isError).not.toBe(true);
  const [first, notice] = result.content;
  if (first?.type !== 'text') throw new Error('Expected a formatted result');
  const payload: { notice?: unknown } = result.structuredContent ?? {};
  const { notice: expected, ...data } = payload;
  expect(JSON.parse(first.text)).toEqual(JSON.parse(JSON.stringify(data)));
  if (expected)
    expect(notice).toMatchObject({ type: 'text', text: expect.stringContaining(String(expected)) });
  return result.structuredContent;
}

it('treats blank area and issuer filters as absent and unknown issuers as empty', async () => {
  expect(
    success(await runToolContract(searchDocuments, { legalArea: ' ', ministry: ' ' })),
  ).toEqual(success(await runToolContract(searchDocuments, {})));
  expect(
    success(await runToolContract(findRegulations, { document: principal, ministry: ' ' })),
  ).toMatchObject({ total: 1 });
  expect(success(await runToolContract(searchDocuments, { ministry: 'Ukjent' }))).toMatchObject({
    total: 0,
  });
  expect(
    success(await runToolContract(findRegulations, { document: principal, ministry: 'Ukjent' })),
  ).toMatchObject({ total: 0 });
});

it('combines ministry guidance with other filters only on an empty result', async () => {
  const ministry = 'Ukjent';
  const docs = success(
    await runToolContract(searchDocuments, {
      ministry,
      legalArea: '14.2',
      celex: '32016R0679',
      edition: 'promulgated',
    }),
  );
  const regulations = success(
    await runToolContract(findRegulations, { document: principal, ministry }),
  );
  for (const result of [docs, regulations]) {
    expect(result).toMatchObject({
      total: 0,
      notice: expect.stringMatching(/ministry.*norlaw_list_reference.*ministries/),
    });
  }
  expect(docs).toMatchObject({ notice: expect.stringContaining('legal-area') });
  expect(docs).toMatchObject({ notice: expect.stringContaining('without celex') });
  expect(regulations).toMatchObject({ notice: expect.stringContaining('without a section') });
  expect(
    success(await runToolContract(findRegulations, { document: 'Ukjent lov', ministry })),
  ).toEqual(success(await runToolContract(findRegulations, { document: 'Ukjent lov' })));
  expect(
    success(
      await runToolContract(findRegulations, { document: principal, ministry: health, offset: 1 }),
    ),
  ).not.toHaveProperty('notice');
  expect(
    success(await runToolContract(searchDocuments, { ministry: health, offset: 1 })),
  ).not.toHaveProperty('notice');
});

it('preserves explicit date ordering, exact term matching and the complete issuer header', async () => {
  expect(
    success(await runToolContract(searchDocuments, { query: name, sort: 'date' })),
  ).toMatchObject({
    items: [{ refId: reg }, { refId: otherAct }, { refId: principal }],
    filters: { sort: 'date' },
  });
  expect(success(await runToolContract(searchDocuments, { query: 'skatte' }))).toMatchObject({
    total: 0,
  });
  expect(success(await runToolContract(searchDocuments, { ministry: joined }))).toMatchObject({
    total: 1,
    items: [{ refId: reg, ministry: joined }],
  });
});

it('ranks exact aliases before other laws and regulations and counts excluded records before paging', async () => {
  expect(success(await runToolContract(searchDocuments, { query: name }))).toMatchObject({
    items: [{ refId: principal }, { refId: otherAct }, { refId: reg }],
    total: 3,
    filters: { sort: 'relevance' },
    notice: expect.stringMatching(/1 .*excluded|excluded 1/i),
  });
  expect(
    success(await runToolContract(searchDocuments, { query: name, limit: 501, offset: 3 })),
  ).toMatchObject({ total: 3, limit: 500, items: [], notice: expect.stringContaining('1') });
  expect(
    success(await runToolContract(searchDocuments, { query: name, status: 'any' })),
  ).toMatchObject({ total: 4 });
  expect(
    success(await runToolContract(searchDocuments, { query: name, kinds: ['central_regulation'] })),
  ).not.toHaveProperty('notice');
});

it('intersects prefix and exact terms and counts each matching document once', async () => {
  expect(
    success(await runToolContract(searchDocuments, { query: 'skatte* skatte* forskrift' })),
  ).toMatchObject({ total: 1, items: [{ refId: reg }] });
  expect(
    success(await runToolContract(searchDocuments, { query: 'skatte* skattelov*' })),
  ).toMatchObject({ total: 3 });
  expect(
    success(await runToolContract(searchDocuments, { query: 'skatte* fraværende' })),
  ).toMatchObject({ total: 0 });
});

it('indexes comma and conjunction joined issuers while preserving compound department names', async () => {
  for (const ministry of [health, food, compound, joined]) {
    expect(success(await runToolContract(searchDocuments, { ministry }))).toMatchObject({
      items: [{ refId: reg, ministries: [health, food, compound], ministry: joined }],
    });
    expect(
      success(await runToolContract(findRegulations, { document: principal, ministry })),
    ).toMatchObject({ total: 1 });
  }
  const vocabulary = success(await runToolContract(listReference, { topic: 'ministries' }));
  expect(vocabulary).toMatchObject({
    reference: {
      entries: expect.arrayContaining(
        [health, food, compound].map((key) => expect.objectContaining({ key })),
      ),
    },
  });
  expect(JSON.stringify(vocabulary)).not.toContain(joined);
});
