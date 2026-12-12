/** @fileoverview Date validation with blank-bound handling disabled. @module tests/tools/strict-date-bounds.test */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, expect, it, vi } from 'vitest';

vi.stubEnv('NORLAW_ACCEPT_BLANK_DATE_BOUNDS', 'false');
const [{ dateRange }, { searchDocuments }, { listAmendments }] = await Promise.all([
  import('@/search/filters.js'),
  import('@/mcp-server/tools/definitions/search-documents.tool.js'),
  import('@/mcp-server/tools/definitions/list-amendments.tool.js'),
]);
afterAll(() => {
  vi.unstubAllEnvs();
});

it('rejects blank bounds as invalid ISO dates on both tools in strict mode', async () => {
  for (const range of [{ from: '' }, { to: '' }, { from: ' \n' }]) {
    expect(dateRange.safeParse(range).error?.issues.map((issue) => issue.code)).toEqual([
      'invalid_format',
    ]);
  }
  expect(dateRange.parse({})).toBeUndefined();
  expect(dateRange.parse({ to: '2024-02-29' })).toEqual({ to: '2024-02-29' });
  for (const [result, path] of [
    [await runToolContract(searchDocuments, { promulgation: { from: '' } }), 'promulgation.from'],
    [
      await runToolContract(listAmendments, { document: 'grunnloven', inForce: { to: ' ' } }),
      'inForce.to',
    ],
  ] as const) {
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: -32602, data: { reason: 'invalid_arguments' } },
    });
    expect(result.content).toContainEqual({ type: 'text', text: expect.stringContaining(path) });
  }
});
