/** @fileoverview Lookup batch continuation and partial mirror coverage. @module tests/tools/batch-lookup.test */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const directory = await mkdtemp(join(tmpdir(), 'norlaw-lookup-batch-'));
vi.stubEnv('NORLAW_MIRROR_DIR', directory);
const [{ store }, { act, amendment, seedMirror }, { lookupCitation }, { getProvision }] =
  await Promise.all([
    import('@/mirror/store.js'),
    import('./mirror-fixture.js'),
    import('@/mcp-server/tools/definitions/lookup-citation.tool.js'),
    import('@/mcp-server/tools/definitions/get-provision.tool.js'),
  ]);

beforeAll(seedMirror);
afterAll(async () => {
  await store.close();
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

type Contract = Awaited<ReturnType<typeof runToolContract>>;

function success(result: Contract) {
  expect(result.isError).not.toBe(true);
  const [block] = result.content;
  if (block?.type !== 'text') throw new Error('Expected formatted JSON.');
  const structured = z.record(z.string(), z.unknown()).parse(result.structuredContent);
  const { notice, ...data } = structured;
  if (typeof notice === 'string') {
    expect(result.content).toContainEqual({ type: 'text', text: expect.stringContaining(notice) });
  }
  expect(JSON.parse(block.text)).toEqual(data);
  return structured;
}

function failure(result: Contract, reason: string, hint: string) {
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({ error: { data: { reason } } });
  expect(result.content).toContainEqual({ type: 'text', text: expect.stringContaining(hint) });
}

const journal = '2024-0002';
const gazette = `LTI/${amendment}`;
const unknownLaw = 'NL/lov/1900-01-01-1';
const invalidCitation = 'https://example.org/lov/2020-01-15-1';
const missingArchive = 'lovtidend-avd1-2026.tar.bz2';
const pendingRecord = `norlaw:${Buffer.from(JSON.stringify([missingArchive, 'pending.xml'])).toString('base64url')}`;

it('keeps ordinary not-found, unparsed, and explicit-edition outcomes distinct at the citation cap', async () => {
  const citations = [...Array<string>(22).fill(act), unknownLaw, invalidCitation, gazette];
  const output = success(
    await runToolContract(lookupCitation, { citations, edition: 'consolidated' }),
  );
  expect(output).toMatchObject({
    results: [
      ...Array(22).fill({ citation: act, outcome: 'found' }),
      { citation: unknownLaw, outcome: 'not_found', match: 'unmatched' },
      { citation: invalidCitation, outcome: 'not_found', match: 'unparsed' },
      { citation: gazette, outcome: 'edition_unavailable', requiredEdition: 'promulgated' },
    ],
  });
  expect(output).not.toHaveProperty('deferred');
});

it.each(['§ 1 første ledd, annet ledd', '§ 1 (2) a, (3)'])(
  'distinguishes an embedded list from a standalone selector (%s)',
  async (list) => {
    const document = `${act} ${list}`;
    expect(success(await runToolContract(lookupCitation, { citations: [document] }))).toMatchObject(
      {
        results: [{ outcome: 'found', document: { refId: act }, availability: 'unparsed' }],
      },
    );
    expect(
      success(await runToolContract(getProvision, { document, provisions: ['§ 1'] })),
    ).toMatchObject({
      found: true,
      partReason: 'unparsed',
    });
    expect(
      success(await runToolContract(getProvision, { document: act, provisions: [list] })),
    ).toMatchObject({
      provisions: [{ requested: list, outcome: 'not_found' }],
    });
  },
);

it('defers untouched citations and covers only the processed families on each continuation', async () => {
  const prefix = [...Array<string>(24).fill(`NL/${act}`), unknownLaw];
  const citations = [...prefix, ...prefix, journal];
  const first = success(await runToolContract(lookupCitation, { citations }));
  expect(first).toMatchObject({
    coverage: { builds: [{ filename: 'gjeldende-lover.tar.bz2' }], incomplete: [] },
    results: [
      ...Array(24).fill({ citation: `NL/${act}`, outcome: 'found' }),
      { citation: unknownLaw, outcome: 'not_found' },
    ],
    deferred: [...prefix, journal],
    notice: expect.stringContaining('26 remaining'),
  });
  const second = success(
    await runToolContract(lookupCitation, {
      citations: lookupCitation.input.shape.citations.parse(first.deferred),
    }),
  );
  expect(second).toMatchObject({
    deferred: [journal],
    notice: expect.stringContaining('1 remaining'),
  });
  const last = success(
    await runToolContract(lookupCitation, {
      citations: lookupCitation.input.shape.citations.parse(second.deferred),
    }),
  );
  expect(last).toMatchObject({ results: [{ citation: journal, outcome: 'found' }] });
  expect(last).not.toHaveProperty('deferred');
  failure(
    await runToolContract(lookupCitation, { citations: [] }),
    'invalid_arguments',
    'citations',
  );
  failure(
    await runToolContract(lookupCitation, { citations: [...prefix, ' '] }),
    'invalid_arguments',
    'citations',
  );
});

it('preserves deferred source locators and validates their document context only when processed', async () => {
  const lookup = lookupCitation.output.parse(
    success(
      await runToolContract(lookupCitation, {
        citations: [`${act} § 1`],
      }),
    ),
  );
  const hit = lookup.results[0];
  const locator = hit?.provisionCitation?.locator;
  const recordId = hit?.document?.recordId;
  if (!locator || !recordId) throw new Error('Expected the fixture provision locator.');
  const prefix = [...Array<string>(9).fill('§ 1'), '§ 99'];
  const atCap = success(await runToolContract(getProvision, { document: act, provisions: prefix }));
  expect(atCap).not.toHaveProperty('deferred');
  const provisions = [...prefix, locator, '§ 2'];
  const first = success(await runToolContract(getProvision, { document: act, provisions }));
  expect(first).toMatchObject({
    provisions: [
      ...Array(9).fill({ requested: '§ 1', outcome: 'found' }),
      { requested: '§ 99', outcome: 'not_found' },
    ],
    deferred: [locator, '§ 2'],
    notice: expect.stringContaining('2 remaining'),
  });
  const invalidContext = await runToolContract(getProvision, {
    document: act,
    provisions: getProvision.input.shape.provisions.parse(first.deferred),
  });
  expect(invalidContext.isError).toBe(true);
  expect(invalidContext.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.ValidationError, message: expect.stringContaining('recordId') },
  });
  expect(invalidContext.content).toContainEqual({
    type: 'text',
    text: expect.stringContaining('recordId'),
  });
  const last = success(
    await runToolContract(getProvision, {
      document: recordId,
      provisions: getProvision.input.shape.provisions.parse(first.deferred),
    }),
  );
  expect(last).toMatchObject({
    provisions: [
      { requested: locator, outcome: 'found' },
      { requested: '§ 2', outcome: 'found' },
    ],
  });
  expect(last).not.toHaveProperty('deferred');
  const missing = await runToolContract(getProvision, { document: unknownLaw, provisions });
  expect(missing.isError).not.toBe(true);
  expect(missing.structuredContent).toMatchObject({ found: false, reason: 'not_found' });
  expect(missing.structuredContent).not.toHaveProperty('provisions');
  expect(missing.structuredContent).not.toHaveProperty('deferred');
  failure(
    await runToolContract(getProvision, { document: act, provisions: [] }),
    'invalid_arguments',
    'provisions',
  );
  failure(
    await runToolContract(getProvision, {
      document: act,
      provisions: [...prefix, { label: '' }],
    }),
    'invalid_arguments',
    'provisions',
  );
});

