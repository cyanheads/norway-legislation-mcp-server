/** @fileoverview Offline tool contracts against a populated Lovdata mirror. @module tests/tools/mirror-contract.test */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const directory = await mkdtemp(join(tmpdir(), 'norlaw-tool-contract-'));
const { countBlank } = vi.hoisted(() => ({ countBlank: vi.fn() }));
vi.mock(import('@cyanheads/mcp-ts-core/utils'), async (original) => ({
  ...(await original()),
  createCounter: () => ({ add: countBlank }),
}));
vi.stubEnv('NORLAW_MIRROR_DIR', directory);
const [
  { store },
  { act, amendment, regulation, largeParagraph, seedMirror },
  { getDocument },
  { getProvision },
  { lookupCitation },
  { searchDocuments },
  { searchText },
  { findRegulations },
  { listAmendments },
  { listReference },
] = await Promise.all([
  import('@/mirror/store.js'),
  import('./mirror-fixture.js'),
  import('@/mcp-server/tools/definitions/get-document.tool.js'),
  import('@/mcp-server/tools/definitions/get-provision.tool.js'),
  import('@/mcp-server/tools/definitions/lookup-citation.tool.js'),
  import('@/mcp-server/tools/definitions/search-documents.tool.js'),
  import('@/mcp-server/tools/definitions/search-text.tool.js'),
  import('@/mcp-server/tools/definitions/find-regulations.tool.js'),
  import('@/mcp-server/tools/definitions/list-amendments.tool.js'),
  import('@/mcp-server/tools/definitions/list-reference.tool.js'),
]);

afterAll(async () => {
  await store.close();
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

type Contract = Awaited<ReturnType<typeof runToolContract>>;

function resultText(result: Contract) {
  return result.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n');
}

function success(result: Contract) {
  expect(result.isError, resultText(result)).not.toBe(true);
  const json = result.content.find((block) => block.type === 'text' && block.text.startsWith('{'));
  if (json?.type !== 'text') throw new Error('Expected the formatted JSON result');
  const payload: unknown = JSON.parse(json.text);
  const structured: { notice?: unknown } = result.structuredContent ?? {};
  const { notice, ...data } = structured;
  if (typeof notice === 'string' && result.content.length > 1) {
    expect(result.content).toContainEqual({
      type: 'text',
      text: expect.stringContaining(notice),
    });
    expect(payload).toEqual(JSON.parse(JSON.stringify(data)));
  } else expect(payload).toEqual(JSON.parse(JSON.stringify(structured)));
  return result.structuredContent;
}

function invalid(
  result: Contract,
  fragment: string | RegExp,
  code = JsonRpcErrorCode.InvalidParams,
) {
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    error: { code },
  });
  expect(resultText(result)).toMatch(fragment);
}

describe('before the first package is available', () => {
  it('returns cold freshness and tells readers how to recover', async () => {
    expect(success(await runToolContract(listReference, { topic: 'freshness' }))).toMatchObject({
      reference: { entries: [], freshness: { packages: [], worker: 'idle' } },
      coverage: { builds: [], incomplete: ['laws', 'central', 'gazette1', 'gazette2'] },
    });
    for (const miss of await Promise.all([
      runToolContract(getDocument, { document: act }),
      runToolContract(getProvision, { document: act, provisions: ['§ 1'] }),
      runToolContract(lookupCitation, { citations: [act] }),
      runToolContract(searchText, { celex: '32016R0679' }),
    ])) {
      expect(miss.isError).toBe(true);
      expect(miss.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.ServiceUnavailable,
          data: {
            reason: 'mirror_not_ready',
            recovery: { hint: expect.stringContaining('freshness') },
          },
        },
      });
      expect(resultText(miss)).toContain('norlaw_list_reference');
      expect(resultText(miss)).toContain('freshness');
    }
  });
});

