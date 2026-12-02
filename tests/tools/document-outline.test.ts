/** @fileoverview Compact navigation paths and exhaustive source outlines. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const directory = await mkdtemp(join(tmpdir(), 'norlaw-outline-'));
vi.stubEnv('NORLAW_MIRROR_DIR', directory);
const { store } = await import('@/mirror/store.js');
const { act, largeParagraph, seedMirror } = await import('./mirror-fixture.js');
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