it('reports a pending exact archive even with a readable stale sibling', async () => {
  const db = await store.raw();
  db.prepare("INSERT INTO packages(filename,family,status) VALUES (?,'gazette1','building')").run(
    missingArchive,
  );
  db.exec(
    "UPDATE packages SET status = 'stale' WHERE family = 'gazette1' AND active_generation IS NOT NULL",
  );
  try {
    const output = success(
      await runToolContract(lookupCitation, { citations: [gazette, pendingRecord, '2024-9999'] }),
    );
    expect(output).toMatchObject({
      coverage: { incomplete: [missingArchive], stale: ['lovtidend-avd1-2024.tar.bz2'] },
      results: [
        { outcome: 'found' },
        {
          outcome: 'not_found',
          match: 'unmatched',
          reason: 'mirror_not_ready',
          notice: expect.stringContaining(missingArchive),
        },
        {
          outcome: 'not_found',
          match: 'unmatched',
          notice: expect.stringContaining('norlaw_search_documents'),
        },
      ],
    });
    failure(
      await runToolContract(lookupCitation, { citations: [pendingRecord] }),
      'mirror_not_ready',
      'freshness',
    );
  } finally {
    db.prepare('DELETE FROM packages WHERE filename = ?').run(missingArchive);
    db.exec("UPDATE packages SET status = 'ready' WHERE family = 'gazette1'");
  }
});