describe('with active source packages', () => {
  beforeAll(seedMirror);

  it('declares the reasons callers receive and renders their recovery guidance', async () => {
    const mirror = 'mirror_not_ready';
    const readReasons = [
      mirror,
      'source_record_required',
      'edition_mismatch',
      'conflicting_citation_part',
    ];
    for (const [definition, reasons] of [
      [getDocument, [...readReasons, 'reversed_section_range', 'invalid_section_range']],
      [getProvision, readReasons],
      [
        searchText,
        [mirror, 'incompatible_filters', 'invalid_fts_query', 'empty_terms', 'invalid_celex'],
      ],
      [searchDocuments, [mirror, 'incompatible_filters', 'empty_terms', 'invalid_celex']],
      [findRegulations, [mirror, 'incompatible_filters', 'empty_terms']],
      [listAmendments, [mirror]],
    ] as const) {
      expect(definition.errors?.map(({ reason }) => reason)).toEqual(
        expect.arrayContaining([...reasons]),
      );
    }
    const doc = getDocument.output.parse(
      success(await runToolContract(getDocument, { document: act })),
    ).document;
    if (!doc) throw new Error('Expected a published law');
    const path = { sourcePath: [0], build: doc.build };
    for (const [result, reason] of [
      [await runToolContract(getDocument, { document: act, part: path }), 'source_record_required'],
      [
        await runToolContract(getProvision, { document: act, provisions: [path] }),
        'source_record_required',
      ],
      [
        await runToolContract(getDocument, { document: doc.recordId, edition: 'promulgated' }),
        'edition_mismatch',
      ],
      [
        await runToolContract(getProvision, {
          document: `NL/${act}`,
          edition: 'promulgated',
          provisions: ['§ 1'],
        }),
        'edition_mismatch',
      ],
      [
        await runToolContract(getDocument, { document: `${act} § 1`, part: '§ 2' }),
        'conflicting_citation_part',
      ],
      [
        await runToolContract(getDocument, { document: act, part: '§ 2 til § 1' }),
        'reversed_section_range',
      ],
      [
        await runToolContract(getDocument, {
          document: act,
          part: {
            from: { label: '§ 1', tail: [{ kind: 'ledd', value: 2 }] },
            to: { label: '§ 2' },
          },
        }),
        'invalid_section_range',
      ],
      [await runToolContract(searchDocuments, { celex: 'bad' }), 'invalid_celex'],
      [await runToolContract(searchDocuments, { query: '!!!' }), 'empty_terms'],
      [await runToolContract(searchDocuments, { appliesTo: '!!!' }), 'empty_terms'],
      [await runToolContract(searchText, { celex: 'bad' }), 'invalid_celex'],
      [
        await runToolContract(findRegulations, { document: act, kinds: ['law'] }),
        'incompatible_filters',
      ],
      [await runToolContract(searchText, { query: '"skjærgård' }), 'invalid_fts_query'],
    ] as const) {
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.ValidationError,
          data: {
            reason,
            recovery: { hint: expect.any(String) },
            ...(reason === 'edition_mismatch' && { requiredEdition: 'consolidated' }),
          },
        },
      });
      expect(resultText(result)).toContain(reason);
      const { error } = z
        .object({
          error: z.object({ data: z.object({ recovery: z.object({ hint: z.string() }) }) }),
        })
        .parse(result.structuredContent);
      expect(resultText(result).replaceAll('\\', '')).toContain(error.data.recovery.hint);
    }
  });

  it('rejects normalized-away filters even on an unresolved authority', async () => {
    for (const [result, field, topic] of [
      [await runToolContract(searchDocuments, { legalArea: '...' }), 'legalArea', 'legal_areas'],
      [
        await runToolContract(searchText, { query: 'måker', legalArea: '§' }),
        'legalArea',
        'legal_areas',
      ],
      [await runToolContract(searchDocuments, { ministry: '...' }), 'ministry', 'ministries'],
      [
        await runToolContract(findRegulations, { document: 'Ukjent lov', ministry: '...' }),
        'ministry',
        'ministries',
      ],
    ] as const) {
      expect.soft(result.structuredContent).toMatchObject({
        error: {
          data: { reason: 'empty_terms', recovery: { hint: expect.stringContaining(topic) } },
        },
      });
      for (const fragment of [field, 'norlaw_list_reference', topic])
        expect.soft(resultText(result).replaceAll('\\', '')).toContain(fragment);
    }
  });

  it('reads the ordered outline and inclusive sibling range', async () => {
    const outline = getDocument.output.parse(
      success(
        await runToolContract(getDocument, {
          document: 'Prøvearkivloven',
          language: '',
          outline: 'full',
        }),
      ),
    );
    expect(outline).toMatchObject({
      found: true,
      document: { refId: act, language: 'nb' },
      view: 'outline',
      ministry: 'Testdepartementet',
    });
    expect(outline.outline?.find((node) => node.kind === 'group')).toMatchObject({
      sectionBounds: { first: '§ 1', last: '§ 3' },
    });
    expect(
      outline.outline?.some((node) => 'locator' in node && node.locator.sourcePath.length > 2),
    ).toBe(true);

    const range = getDocument.output.parse(
      success(
        await runToolContract(getDocument, {
          document: act,
          part: { from: { label: '§ 1' }, to: { label: '§ 2' } },
        }),
      ),
    );
    expect(range.view).toBe('text');
    expect(range.markdown).toContain('Andre ledd om skjærgård.');
    expect(range.markdown).toContain('Prøvearkivet omfatter skjærgård.');
    expect(range.markdown).not.toContain('Blåbær');
  });

  it('retrieves an oversized provision from its outline selector and reports stale builds', async () => {
    const view = getDocument.output.parse(
      success(await runToolContract(getDocument, { document: act, part: '§ 3' })),
    );
    expect(view.view).toBe('outline');
    expect(view.markdown).toBeUndefined();
    const document = view.document?.recordId;
    const node = view.outline?.find(({ label }) => label === '§ 3');
    const locator = node && 'locator' in node ? node.locator : undefined;
    if (!document || !locator)
      throw new Error('Oversized outline must include an exact record and locator');
    const read = getProvision.output.parse(
      success(
        await runToolContract(getProvision, {
          document,
          provisions: [
            locator,
            {
              ...locator,
              build: { ...locator.build, parserVersion: locator.build.parserVersion + 1 },
            },
            '§ 99',
            locator,
          ],
        }),
      ),
    );
    expect(read.provisions?.map(({ outcome }) => outcome)).toEqual([
      'found',
      'source_build_changed',
      'not_found',
      'found',
    ]);
    expect(read.provisions?.[0]?.part?.markdown).toContain(largeParagraph.trim());
    expect(read.provisions?.[1]?.notice).toContain('norlaw_get_document');
    expect(read.provisions?.[3]).toEqual(read.provisions?.[0]);
    invalid(
      await runToolContract(getProvision, { document: act, provisions: [locator] }),
      'recordId',
      JsonRpcErrorCode.ValidationError,
    );
  });

  it('resolves citations independently, including an exact announcement and a missing part', async () => {
    const citations = [
      'Prøvearkivloven',
      `LTI/${amendment}`,
      `${act} § 99`,
      'Fraværende prøvelov',
      `${act} § 1 andre ledd`,
    ];
    expect(success(await runToolContract(lookupCitation, { citations }))).toMatchObject({
      results: [
        { citation: citations[0], outcome: 'found', document: { refId: act } },
        {
          citation: citations[1],
          outcome: 'found',
          document: { refId: amendment, edition: 'promulgated' },
        },
        { citation: citations[2], outcome: 'found', availability: 'not_found' },
        {
          citation: citations[3],
          outcome: 'not_found',
          notice: expect.stringContaining('norlaw_search_documents'),
        },
        {
          citation: citations[4],
          outcome: 'found',
          availability: 'found',
          provisionCitation: {
            locator: { sourcePath: expect.arrayContaining([0]) },
            chapterPath: ['kap1'],
          },
        },
      ],
    });
  });

  it('reads a nested subdivision and keeps a parallel future provision addressable', async () => {
    const read = getProvision.output.parse(
      success(
        await runToolContract(getProvision, {
          document: act,
          provisions: [{ label: '§ 1', tail: [{ kind: 'ledd', value: 2 }] }, '§ 2'],
        }),
      ),
    );
    expect(read.provisions?.[0]).toMatchObject({
      outcome: 'found',
      part: { markdown: 'Andre ledd om skjærgård.' },
    });
    expect(read.provisions?.[1]).toMatchObject({
      outcome: 'found',
      future: [{ state: 'future', markdown: expect.stringContaining('utvides i 2028') }],
    });
    const document = read.document?.recordId;
    const locator = read.provisions?.[1]?.future?.[0]?.locator;
    if (!document || !locator)
      throw new Error('Future text must include an exact record and locator');
    expect(
      success(await runToolContract(getProvision, { document, provisions: [locator] })),
    ).toMatchObject({
      provisions: [{ outcome: 'pending', part: { state: 'future', elementId: 'future-two' } }],
    });
  });

  it('preserves every item in maximum-size citation and provision batches', async () => {
    const citations = Array.from({ length: 25 }, (_, index) =>
      index % 2 ? `LTI/${amendment}` : act,
    );
    const resolved = lookupCitation.output.parse(
      success(await runToolContract(lookupCitation, { citations })),
    );
    expect(resolved.results.map(({ citation }) => citation)).toEqual(citations);
    expect(resolved.results.every(({ outcome }) => outcome === 'found')).toBe(true);

    const provisions = Array.from({ length: 10 }, (_, index) => (index % 2 ? '§ 2' : '§ 1'));
    const read = getProvision.output.parse(
      success(await runToolContract(getProvision, { document: act, provisions })),
    );
    expect(read.provisions?.map(({ requested, outcome }) => [requested, outcome])).toEqual(
      provisions.map((requested) => [requested, 'found']),
    );
  });

  it('pages title matches, applies legal-area and place filters, and reports the applied limit', async () => {
    const query = { query: 'prøvearkiv', sort: 'title' as const, limit: 1 };
    const first = searchDocuments.output.parse(
      success(await runToolContract(searchDocuments, query)),
    );
    expect(first).toMatchObject({ total: 2, nextOffset: 1, items: [{ refId: regulation }] });
    expect(success(await runToolContract(searchDocuments, { ...query, offset: 1 }))).toMatchObject({
      total: 2,
      offset: 1,
      items: [{ refId: act }],
    });
    expect(
      success(await runToolContract(searchDocuments, { ...query, limit: 501, offset: 2 })),
    ).toMatchObject({
      total: 2,
      items: [],
      requestedLimit: 501,
      limit: 500,
      offset: 2,
    });
    expect(success(await runToolContract(searchDocuments, { legalArea: '14.2' }))).toMatchObject({
      items: [{ refId: act, legalAreas: [{ code: '14.2', name: 'Arkiv' }] }],
    });
    expect(
      success(
        await runToolContract(searchDocuments, {
          kinds: ['local_regulation'],
          appliesTo: 'prøvevik',
        }),
      ),
    ).toMatchObject({
      items: [{ statusBasis: 'announcement_commencement', appliesTo: 'Prøvevik kommune' }],
    });
  });

  it('preserves the ISO schema and rejects malformed, reversed and unknown date bounds', async () => {
    const { dateRange } = await import('@/search/filters.js');
    const field = z.strictObject({ range: dateRange.optional() });
    const iso = z
      .strictObject({
        from: z.iso.date().optional().describe('Inclusive first date.'),
        to: z.iso.date().optional().describe('Inclusive last date.'),
      })
      .optional();
    for (const io of ['input', 'output'] as const) {
      expect(z.toJSONSchema(dateRange, { io })).toEqual(z.toJSONSchema(iso, { io }));
    }
    for (const [range, expected] of [
      [undefined, undefined],
      [{}, undefined],
      [{ from: '2020-01-01' }, { from: '2020-01-01' }],
      [{ to: '2020-01-01' }, { to: '2020-01-01' }],
      [
        { from: '2020-01-01', to: '2020-01-01' },
        { from: '2020-01-01', to: '2020-01-01' },
      ],
    ] as const) {
      const parsed = field.safeParse(range === undefined ? {} : { range });
      expect(parsed.success, JSON.stringify(range)).toBe(true);
      expect(parsed.data?.range, JSON.stringify(range)).toEqual(expected);
    }
    for (const [range, code] of [
      [{ from: '2023-02-29' }, 'invalid_format'],
      [{ to: ' 2024-02-29' }, 'invalid_format'],
      [{ from: null }, 'invalid_type'],
      [{ from: '2021-01-01', to: '2020-01-01' }, 'custom'],
      [{ since: '2020-01-01' }, 'unrecognized_keys'],
      [null, 'invalid_type'],
    ] as const) {
      expect(
        field.safeParse({ range }).error?.issues.map((issue) => issue.code),
        JSON.stringify(range),
      ).toEqual([code]);
    }
  });

  it('searches with a bound-less date range exactly as without it, filters included (#46)', async () => {
    const omitted = await runToolContract(searchDocuments, {});
    const expected = success(omitted);
    expect(expected).toMatchObject({ total: 3 });
    for (const ranges of [
      { promulgation: {} },
      { inForce: {} },
      { promulgation: {}, inForce: {} },
      { promulgation: { from: '', to: '  ' }, inForce: { from: '\t', to: '\u00a0' } },
    ]) {
      const result = await runToolContract(searchDocuments, ranges);
      expect(success(result), JSON.stringify(ranges)).toEqual(expected);
      expect(result.content, JSON.stringify(ranges)).toEqual(omitted.content);
    }
    expect(
      success(await runToolContract(searchDocuments, { promulgation: { from: '1800-01-01' } })),
    ).toMatchObject({ total: 0, items: [], filters: { promulgation: { from: '1800-01-01' } } });
  });

  it('retains the nonblank bound in the query and the filter echo', async () => {
    for (const [field, range, expected, total] of [
      ['inForce', { from: '', to: '2024-05-01' }, { to: '2024-05-01' }, 3],
      ['inForce', { from: '2024-05-02', to: ' ' }, { from: '2024-05-02' }, 0],
      ['promulgation', { from: '  ', to: '2999-01-01' }, { to: '2999-01-01' }, 0],
      ['promulgation', { from: '1800-01-01', to: '' }, { from: '1800-01-01' }, 0],
    ] as const) {
      const result = success(
        await runToolContract(searchDocuments, { [field]: range, limit: 501, offset: 4 }),
      );
      expect(result).toMatchObject({ total, items: [], limit: 500, offset: 4 });
      expect(searchDocuments.output.parse(result).filters[field]).toStrictEqual(expected);
    }
  });

  it('counts and logs only accepted blanks, once even after a repair', async () => {
    const debug = vi.fn();
    const observed: typeof searchDocuments = {
      ...searchDocuments,
      handler(input, ctx) {
        return searchDocuments.handler(input, { ...ctx, log: { ...ctx.log, debug } });
      },
    };
    countBlank.mockClear();
    invalid(
      await runToolContract(observed, { inForce: { from: '', to: '2023-02-29' } }),
      'inForce.to',
    );
    success(
      await runToolContract(observed, {
        inForce: { from: '\t', to: '2024-05-01' },
        promulgation: { from: null, to: ' ' },
      }),
    );
    expect(countBlank.mock.calls).toEqual([
      [1, { field: 'promulgation', bound: 'to' }],
      [1, { field: 'inForce', bound: 'from' }],
    ]);
    expect(debug.mock.calls).toEqual([
      [expect.any(String), { field: 'promulgation', bound: 'to' }],
      [expect.any(String), { field: 'inForce', bound: 'from' }],
    ]);
    expect(JSON.stringify(debug.mock.calls)).not.toContain('2024-05-01');
  });

  it('pages global FTS hits and reads a matching source selector', async () => {
    const query = { query: 'skjær*', limit: 1 };
    const first = searchText.output.parse(success(await runToolContract(searchText, query)));
    const second = searchText.output.parse(
      success(await runToolContract(searchText, { ...query, offset: 1 })),
    );
    expect(first).toMatchObject({ total: 3, nextOffset: 1 });
    expect(second).toMatchObject({
      total: 3,
      nextOffset: 2,
      groups: [{ hits: [{ position: 2, snippet: expect.stringMatching(/⟦[Ss]kjærgård⟧/) }] }],
    });
    const third = searchText.output.parse(
      success(await runToolContract(searchText, { ...query, offset: 2 })),
    );
    const wholePage = searchText.output.parse(
      success(await runToolContract(searchText, { ...query, limit: 3 })),
    );
    const orderedHits = (page: typeof wholePage) =>
      page.groups.flatMap(({ document, hits }) => hits.map((hit) => ({ document, hit })));
    expect([...orderedHits(first), ...orderedHits(second), ...orderedHits(third)]).toEqual(
      orderedHits(wholePage).sort((a, b) => a.hit.position - b.hit.position),
    );
    const group = first.groups[0];
    const hit = group?.hits[0];
    if (!group || !hit) throw new Error('Expected a matching FTS hit');
    expect(hit.snippet).toMatch(/⟦[Ss]kjærgård⟧/);
    expect(
      success(
        await runToolContract(getProvision, {
          document: group.document.recordId,
          provisions: [hit.locator],
        }),
      ),
    ).toMatchObject({
      provisions: [{ outcome: 'found', part: { markdown: expect.stringMatching(/skjærgård/i) } }],
    });
    const db = await store.raw();
    const prepare = vi.spyOn(db, 'prepare');
    try {
      expect(
        success(await runToolContract(searchText, { ...query, limit: 201, offset: 4 })),
      ).toMatchObject({
        total: 3,
        offset: 4,
        limit: 200,
        requestedLimit: 201,
        groups: [],
      });
      const searchStatements = prepare.mock.calls
        .map(([sql]) => sql)
        .filter((sql) => sql.includes('search_fts'));
      expect(searchStatements).toHaveLength(1);
      expect(searchStatements[0]).toContain('GROUP BY doc_id');
      expect(searchStatements[0]).not.toContain('snippet(');
      expect(searchStatements[0]).not.toContain('ROW_NUMBER()');
    } finally {
      prepare.mockRestore();
    }
    expect(
      success(await runToolContract(searchText, { ...query, documents: ['Fraværende prøvelov'] })),
    ).toMatchObject({
      total: 0,
      groups: [],
      unresolved: [{ input: 'Fraværende prøvelov', reason: 'not_found' }],
      notice: expect.any(String),
    });
    expect(
      success(await runToolContract(searchText, { ...query, legalArea: '14.2' })),
    ).toMatchObject({
      total: 2,
      groups: [{ document: { refId: act } }],
    });
    const malformed = await runToolContract(searchText, { query: '"skjærgård' });
    invalid(malformed, 'quoted phrase', JsonRpcErrorCode.ValidationError);
    expect(malformed.structuredContent).toMatchObject({
      error: { data: { reason: 'invalid_fts_query' } },
    });
  });

  it('finds direct and delegated authority with both source links', async () => {
    expect(
      success(
        await runToolContract(findRegulations, {
          document: act,
          section: '§ 1',
          kinds: ['central_regulation'],
          limit: 501,
        }),
      ),
    ).toMatchObject({
      total: 1,
      limit: 500,
      items: [
        {
          document: { refId: regulation },
          paths: [
            { type: 'direct', section: '§1', url: expect.stringContaining(act) },
            {
              type: 'via_delegation',
              section: '§1',
              delegationRecordId: expect.stringMatching(/^norlaw:/),
              viaUrl: expect.stringContaining('/DEL/'),
            },
          ],
        },
      ],
    });
    expect(
      success(
        await runToolContract(findRegulations, {
          document: act,
          section: '§ 2',
          includeLocal: true,
        }),
      ),
    ).toMatchObject({ total: 0, items: [] });
    expect(
      success(
        await runToolContract(findRegulations, {
          document: act,
          section: '§ 1',
          includeLocal: true,
          kinds: ['local_regulation'],
        }),
      ),
    ).toMatchObject({
      total: 1,
      items: [{ statusBasis: 'announcement_commencement', appliesTo: 'Prøvevik kommune' }],
    });
    expect(
      success(
        await runToolContract(findRegulations, {
          document: act,
          kinds: ['central_regulation'],
          offset: 1,
        }),
      ),
    ).toMatchObject({ total: 1, items: [] });
  });

  it('follows only direct legal bases for a regulation or delegation authority', async () => {
    const delegation = 'forskrift/2021-02-01-2';
    for (const [authority, child, section] of [
      [regulation, delegation, '§ 2'],
      [delegation, regulation, undefined],
    ] as const) {
      const response = success(
        await runToolContract(findRegulations, { document: authority, section }),
      );
      expect(response).toMatchObject({
        act: { refId: authority },
        total: 1,
        items: [
          {
            document: { refId: child },
            paths: [{ type: 'direct', url: expect.stringContaining(authority) }],
          },
        ],
      });
    }
    expect(
      success(await runToolContract(findRegulations, { document: regulation, section: '§ 99' })),
    ).toMatchObject({ act: { refId: regulation }, total: 0, items: [] });
    expect(
      success(await runToolContract(findRegulations, { document: `LTI/${amendment}` })),
    ).toMatchObject({ act: { refId: amendment, edition: 'promulgated' }, items: [] });
  });

  it('keeps document and part amendment evidence distinct within one amending act', async () => {
    expect(
      success(await runToolContract(listAmendments, { document: act, limit: 501 })),
    ).toMatchObject({
      total: 1,
      limit: 500,
      items: [
        {
          amendingRefId: amendment,
          effectiveDates: ['2024-05-01'],
          evidence: [
            { source: 'announcement_header', wording: expect.stringContaining(act) },
            { source: 'structured_target', section: '§1', partPath: '§1/ledd/2', action: 'change' },
          ],
          records: [{ edition: 'promulgated', journalNumber: '2024-0002' }],
        },
      ],
    });
    expect(
      success(await runToolContract(listAmendments, { document: act, section: '§ 1' })),
    ).toMatchObject({
      total: 1,
      items: [{ evidence: [{ source: 'structured_target', partPath: '§1/ledd/2' }] }],
    });
    for (const filters of [
      { section: '§ 2' },
      { inForce: { from: '2024-05-02' } },
      { offset: 1 },
    ]) {
      expect(
        success(await runToolContract(listAmendments, { document: act, ...filters })),
      ).toMatchObject({ items: [] });
    }
  });

  it('returns indexed reference vocabulary and published package diagnostics', async () => {
    expect(success(await runToolContract(listReference, { topic: 'legal_areas' }))).toMatchObject({
      reference: { entries: [{ key: '14.2', parent: '14', description: 'Arkiv' }] },
      coverage: { incomplete: [], stale: [] },
    });
    expect(success(await runToolContract(listReference, { topic: 'ministries' }))).toMatchObject({
      reference: { entries: [{ key: 'Testdepartementet' }] },
    });
    const fresh = listReference.output.parse(
      success(await runToolContract(listReference, { topic: 'freshness' })),
    );
    expect(fresh.reference.freshness?.packages).toHaveLength(4);
    expect(fresh.reference.freshness?.packages[0]).toMatchObject({
      family: 'laws',
      status: 'ready',
      advertised: { filename: 'gjeldende-lover.tar.bz2', sizeBytes: 512 },
      active: { filename: 'gjeldende-lover.tar.bz2', sizeBytes: 512 },
    });
  });

  /** Seeded last: these laws change the legal-area and ministry vocabulary the tests above pin. */
  describe('with laws sharing legal areas at different array positions', () => {
    const areaPath = (...areas: [string, string][]) =>
      `<li>${areas.map(([code, name]) => `<a href="legal-areas/${code}" title="${name}">${name}</a>`).join(' &gt; ')}</li>`;
    const transport: [string, string] = ['33', 'Transport og kommunikasjoner'];
    const shipping: [string, string] = ['33.05', 'Skipsfart'];
    const laws = [
      [
        'lov/2019-03-01-11',
        'Samferdselsdepartementet',
        areaPath(['29', 'Stats-, statsforfatnings- og statsborgerrett'], ['29.01', 'Forsvaret']) +
          areaPath(transport, shipping),
      ],
      [
        'lov/2019-03-01-12',
        'Samferdselsdepartementet',
        areaPath(transport, shipping) +
          areaPath(['20', 'Landbruk, jakt og skogbruk'], ['20.07', 'Reindrift']),
      ],
      [
        'lov/2019-03-01-13',
        'Arbeids- og inkluderingsdepartementet',
        areaPath(
          ['24', 'Pensjons- og trygderett'],
          ['24.04', 'Ytelser ved sykdom m.m.'],
          ['24.04.07', 'Arbeidsavklaringspenger'],
        ),
      ],
    ] as const;

    beforeAll(async () => {
      const [{ parseDocument }, { documentWriter }] = await Promise.all([
        import('@/domain/parse-document.js'),
        import('@/mirror/write-document.js'),
      ]);
      const filename = 'gjeldende-lover.tar.bz2';
      const db = await store.raw();
      const generation = db
        .prepare<{ active_generation: number }>(
          'SELECT active_generation FROM packages WHERE filename = ?',
        )
        .get(filename)?.active_generation;
      if (generation === undefined) throw new Error('Expected an active laws generation');
      const write = documentWriter(db);
      db.transaction(() => {
        for (const [refId, ministry, areas] of laws) {
          write(
            generation,
            parseDocument(
              `<html lang="nb"><body><header class="documentHeader"><dl><dd class="refid">${refId}</dd><dd class="dokid">NL/${refId}</dd><dd class="title">Lov om områdeprøve ${refId.slice(-2)}</dd><dd class="dateInForce">2019-03-01</dd><dd class="ministry"><ul><li>${ministry}</li></ul></dd><dd class="legalArea"><ul>${areas}</ul></dd></dl></header><main class="documentBody"><p>Områdeprøve.</p></main></body></html>`,
              {
                filename,
                member: `nl/${refId.replaceAll('/', '-')}.xml`,
                lastModified: '2025-11-01T00:00:00.000Z',
              },
            ),
          );
        }
      });
    });

    it('lists each legal area code once, ordered by code, whatever its array position (#41)', async () => {
      const result = listReference.output.parse(
        success(await runToolContract(listReference, { topic: 'legal_areas' })),
      );
      expect(result.reference.entries).toEqual([
        { key: '14.2', description: 'Arkiv', parent: '14' },
        { key: '20', description: 'Landbruk, jakt og skogbruk' },
        { key: '20.07', description: 'Reindrift', parent: '20' },
        { key: '24', description: 'Pensjons- og trygderett' },
        { key: '24.04', description: 'Ytelser ved sykdom m.m.', parent: '24' },
        { key: '24.04.07', description: 'Arbeidsavklaringspenger', parent: '24' },
        { key: '29', description: 'Stats-, statsforfatnings- og statsborgerrett' },
        { key: '29.01', description: 'Forsvaret', parent: '29' },
        { key: '33', description: 'Transport og kommunikasjoner' },
        { key: '33.05', description: 'Skipsfart', parent: '33' },
      ]);
    });

    it('keeps the ministry vocabulary grouped by normalized name', async () => {
      const result = listReference.output.parse(
        success(await runToolContract(listReference, { topic: 'ministries' })),
      );
      expect(result.reference.entries).toEqual(
        [
          'Arbeids- og inkluderingsdepartementet',
          'Samferdselsdepartementet',
          'Testdepartementet',
        ].map((name) => ({ key: name, description: name })),
      );
    });
  });
});
