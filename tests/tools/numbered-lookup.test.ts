/** @fileoverview Exact subdivision lookup across numbered legal paragraphs. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const directory = await mkdtemp(join(tmpdir(), 'norlaw-numbered-'));
vi.stubEnv('NORLAW_MIRROR_DIR', directory);
const { store } = await import('@/mirror/store.js');
const { seedMirror } = await import('./mirror-fixture.js');
const { parseDocument } = await import('@/domain/parse-document.js');
const { documentWriter } = await import('@/mirror/write-document.js');
const { getProvision } = await import('@/mcp-server/tools/definitions/get-provision.tool.js');
const { getDocument } = await import('@/mcp-server/tools/definitions/get-document.tool.js');
const { lookupCitation } = await import('@/mcp-server/tools/definitions/lookup-citation.tool.js');

const refId = 'lov/2020-03-24-3';

beforeAll(async () => {
  await seedMirror();
  const db = await store.raw();
  const family = db
    .prepare<{ filename: string; active_generation: number; last_modified: string }>(
      "SELECT filename, active_generation, last_modified FROM packages WHERE family='laws'",
    )
    .get();
  if (!family) throw new Error('The fixture must have a laws generation.');
  const markup = `<html lang="nb"><body><header class="documentHeader"><dl><dd class="refid">${refId}</dd><dd class="dokid">NL/${refId}</dd><dd class="title">Lov om nummerering</dd></dl></header><main class="documentBody"><section data-name="Kapittel 1">
  <article class="legalArticle" data-name="§ 1"><h2>§ 1</h2>
    <article class="numberedLegalP" data-numerator="2" id="print-two">(2) Published paragraph.<ul><li data-name="b" id="letter-b">Published letter.</li></ul></article>
    <article class="numberedLegalP" data-numerator="4">4. A numbered item.</article>
  </article>
  <article class="futureLegalArticle" data-name="§ 1" id="future-one"><h2>§ 1</h2>
    <p class="legalP">Future first paragraph.</p><p class="legalP">Future ordinary second paragraph.</p>
  </article>
  <article class="legalArticle" data-name="§ 2"><h2>§ 2</h2>
    <p class="legalP">Mixed ordinary paragraph.</p><article class="numberedLegalP" data-numerator="2">(2) Mixed numbered item.</article>
  </article>
  <article class="legalArticle" data-name="§ 3"><h2>§ 3</h2>
    <div class="legalP">Ordinary paragraph with a nested list.<ol><li data-name="2">Nested numbered item.</li></ol></div>
  </article>
  <article class="legalArticle" data-name="§ 4" id="paragraf-4"><h2>§ 4</h2>
    <p class="legalP" id="p4-l1">Første ledd. Andre setning.</p>
    <p class="legalP" id="p4-l2">Andre ledd. Første punktum.</p>
    <p class="legalP" id="p4-l3">Tredje ledd.</p>
    <p class="legalP" id="p4-l4">Fjerde ledd.</p>
    <p class="legalP" id="p4-l5">Femte ledd.</p>
    <p class="legalP" id="p4-l6">Sjette ledd.</p>
    <p class="legalP" id="p4-l7">Sjuande ledd.</p>
    <p class="legalP" id="p4-l8">Åttande ledd.</p>
    <p class="legalP" id="p4-l9">Niande ledd.</p>
    <p class="legalP" id="p4-l10">Tiande ledd.</p>
  </article></section></main></body></html>`;
  documentWriter(db)(
    family.active_generation,
    parseDocument(markup, {
      filename: family.filename,
      member: 'nl/nl-20200324-003.xml',
      lastModified: family.last_modified,
    }),
  );
});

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

it('preserves explicit nr, nested ordinary ledd and exact anchors', async () => {
  const result = await runToolContract(getProvision, {
    document: refId,
    provisions: [
      '§ 1 nr. 2 bokstav b',
      '§ 1 nr. 4',
      '§ 2 første ledd',
      '§ 3 første ledd nr. 2',
      'print-two',
    ],
  });
  expect(payload(result)).toMatchObject({
    provisions: [
      { outcome: 'found', part: { elementId: 'letter-b' } },
      { outcome: 'found', part: { markdown: expect.stringContaining('A numbered item.') } },
      { outcome: 'found', part: { markdown: 'Mixed ordinary paragraph.' } },
      { outcome: 'found', part: { markdown: expect.stringContaining('Nested numbered item.') } },
      { outcome: 'found', part: { elementId: 'print-two' } },
    ],
  });
});

it('resolves printed and prose numbered paragraphs without widening unrelated cases', async () => {
  const result = await runToolContract(getProvision, {
    document: refId,
    provisions: [
      '§ 1 annet ledd bokstav b',
      '§ 1 (2) b',
      '§ 1 andre ledd',
      '§ 1 fjerde ledd',
      '§ 2 (2)',
      '§ 3 annet ledd',
      '§ 1 (2) tredje setning',
    ],
  });
  expect(payload(result)).toMatchObject({
    provisions: [
      { outcome: 'found', part: { elementId: 'letter-b' } },
      { outcome: 'found', part: { elementId: 'letter-b' } },
      {
        outcome: 'found',
        part: { elementId: 'print-two' },
        future: [{ markdown: 'Future ordinary second paragraph.' }],
      },
      { outcome: 'not_found' },
      { outcome: 'not_found' },
      { outcome: 'not_found' },
      { outcome: 'unverified_address', candidates: [{ elementId: 'print-two' }] },
    ],
  });
});

it('resolves the document when a citation part cannot be parsed', async () => {
  const citation = `${refId} § 1 annet uavklart`;
  expect(
    payload(
      await runToolContract(lookupCitation, {
        citations: [`${refId} § 1 (2) b`, citation, 'lov/glemt'],
      }),
    ),
  ).toMatchObject({
    results: [
      { outcome: 'found', availability: 'found', provisionCitation: { elementId: 'letter-b' } },
      { outcome: 'found', availability: 'unparsed', document: { refId } },
      { outcome: 'not_found', match: 'unparsed' },
    ],
  });
  const doc = payload(await runToolContract(getDocument, { document: citation }));
  expect(doc).toMatchObject({ found: true, partReason: 'unparsed', document: { refId } });
  expect(doc).not.toHaveProperty('selection');
  const part = payload(
    await runToolContract(getProvision, { document: citation, provisions: ['§ 1'] }),
  );
  expect(part).toMatchObject({ found: true, partReason: 'unparsed', document: { refId } });
  expect(part).not.toHaveProperty('provisions');
});

it('parses slash-delimited Lovdata subdivisions and punktum/pkt. sentences', async () => {
  const hostless = await runToolContract(lookupCitation, {
    citations: [
      `${refId}/§4/ledd/2`,
      `https://lovdata.no/${refId}/§4/ledd/2`,
      `${refId}/§1/nr/2/bokstav/b`,
      `${refId}/§1/nummer/4`,
      `${refId}/§4/ledd/1/setning/1`,
      `https://lovdata.no/${refId}/§4/ledd/1/setning/1`,
      `${refId} § 4 annet ledd første punktum`,
      `${refId} § 4 annet ledd 1. punktum`,
      `${refId} § 4 annet ledd 1 punktum`,
      `${refId} § 4 annet ledd 1. pkt.`,
      `${refId} § 4 annet ledd 1. pkt`,
      `${refId} § 4 første punktum`,
      `${refId} § 4 fyrste punktum`,
      `${refId} § 4 anna ledd første pkt.`,
      `${refId} § 4 sjuande ledd`,
      `${refId} § 4 åttande ledd`,
      `${refId} § 4 niande ledd`,
      `${refId} § 4 tiande ledd`,
      `${refId} § 4 pkt. 2`,
    ],
  });
  expect(payload(hostless)).toMatchObject({
    results: [
      {
        outcome: 'found',
        availability: 'found',
        provision: { label: '§4', tail: [{ kind: 'ledd', value: 2 }] },
        provisionCitation: { elementId: 'p4-l2' },
      },
      {
        outcome: 'found',
        availability: 'found',
        provision: { label: '§4', tail: [{ kind: 'ledd', value: 2 }] },
        provisionCitation: { elementId: 'p4-l2' },
      },
      {
        outcome: 'found',
        availability: 'found',
        provision: {
          label: '§1',
          tail: [
            { kind: 'nr', value: 2 },
            { kind: 'bokstav', value: 'b' },
          ],
        },
        provisionCitation: { elementId: 'letter-b' },
      },
      {
        outcome: 'found',
        availability: 'found',
        provision: { label: '§1', tail: [{ kind: 'nr', value: 4 }] },
      },
      {
        outcome: 'found',
        availability: 'not_found',
        provision: {
          label: '§4',
          tail: [
            { kind: 'ledd', value: 1 },
            { kind: 'setning', value: 1 },
          ],
        },
        partCandidates: [{ elementId: 'p4-l1' }],
      },
      {
        outcome: 'found',
        availability: 'not_found',
        provision: {
          label: '§4',
          tail: [
            { kind: 'ledd', value: 1 },
            { kind: 'setning', value: 1 },
          ],
        },
        partCandidates: [{ elementId: 'p4-l1' }],
      },
      ...Array(5).fill({
        outcome: 'found',
        availability: 'not_found',
        provision: {
          label: '§4',
          tail: [
            { kind: 'ledd', value: 2 },
            { kind: 'setning', value: 1 },
          ],
        },
        partCandidates: [{ elementId: 'p4-l2' }],
      }),
      {
        outcome: 'found',
        availability: 'not_found',
        provision: { label: '§4', tail: [{ kind: 'setning', value: 1 }] },
        partCandidates: [{ elementId: 'paragraf-4' }],
      },
      {
        outcome: 'found',
        availability: 'not_found',
        provision: { label: '§4', tail: [{ kind: 'setning', value: 1 }] },
        partCandidates: [{ elementId: 'paragraf-4' }],
      },
      {
        outcome: 'found',
        availability: 'not_found',
        provision: {
          label: '§4',
          tail: [
            { kind: 'ledd', value: 2 },
            { kind: 'setning', value: 1 },
          ],
        },
        partCandidates: [{ elementId: 'p4-l2' }],
      },
      { outcome: 'found', availability: 'found', provisionCitation: { elementId: 'p4-l7' } },
      { outcome: 'found', availability: 'found', provisionCitation: { elementId: 'p4-l8' } },
      { outcome: 'found', availability: 'found', provisionCitation: { elementId: 'p4-l9' } },
      { outcome: 'found', availability: 'found', provisionCitation: { elementId: 'p4-l10' } },
      { outcome: 'found', availability: 'unparsed', document: { refId } },
    ],
  });

  const prov = payload(
    await runToolContract(getProvision, {
      document: refId,
      provisions: [
        '§ 4 annet ledd første punktum',
        '§ 4 annet ledd 1. pkt.',
        '§ 1 nr. 2 bokstav b første punktum',
        '§ 4/ledd/2',
        '§ 4/ledd/1/setning/1',
      ],
    }),
  );
  expect(prov).toMatchObject({
    provisions: [
      { outcome: 'unverified_address', candidates: [{ elementId: 'p4-l2' }] },
      { outcome: 'unverified_address', candidates: [{ elementId: 'p4-l2' }] },
      { outcome: 'unverified_address', candidates: [{ elementId: 'letter-b' }] },
      { outcome: 'found', part: { elementId: 'p4-l2' } },
      { outcome: 'unverified_address', candidates: [{ elementId: 'p4-l1' }] },
    ],
  });

  const docView = payload(
    await runToolContract(getDocument, {
      document: `${refId} § 4 annet ledd 1. punktum`,
    }),
  );
  expect(docView).toMatchObject({
    found: true,
    partReason: 'unverified_address',
    partCandidates: [{ elementId: 'p4-l2' }],
  });

  const uppercaseShort = payload(
    await runToolContract(getProvision, {
      document: refId,
      provisions: ['§ 4_L2', '§ 4_S1', '§ 1_N2_Bb'],
    }),
  );
  expect(uppercaseShort).toMatchObject({
    provisions: [
      { outcome: 'found', part: { elementId: 'p4-l2' } },
      { outcome: 'unverified_address', candidates: [{ elementId: 'paragraf-4' }] },
      { outcome: 'found', part: { elementId: 'letter-b' } },
    ],
  });
});