it('names an unadvertised exact archive without asking the caller to wait for it', async () => {
  const member = 'lti/2026/nl-20260206-004.xml';
  const exact = `norlaw:${Buffer.from(JSON.stringify([missingArchive, member])).toString('base64url')}`;
  const malformed = `norlaw:${Buffer.from(JSON.stringify([missingArchive])).toString('base64url')}`;
  const invalidRange = `norlaw:${Buffer.from(JSON.stringify(['lovtidend-avd1-2026-2025.tar.bz2', member])).toString('base64url')}`;
  const output = success(
    await runToolContract(lookupCitation, { citations: [gazette, exact, malformed, invalidRange] }),
  );
  expect(output).toMatchObject({
    coverage: { incomplete: [missingArchive] },
    results: [
      { outcome: 'found' },
      {
        outcome: 'not_found',
        match: 'unmatched',
        notice: expect.stringContaining(missingArchive),
      },
      {
        outcome: 'not_found',
        match: 'unmatched',
        notice: expect.stringContaining('norlaw_search_documents'),
      },
      {
        outcome: 'not_found',
        match: 'unmatched',
        notice: expect.stringContaining('norlaw_search_documents'),
      },
    ],
  });
  const results = lookupCitation.output.parse(output).results;
  expect(results[1]).not.toHaveProperty('reason');
  expect(results[1]?.notice).toContain('logical citation');
});

it('distinguishes unavailable and ordinary misses in a partly readable batch', async () => {
  const db = await store.raw();
  db.exec("UPDATE packages SET active_generation = NULL WHERE family IN ('gazette1','gazette2')");
  try {
    const result = success(
      await runToolContract(lookupCitation, {
        citations: [act, journal, gazette, unknownLaw, invalidCitation],
      }),
    );
    expect(result).toMatchObject({
      coverage: { incomplete: ['lovtidend-avd1-2024.tar.bz2', 'lovtidend-avd2-2024.tar.bz2'] },
      results: [
        { citation: act, outcome: 'found' },
        {
          citation: journal,
          outcome: 'not_found',
          reason: 'mirror_not_ready',
          notice: expect.stringContaining('lovtidend-avd2-2024.tar.bz2'),
        },
        {
          citation: gazette,
          outcome: 'not_found',
          reason: 'mirror_not_ready',
          notice: expect.stringContaining('lovtidend-avd1-2024.tar.bz2'),
        },
        {
          citation: unknownLaw,
          outcome: 'not_found',
          notice: expect.stringContaining('norlaw_search_documents'),
        },
        {
          citation: invalidCitation,
          outcome: 'not_found',
          match: 'unparsed',
          notice: expect.stringContaining('norlaw_search_documents'),
        },
      ],
    });
    failure(
      await runToolContract(lookupCitation, { citations: [journal, gazette] }),
      'mirror_not_ready',
      'freshness',
    );
  } finally {
    db.exec(
      "UPDATE packages SET active_generation = (SELECT max(id) FROM generations g WHERE g.filename = packages.filename) WHERE family IN ('gazette1','gazette2')",
    );
  }
});
