/** @fileoverview Compact navigation paths and exhaustive source outlines. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const directory = await mkdtemp(join(tmpdir(), 'norlaw-outline-'));
vi.stubEnv('NORLAW_MIRROR_DIR', directory);
const { store } = await import('@/mirror/store.js');
const { act, largeParagraph, regulation, seedMirror } = await import('./mirror-fixture.js');
const { getDocument } = await import('@/mcp-server/tools/definitions/get-document.tool.js');
const { getProvision } = await import('@/mcp-server/tools/definitions/get-provision.tool.js');

beforeAll(seedMirror);
afterAll(async () => {
  await store.close();
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

function payload(result: Awaited<ReturnType<typeof runToolContract>>) {
  expect(result.isError).not.toBe(true);
  const body = result.content.find((block) => block.type === 'text' && block.text.startsWith('{'));
  if (body?.type !== 'text') throw new Error('Expected a JSON result.');
  const { notice, ...structured }: { notice?: string } = result.structuredContent ?? {};
  expect(JSON.parse(body.text)).toEqual(JSON.parse(JSON.stringify(structured)));
  if (notice)
    expect(result.content).toContainEqual({ type: 'text', text: expect.stringContaining(notice) });
  return result.structuredContent;
}

it('preserves portable locators for oversized selections', async () => {
  const result = getDocument.output.parse(
    payload(await runToolContract(getDocument, { document: act, part: '§ 3' })),
  );
  expect(result).toMatchObject({ view: 'outline', selection: [{ build: result.document?.build }] });
  expect(result.outline).toContainEqual(
    expect.objectContaining({
      kind: 'block',
      locator: expect.objectContaining({ build: result.document?.build }),
    }),
  );
  expect(result.markdown).toBeUndefined();
});

it('reads a citation-embedded part even when an outline mode is supplied', async () => {
  const result = payload(
    await runToolContract(getDocument, {
      document: 'lovdata.no/lov/2020-01-15-1/§1',
      outline: 'full',
    }),
  );
  expect(result).toMatchObject({ view: 'text', markdown: expect.stringContaining('Måker') });
  expect(result).not.toHaveProperty('outline');
});

it('returns compact source-ordered navigation and reuses the shared build for exact reads', async () => {
  const result = getDocument.output.parse(
    payload(await runToolContract(getDocument, { document: act })),
  );
  expect(result.outline?.map(({ label }) => label)).toEqual([
    'Kapittel 1',
    '§ 1',
    '§ 2',
    '§ 2',
    '§ 3',
  ]);
  expect(result.outline?.[0]).toMatchObject({
    kind: 'group',
    sizeBytes: expect.any(Number),
    sectionBounds: { first: '§ 1', last: '§ 3' },
  });
  const node = result.outline?.find(({ label }) => label === '§ 3');
  if (!node || !('sourcePath' in node) || !result.document)
    throw new Error('Expected a compact path and a shared build.');
  expect(node).not.toHaveProperty('locator');
  const locator = { sourcePath: node.sourcePath, build: result.document.build };
  const document = result.document.recordId;
  const read = await runToolContract(getProvision, { document, provisions: [locator] });
  expect(payload(read)).toMatchObject({
    provisions: [
      { outcome: 'found', part: { markdown: expect.stringContaining(largeParagraph.trim()) } },
    ],
  });
  const stale = await runToolContract(getProvision, {
    document,
    provisions: [{ ...locator, build: { ...locator.build, parserVersion: 0 } }],
  });
  expect(payload(stale)).toMatchObject({
    provisions: [{ outcome: 'source_build_changed', notice: expect.stringContaining('full') }],
  });
});

it('keeps the full tree opt-in and rejects unsupported outline modes', async () => {
  const result = getDocument.output.parse(
    payload(await runToolContract(getDocument, { document: act, outline: 'full' })),
  );
  expect(result.outline?.[0]).toMatchObject({
    kind: 'body',
    locator: { sourcePath: [], build: result.document?.build },
  });
  expect(
    result.outline?.some((node) => 'locator' in node && node.locator.sourcePath.length > 2),
  ).toBe(true);
  const bad = await runToolContract(getDocument, { document: act, outline: 'everything' as never });
  expect(bad.structuredContent).toMatchObject({
    error: {
      data: { reason: 'invalid_arguments', recovery: { hint: expect.stringContaining('outline') } },
    },
  });
});

it('returns a readable compact fallback body for an instrument without navigation rows', async () => {
  const body = payload(await runToolContract(getDocument, { document: regulation }));
  const result = getDocument.output.parse(body);
  expect(result.outline).toEqual([
    expect.objectContaining({
      kind: 'body',
      sourcePath: [],
      sizeBytes: Buffer.byteLength('Skjærgård omfattes.'),
    }),
  ]);
  expect(body).toMatchObject({ notice: expect.stringContaining('full') });
  if (!result.document) throw new Error('Expected a resolved document.');
  const read = await runToolContract(getProvision, {
    document: result.document.recordId,
    provisions: [{ sourcePath: [], build: result.document.build }],
  });
  expect(payload(read)).toMatchObject({
    provisions: [{ outcome: 'found', part: { markdown: 'Skjærgård omfattes.' } }],
  });
});

it('limits groups and explicit part outlines to their requested source scope', async () => {
  const groups = payload(await runToolContract(getDocument, { document: act, outline: 'groups' }));
  expect(getDocument.output.parse(groups).outline).toEqual([
    expect.objectContaining({
      kind: 'group',
      label: 'Kapittel 1',
      sectionBounds: { first: '§ 1', last: '§ 3' },
    }),
  ]);
  const full = getDocument.output.parse(
    payload(
      await runToolContract(getDocument, {
        document: act,
        part: '§ 1',
        outline: 'full',
      }),
    ),
  );
  expect(full).toMatchObject({ view: 'outline', selection: [{ sourcePath: [0, 1] }] });
  expect(full).not.toHaveProperty('markdown');
  expect(full.outline?.map((row) => row.kind)).toEqual(['provision', 'block', 'block', 'block']);
  expect(full.outline?.slice(1)).toEqual([
    expect.objectContaining({ locator: expect.objectContaining({ sourcePath: [0, 1, 0] }) }),
    expect.objectContaining({ locator: expect.objectContaining({ sourcePath: [0, 1, 1] }) }),
    expect.objectContaining({ locator: expect.objectContaining({ sourcePath: [0, 1, 2] }) }),
  ]);
  const empty = payload(
    await runToolContract(getDocument, { document: act, part: '§ 1', outline: 'groups' }),
  );
  expect(empty).toMatchObject({
    view: 'outline',
    outline: [],
    selection: [{ sourcePath: [0, 1] }],
    notice: expect.stringContaining('compact'),
  });
  if (!full.document) throw new Error('Expected a resolved document.');
  const { recordId, build } = full.document;
  const block = { sourcePath: [0, 1, 1], build };
  const scopedFallback = payload(
    await runToolContract(getDocument, {
      document: recordId,
      part: block,
      outline: 'compact',
    }),
  );
  expect(scopedFallback).toMatchObject({
    view: 'outline',
    selection: [block],
    outline: [{ kind: 'block', sourcePath: block.sourcePath }],
    notice: expect.stringContaining('full'),
  });
  const range = payload(
    await runToolContract(getDocument, {
      document: act,
      part: { from: { label: '§ 1' }, to: { label: '§ 2' } },
      outline: 'compact',
    }),
  );
  expect(range).toMatchObject({
    view: 'outline',
    outline: [{ label: '§ 1' }, { label: '§ 2' }],
    selection: [{ sourcePath: [0, 1] }, { sourcePath: [0, 2] }],
  });
  const stale = payload(
    await runToolContract(getDocument, {
      document: recordId,
      part: { ...block, build: { ...build, parserVersion: 0 } },
      outline: 'compact',
    }),
  );
  expect(stale).toMatchObject({
    partReason: 'source_build_changed',
    notice: expect.stringContaining('full'),
  });
  expect(stale).not.toHaveProperty('outline');
});
