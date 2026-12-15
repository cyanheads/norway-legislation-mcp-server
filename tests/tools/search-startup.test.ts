/** @fileoverview Tool discovery and diagnostics when the FTS driver cannot start. @module tests/tools/search-startup */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it, vi } from 'vitest';

vi.mock(import('@cyanheads/mcp-ts-core/mirror'), async (original) => {
  const api = await original();
  return {
    ...api,
    openSqliteHandle: vi
      .fn(api.openSqliteHandle)
      .mockRejectedValueOnce(new Error('SQLite unavailable')),
  };
});

it('keeps reference tools available and retries failed tokenizer initialization', async () => {
  const { searchText } = await import('@/mcp-server/tools/definitions/search-text.tool.js');
  const { listReference } = await import('@/mcp-server/tools/definitions/list-reference.tool.js');
  const { store } = await import('@/mirror/store.js');
  using unavailable = vi.spyOn(store, 'raw').mockRejectedValue(new Error('SQLite unavailable'));
  const reference = await runToolContract(listReference, { topic: 'freshness' });
  expect(reference.isError).not.toBe(true);
  expect(reference.structuredContent).toMatchObject({
    reference: { freshness: { failure: { code: 'mirror_store_unavailable' } } },
  });
  expect(reference.content[0]).toMatchObject({
    text: expect.stringContaining('mirror_store_unavailable'),
  });

  for (const [reason, hint] of [
    ['mirror_not_ready', 'freshness'],
    ['invalid_fts_query', 'indexable term'],
  ] as const) {
    const result = await runToolContract(searchText, { query: '---' });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ error: { data: { reason } } });
    expect(result.content).toContainEqual({ type: 'text', text: expect.stringContaining(hint) });
  }
  expect(unavailable).toHaveBeenCalledTimes(1);
});
