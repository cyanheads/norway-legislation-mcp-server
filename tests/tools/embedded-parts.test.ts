/** @fileoverview Parts embedded in document citations for the relationship and text-search filters. @module tests/tools/embedded-parts.test */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from '@cyanheads/mcp-ts-core';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseDocumentCitation } from '@/lookup/parse-document-citation.js';

const directory = await mkdtemp(join(tmpdir(), 'norlaw-embedded-parts-'));
vi.stubEnv('NORLAW_MIRROR_DIR', directory);
const [
  { store },
  { seedMirror },
  { findRegulations },
  { listAmendments },
  { searchText },
  { getDocument },
  { getProvision },
  { documentWriter },
  { parseDocument },
  { lookupCitation },
  { resolveDocument },
] = await Promise.all([
  import('@/mirror/store.js'),
  import('./mirror-fixture.js'),
  import('@/mcp-server/tools/definitions/find-regulations.tool.js'),
  import('@/mcp-server/tools/definitions/list-amendments.tool.js'),
  import('@/mcp-server/tools/definitions/search-text.tool.js'),
  import('@/mcp-server/tools/definitions/get-document.tool.js'),
  import('@/mcp-server/tools/definitions/get-provision.tool.js'),
  import('@/mirror/write-document.js'),
  import('@/domain/parse-document.js'),
  import('@/mcp-server/tools/definitions/lookup-citation.tool.js'),
  import('@/lookup/resolve-document.js'),
]);

const aml = 'lov/2005-06-17-62';
const chapter = `https://lovdata.no/dokument/NL/${aml}/KAPITTEL_15`;
const convention = 'lov/2009-01-09-2';
const subchapter = `https://lovdata.no/dokument/NL/${convention}/KAPITTEL_11-1-2`;
const gdpr = 'lov/2018-06-15-38';
const nested = 'lov/2003-06-01-3';
const moved = 'lov/2024-07-11-8';
const laws = 'gjeldende-lover.tar.bz2';
const central = 'gjeldende-sentrale-forskrifter.tar.bz2';
const gazette = 'lovtidend-avd1-2024.tar.bz2';
const link = (target: string, text: string) => `<a href="/dokument/NL/${target}">${text}</a>`;
const basis = (links: string) => `<dd class="basedOn">${links}</dd>`;
const changes = (target: string, journal: string) =>
  `<dd class="changesToDocuments">${link(target, 'endret lov')}</dd><dd class="journalNumber">${journal}</dd>`;
const change = (path: string) =>
  `<div class="document-change" data-change-part="${path.replaceAll('§', '%C2%A7')}"><p>Endring.</p></div>`;

const anchor = 'kapittel-15-paragraf-14';
/** Act sections: § 14-9 (two ledd) and § 14-10 in chapter 14, § 15-7 in chapter 15. */
const amlBody = `<section data-name="kap14" id="kapittel-15" data-lovdata-url="${chapter}"><h2>Kapittel 14. Ansettelse</h2>
  <article class="legalArticle" data-name="§14-9" id="${anchor}" data-absoluteaddress="address-only"><h3>§ 14-9. Fast og midlertidig ansettelse</h3>
    <p class="legalP">Arbeidstaker skal ansettes fast, og oppsigelse krever saklig grunn.</p>
    <p class="legalP" id="${anchor}-nummer-2">Midlertidig ansettelse kan avtales.<span id="dup"></span><span id="deep-point"></span></p></article>
  <article class="legalArticle" data-name="§14-10"><h3 id="x*y">§ 14-10. Fortrinnsrett</h3>
    <p class="legalP">Fortrinnsrett ved oppsigelse.</p></article>
  </section>
  <section data-name="kap15" data-lovdata-url="NL/${aml}/KAPITTEL_17"><h2>Kapittel 15. Opphør</h2>
  <article class="legalArticle" data-name="§15-7"><h3>§ 15-7. Vern mot usaklig oppsigelse</h3>
    <p class="legalP" id="dup">Arbeidstaker kan ikke sies opp uten saklig grunn.</p></article>
    <div id="no-parent"></div>
  </section>`;

/** Each fixture regulation cites one section of aml or personopplysningsloven, or the whole Act. */
const records: {
  filename: string;
  member: string;
  ref: string;
  base: string;
  title: string;
  headers: string;
  body: string;
}[] = [
  {
    filename: laws,
    member: 'nl/nl-20030601-003.xml',
    ref: nested,
    base: 'NL',
    title: 'Lov om inndeling',
    headers: '',
    body: `<section data-name="delII"><section data-name="kap14"><div>
      <article class="legalArticle" data-name="§5"><article class="changesToParent">Endret ved lov ${link(moved, '11 juli 2024 nr. 8')}.</article></article>
      <article class="legalArticle" data-name="Odd label" id="odd-id">A.
        <article class="legalArticle" data-name="§5"><div><p id="inner">Inside.</p></div></article>
        <article class="legalArticle"><p id="unlabelled">No label.</p></article>
      </article></div></section></section>
      <section data-name="kapXIV"><article class="legalArticle" data-name="§14-1">B.</article></section>
      <section data-name="vedlegg1"><article class="legalArticle" data-name="§88">C.</article></section>
      <section data-name="kap15">Empty.</section>`,
  },
  {
    filename: gazette,
    member: 'lti/2024/nl-20240711-008.xml',
    ref: moved,
    base: 'LTI',
    title: 'Lov om flytting',
    headers: changes(`${nested}/kap14`, '2024-0008'),
    body: `<div data-move-part="${nested}/§5;;${nested}/§88">Flytting.</div>${change(`${nested}/§14-1`)}${change(`${nested}/§1/ledd`)}${change(`${nested}/§77`)}${change(`${nested}/a6`)}${change(`${nested}/§8aa`)}`,
  },
  {
    filename: central,
    member: 'sf/sf-20210306-010.xml',
    ref: 'forskrift/2021-03-06-10',
    base: 'SF',
    title: 'Forskrift om inndeling',
    headers: basis(
      ['§5', 'kap14', '§14-1', '§88', '§77', 'old-key', 'a6', '§8aa']
        .map((label) => link(`${nested}/${label}`, label))
        .join(' '),
    ),
    body: '<p>Forskriftstekst.</p>',
  },
  {
    filename: laws,
    member: 'nl/nl-20050617-062.xml',
    ref: aml,
    base: 'NL',
    title: 'Lov om arbeidsmiljø, arbeidstid og stillingsvern mv. (arbeidsmiljøloven)',
    headers: '<dd class="titleShort">Arbeidsmiljøloven – aml</dd>',
    body: amlBody,
  },
  {
    filename: laws,
    member: 'nl/nl-20090109-002.xml',
    ref: convention,
    base: 'NL',
    title: 'Lov om konvensjonen',
    headers: '',
    body: `<section><section><section id="kapittel-11-kapittel-1-kapittel-2" data-lovdata-url="${subchapter}"><h3>Kapittel II</h3>
      <article class="legalArticle" data-name="a5">Myndigheter.</article>
      </section></section></section>
      <section data-name="kap1" id="kap2" data-absoluteaddress="kap3">Exact.</section>
      <section data-name="kap2" data-lovdata-url="NL/${convention}/kap3">Published.</section>
      <section data-name="kap3" data-lovdata-url="NL/${convention}/kap2">Printed.</section>
      <section data-name="kap4" data-lovdata-url="NL/${convention}/kap1">Other.</section>
      <section id="one" data-lovdata-url="NL/${convention}/duplicate">First.</section>
      <section id="two" data-lovdata-url="NL/${convention}/duplicate">Second.</section>`,
  },
  {
    filename: laws,
    member: 'nl/nl-20180615-038.xml',
    ref: gdpr,
    base: 'NL',
    title: 'Lov om behandling av personopplysninger (personopplysningsloven)',
    headers: '<dd class="titleShort">Personopplysningsloven – popplyl</dd>',
    body: `<section data-name="gdpr"><article class="legalArticle" data-name="gdpr/a6" id="gdpr-a6"><h2>Artikkel 6</h2><p class="legalP" id="${anchor}">Lovlig behandling.</p></article></section>`,
  },
  ...(
    [
      ['forskrift/2021-03-01-5', `${aml}/§14-9`],
      ['forskrift/2021-03-02-6', `${aml}/§15-7`],
      ['forskrift/2021-03-03-7', aml],
      ['forskrift/2021-03-04-8', `${gdpr}/gdpr/a6`],
      ['forskrift/2021-03-05-9', gdpr],
    ] as const
  ).map(([ref, target]) => ({
    filename: central,
    member: `sf/sf-${ref.slice(10, 20).replaceAll('-', '')}.xml`,
    ref,
    base: 'SF',
    title: `Forskrift ${ref}`,
    headers: basis(link(target.replaceAll('§', '%C2%A7'), target)),
    body: '<p>Forskriftstekst.</p>',
  })),
  ...(
    [
      ['lov/2024-04-15-3', aml, change(`${aml}/§14-9/ledd/2`), '2024-0003'],
      ['lov/2024-05-02-4', aml, change(`${aml}/§15-7`), '2024-0004'],
      ['lov/2024-06-01-5', aml, '<p>Endring av loven.</p>', '2024-0005'],
      ['lov/2024-06-14-6', gdpr, change(`${gdpr}/gdpr/a6`), '2024-0006'],
      ['lov/2024-06-21-7', gdpr, '<p>Endring av loven.</p>', '2024-0007'],
    ] as const
  ).map(([ref, target, body, journal]) => ({
    filename: gazette,
    member: `lti/2024/nl-${ref.slice(4, 14).replaceAll('-', '')}-${ref.slice(15).padStart(3, '0')}.xml`,
    ref,
    base: 'LTI',
    title: `Lov om endring i ${target}`,
    headers: changes(target, journal),
    body,
  })),
];

beforeAll(async () => {
  await seedMirror();
  const db = await store.raw();
  const write = documentWriter(db);
  db.transaction(() => {
    for (const { filename, member, ref, base, title, headers, body } of records) {
      const build = db
        .prepare<{ active_generation: number; last_modified: string }>(
          'SELECT active_generation,last_modified FROM packages WHERE filename=?',
        )
        .get(filename);
      if (!build) throw new Error(`Expected an active ${filename} build.`);
      const html = `<html lang="nb"><body><header class="documentHeader"><dl><dd class="refid">${ref}</dd><dd class="dokid">${base}/${ref}</dd><dd class="title">${title}</dd><dd class="dateInForce">2024-05-01</dd>${headers}</dl></header><main class="documentBody">${body}</main></body></html>`;
      write(
        build.active_generation,
        parseDocument(html, { filename, member, lastModified: build.last_modified }),
      );
    }
    db.prepare(`INSERT INTO search_units(id,doc_id,title,heading,body)
      SELECT p.id,p.doc_id,d.title,COALESCE(p.heading,''),p.plain_text FROM parts p
      JOIN active_documents d ON d.id=p.doc_id WHERE d.ref_id=? AND p.searchable=1 AND p.plain_text<>''`).run(
      aml,
    );
  });
});

afterAll(async () => {
  await store.close();
  vi.unstubAllEnvs();
  await rm(directory, { force: true, recursive: true });
});

type Contract = Awaited<ReturnType<typeof runToolContract>>;
type Reply = Record<string, unknown> & { notice?: string };

/** Parse a success through both surfaces: `content[]` JSON equals the data, and the notice is rendered. */
function success(result: Contract): Reply {
  expect(result.isError).not.toBe(true);
  const [block] = result.content;
  if (block?.type !== 'text') throw new Error('Expected formatted JSON.');
  const structured = z.record(z.string(), z.unknown()).parse(result.structuredContent);
  const { notice, ...data } = structured;
  expect(JSON.parse(block.text)).toEqual(data);
  if (notice !== undefined) {
    expect(typeof notice).toBe('string');
    expect(result.content).toContainEqual({
      type: 'text',
      text: expect.stringContaining(String(notice)),
    });
  }
  return structured as Reply;
}

/** Item identities only, so totals and order are compared without the pagination echo. */
function rows(reply: Reply): { total: unknown; ids: string[] } {
  const items = z
    .array(
      z.union([
        z.object({ document: z.object({ refId: z.string() }) }),
        z.object({ amendingRefId: z.string() }),
      ]),
    )
    .parse(reply.items);
  return {
    total: reply.total,
    ids: items.map((item) => ('amendingRefId' in item ? item.amendingRefId : item.document.refId)),
  };
}

const tools = [
  ['norlaw_find_regulations', findRegulations],
  ['norlaw_list_amendments', listAmendments],
] as const;

async function call(
  tool: (typeof tools)[number][1],
  input: { document: string; section?: string },
): Promise<Reply> {
  return success(await runToolContract(tool, input));
}

/** Notice texts, written out as the caller reads them. */
const notices = {
  subdivision:
    'Filtered on the whole section "§14-9", without the subdivision "ledd 2" embedded in document: a section filter matches whole sections only.',
  chapterPath:
    'Filtered on the whole section "§14-9", without the chapter path "kap14" embedded in document: a section filter matches whole sections only.',
  group: (label: string) =>
    `Not filtered by "${label}" embedded in document: a chapter, part or appendix in document is not applied. List its sections with norlaw_get_document using the returned recordId, part "${label}" and outline compact, then pass one as section.`,
  anchor: (anchor: string) =>
    `Not filtered by the element anchor "${anchor}" embedded in document: it does not identify a unique element within a labelled provision in this record. Pass one whole section as section, such as § 14-9.`,
  unparsed: (part: string) =>
    `Not filtered by "${part}" embedded in document: it does not read as one whole section. Pass one whole section as section, such as § 14-9, once per section.`,
  override: (section: string, part: string, label?: string) =>
    `Filtered on section "${section}", not on "${part}" embedded in document.${label ? ` Pass "${label}" as section to filter on it instead.` : ''}`,
};

describe('characterization: behavior that holds before and after embedded parts apply', () => {
  it('accepts final punctuation, variant dashes and historical section numbers', async () => {
    for (const [, tool] of tools) {
      for (const section of ['§ 14-9.', '§ 14-9,', '§ 14–9', '14-9']) {
        expect(await call(tool, { document: aml, section })).toMatchObject({ total: 1 });
      }
      expect(await call(tool, { document: aml, section: '§ 777' })).toMatchObject({
        total: 0,
        items: [],
      });
    }
  });

  it('lets an explicit section decide the rows even when document embeds another', async () => {
    for (const [, tool] of tools) {
      const explicit = rows(await call(tool, { document: 'arbeidsmiljøloven', section: '§ 15-7' }));
      expect(explicit.total).toBe(1);
      expect(
        rows(await call(tool, { document: 'arbeidsmiljøloven § 14-9', section: '§ 15-7' })),
      ).toEqual(explicit);
    }
  });

  it('never rejects an element anchor, chapter or unparsed part embedded in document', async () => {
    for (const [, tool] of tools) {
      const whole = rows(await call(tool, { document: 'arbeidsmiljøloven' }));
      expect(whole.total).toBe(3);
      for (const document of [
        `${aml}/§14-9/ledd/annet`,
        `https://lovdata.no/${aml}/§14-9/ledd/2x`,
        `https://lovdata.no/dokument/NL/${aml}/KAPITTEL_14`,
        'arbeidsmiljøloven kapittel 14',
        'arbeidsmiljøloven § 14-9 og § 14-10',
      ]) {
        expect(rows(await call(tool, { document }))).toEqual(whole);
      }
    }
  });

  it('still rejects an explicit subdivision section beside an embedded section', async () => {
    for (const [, tool] of tools) {
      const result = await runToolContract(tool, {
        document: 'arbeidsmiljøloven § 14-9',
        section: '§ 14-9 annet ledd',
      });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { data: { reason: 'invalid_section_filter' } },
      });
    }
  });

  it('searches every listed document whole', async () => {
    const plain = success(
      await runToolContract(searchText, { documents: ['arbeidsmiljøloven'], query: 'oppsigelse' }),
    );
    expect(plain).toMatchObject({ total: 3 });
    const embedded = success(
      await runToolContract(searchText, {
        documents: ['arbeidsmiljøloven § 14-9'],
        query: 'oppsigelse',
      }),
    );
    expect(embedded.groups).toEqual(plain.groups);
    expect(embedded.total).toBe(plain.total);
  });
});

describe('published group links', () => {
  it('prefers exact IDs and absolute addresses over published URLs, then labels, retaining ties', async () => {
    const citations = ['kap2', 'kap3', 'kap1', 'kap4', 'duplicate'].map(
      (suffix) => `${convention}/${suffix}`,
    );
    expect(success(await runToolContract(lookupCitation, { citations })).results).toMatchObject([
      { provisionCitation: { label: 'kap1' } },
      { provisionCitation: { label: 'kap1' } },
      { provisionCitation: { label: 'kap4' } },
      { provisionCitation: { label: 'kap4' } },
      { availability: 'ambiguous', partCandidates: [{ elementId: 'one' }, { elementId: 'two' }] },
    ]);
  });

  it.each([
    [aml, chapter, '§14-9', 'Ansettelse'],
    [convention, subchapter, 'a5', 'Myndigheter'],
  ])('round-trips labelled and unlabelled groups in %s', async (document, url, section, text) => {
    const forms = [
      url,
      url.slice(8),
      url.slice(url.indexOf('/dokument')),
      url.slice(url.indexOf(document)),
    ];
    expect(
      success(await runToolContract(lookupCitation, { citations: forms })).results,
    ).toMatchObject(forms.map(() => ({ availability: 'found', provisionCitation: { url } })));
    expect(
      success(await runToolContract(getProvision, { document, provisions: forms })).provisions,
    ).toMatchObject(forms.map(() => ({ outcome: 'found', part: { url } })));
    expect(
      success(await runToolContract(getDocument, { document: url, outline: 'groups' })),
    ).toMatchObject({
      view: 'text',
      markdown: expect.stringContaining(text),
    });
    expect(
      success(await runToolContract(getDocument, { document, part: forms[3], outline: 'groups' })),
    ).toMatchObject({
      view: 'outline',
      outline: [{ url }],
    });
    expect(
      success(await runToolContract(getProvision, { document: url, provisions: [section] }))
        .provisions,
    ).toMatchObject([{ outcome: 'found', part: { label: section } }]);
  });

  it('enforces verified group boundaries and rejects links outside the selected record', async () => {
    for (const result of [
      await runToolContract(getDocument, { document: chapter, part: '§15-7' }),
      await runToolContract(getProvision, { document: chapter, provisions: ['§14-9', '§15-7'] }),
    ]) {
      expect(result.structuredContent).toMatchObject({
        error: {
          data: {
            reason: 'conflicting_citation_part',
            recovery: { hint: expect.stringContaining('within') },
          },
        },
      });
      expect(result.content).toContainEqual(
        expect.objectContaining({ text: expect.stringContaining('within') }),
      );
    }
    const provisions = [
      chapter.replace(aml, gdpr),
      chapter.replace('/NL/', '/LTI/'),
      chapter.replace('lovdata.no', 'example.org'),
      `${aml}/KAPITTEL_999`,
      'KAPITTEL_15',
      `${gdpr}/kap14`,
    ];
    expect(
      success(await runToolContract(getProvision, { document: aml, provisions })).provisions,
    ).toMatchObject(provisions.map(() => ({ outcome: 'not_found' })));
  });

  it('keeps exact authored part URLs, fragment precedence and relationship notices', async () => {
    expect(
      success(await runToolContract(getDocument, { document: aml, part: chapter })),
    ).toMatchObject({
      view: 'text',
      markdown: expect.stringContaining('Ansettelse'),
    });
    expect(
      success(
        await runToolContract(lookupCitation, {
          citations: [`${chapter}#§15-7`, `${aml}/kap14`, `${aml}/§14-9`],
        }),
      ).results,
    ).toMatchObject(
      ['§15-7', 'kap14', '§14-9'].map((label) => ({
        availability: 'found',
        provisionCitation: { label },
      })),
    );
    for (const [, tool] of tools) {
      expect((await call(tool, { document: chapter })).notice).toBe(notices.anchor('KAPITTEL_15'));
    }
  });
});

describe('explicit reads beside unresolved embedded parts', () => {
  it('warns only for returned selections outside the enclosure, including the last endpoint', async () => {
    const document = 'Prøvearkivloven § 2 første punktum';
    const variants = success(
      await runToolContract(getProvision, { document, provisions: ['§2', 'future-two'] }),
    );
    expect(variants.provisions).toMatchObject([
      { outcome: 'found', future: [{ elementId: 'future-two' }] },
      { outcome: 'pending' },
    ]);
    expect(variants.notice).toBeUndefined();
    const range = success(await runToolContract(getDocument, { document, part: '§2 til §3' }));
    expect(range.notice).toContain('unverified');
    const missing = success(
      await runToolContract(getProvision, { document: 'aml § 9999', provisions: ['§8888'] }),
    );
    expect(missing.provisions).toMatchObject([{ outcome: 'not_found' }]);
    expect(missing.notice).toBeUndefined();
  });

  it('retains overrides and warns once per call, including ranges, mixed batches and overflow', async () => {
    const document = 'arbeidsmiljøloven § 9999';
    const missing = /§ 9999.*not found.*not applied/i;
    for (const part of [
      '§14-9',
      '§14-9 til §14-10',
      { from: { label: '§14-9' }, to: { label: '§14-10' } },
    ]) {
      const result = success(await runToolContract(getDocument, { document, part }));
      expect(result).toMatchObject({ view: 'text', notice: expect.stringMatching(missing) });
      expect(result.notice?.match(/§ 9999/g)).toHaveLength(1);
    }
    const provisions = ['§999', '§14-9', ...Array<string>(9).fill('§15-7')];
    const batch = success(await runToolContract(getProvision, { document, provisions }));
    expect(batch.notice).toMatch(missing);
    expect(batch.notice?.match(/§ 9999/g)).toHaveLength(1);
    expect(batch.notice).toContain('Submit deferred');
    expect(batch.deferred).toEqual(['§15-7']);
    const overflow = success(
      await runToolContract(getDocument, { document: 'Prøvearkivloven § 9999', part: '§3' }),
    );
    expect(overflow.notice).toMatch(missing);
    expect(overflow.notice).toContain('narrower');
  });

  it('reports missing subdivisions and escapes missing anchors beside outline guidance', async () => {
    const result = success(
      await runToolContract(getDocument, { document: 'aml § 14-9 niende ledd', part: '§14-9' }),
    );
    expect(result).toMatchObject({
      view: 'text',
      notice: expect.stringMatching(/niende ledd.*not found/i),
    });
    const anchorRead = success(
      await runToolContract(getDocument, {
        document: `${aml}#share*Modal`,
        part: '§14-9',
        outline: 'groups',
      }),
    );
    expect(anchorRead.notice).toContain('share\\*Modal');
    expect(anchorRead.notice).toContain('No groups');
  });

  it.each([
    [`${nested} § 5`, 'inner', '§88', 'ambiguous'],
    ['aml § 14-9 første punktum', '§14-9 første ledd', '§15-7', 'unverified'],
  ])(
    'checks all selected paths against possible matches for %s',
    async (document, inside, outside, reason) => {
      const read = async (provisions: string[]) =>
        success(await runToolContract(getProvision, { document, provisions }));
      const within = await read([inside]);
      expect(within.provisions).toMatchObject([{ outcome: 'found' }]);
      expect(within.notice).toBeUndefined();
      const mixed = await read([inside, outside, outside]);
      expect(mixed.notice).toContain(reason);
      expect(mixed.notice?.match(/not applied/g)).toHaveLength(1);
    },
  );
});

describe('the shared mapping from an embedded part to a section filter', () => {
  it('maps each part shape once, at its own seam', async () => {
    const { parseRelationshipSection, sectionFilter } = await import(
      '@/lookup/parse-section-filter.js'
    );
    const db = await store.raw();
    const resolved = resolveDocument(db, aml);
    if (!resolved.found) throw new Error('Expected the fixture Act.');
    const part = (document: string) => {
      const { provision, unparsedPart } = parseDocumentCitation(document);
      return { document: resolved.document, provision, unparsedPart };
    };
    const table: [string, string[] | undefined, string | undefined][] = [
      ['arbeidsmiljøloven', undefined, undefined],
      ['arbeidsmiljøloven § 14-9', ['§14-9', '14-9'], undefined],
      ['arbeidsmiljøloven § 2A-6', ['§2a-6', '2a-6'], undefined],
      ['arbeidsmiljøloven § 14-1 a', ['§14-1a', '14-1a'], undefined],
      [`${aml}/§14-9`, ['§14-9', '14-9'], undefined],
      [`LOV-2005-06-17-62-§14-9`, ['§14-9', '14-9'], undefined],
      [`https://lovdata.no/dokument/NL/${aml}#§14-9`, ['§14-9', '14-9'], undefined],
      [`https://lovdata.no/dokument/NL/${aml}/KAPITTEL_14#§14-9`, ['§14-9', '14-9'], undefined],
      [`eli/lov/2005/06/17/62/§14-9`, ['§14-9', '14-9'], undefined],
      ['forskrift/2011-12-06-1357 § 17-1', ['§17-1', '17-1'], undefined],
      ['personopplysningsloven gdpr/a6', ['gdpr/a6'], undefined],
      [`LOV-2018-06-15-38-gdpr/a6`, ['gdpr/a6'], undefined],
      ['menneskerettsloven emke/p1/a1', ['emke/p1/a1'], undefined],
      ['personopplysningsloven art. 6', ['a6'], undefined],
      ['arbeidsmiljøloven § 14-9 annet ledd', ['§14-9', '14-9'], notices.subdivision],
      ['arbeidsmiljøloven § 14-9 (2)', ['§14-9', '14-9'], notices.subdivision],
      [
        'arbeidsmiljøloven § 14-9 (2) a',
        ['§14-9', '14-9'],
        notices.subdivision.replace('"ledd 2"', '"ledd 2 bokstav a"'),
      ],
      [
        'arbeidsmiljøloven § 14-9 første ledd annet punktum',
        ['§14-9', '14-9'],
        notices.subdivision.replace('"ledd 2"', '"ledd 1 setning 2"'),
      ],
      [
        'arbeidsmiljøloven § 14-9 nr. 1',
        ['§14-9', '14-9'],
        notices.subdivision.replace('"ledd 2"', '"nr 1"'),
      ],
      [
        `${aml}/§14-1b/ledd/2`,
        ['§14-1b', '14-1b'],
        notices.subdivision.replace('"§14-9"', '"§14-1b"'),
      ],
      ['arbeidsmiljøloven kapittel 14 § 14-9', ['§14-9', '14-9'], notices.chapterPath],
      [
        'arbeidsmiljøloven kapittel 14 § 14-9 annet ledd',
        ['§14-9', '14-9'],
        notices.chapterPath.replace('"kap14"', '"kap14" and the subdivision "ledd 2"'),
      ],
      ['arbeidsmiljøloven kapittel 14', undefined, notices.group('kap14')],
      ['arbeidsmiljøloven kap. 14', undefined, notices.group('kap14')],
      [`${aml}/kap15`, undefined, notices.group('kap15')],
      ['arbeidsmiljøloven del II', undefined, notices.group('delII')],
      ['arbeidsmiljøloven del II kapittel 14', undefined, notices.group('delII kap14')],
      ['arbeidsmiljøloven vedlegg 1', undefined, notices.group('vedlegg1')],
      [
        `https://lovdata.no/dokument/NL/${aml}/KAPITTEL_14`,
        undefined,
        notices.anchor('KAPITTEL_14'),
      ],
      [
        `https://lovdata.no/dokument/NL/${aml}#kapittel-14-paragraf-9`,
        undefined,
        notices.anchor('kapittel-14-paragraf-9'),
      ],
      [`${aml}/§14-9/ledd/annet`, undefined, notices.anchor('§14-9/ledd/annet')],
      [`https://lovdata.no/dokument/NL/${aml}#<b>x</b>`, undefined, notices.anchor('\\<b>x\\</b>')],
      ['arbeidsmiljøloven §§ 14-9 til 14-11', undefined, notices.unparsed('§§ 14-9 til 14-11')],
      ['arbeidsmiljøloven § 14-9 og § 14-10', undefined, notices.unparsed('§ 14-9 og § 14-10')],
      ['arbeidsmiljøloven § 14-9 jf. § 14-10', undefined, notices.unparsed('§ 14-9 jf. § 14-10')],
      // One whole section the part parser does not read (sentence-final period).
      ['arbeidsmiljøloven § 14-9.', undefined, notices.unparsed('§ 14-9.')],
      [
        'arbeidsmiljøloven § 14-9 *og* § 14-10',
        undefined,
        notices.unparsed('§ 14-9 \\*og\\* § 14-10'),
      ],
    ];
    for (const [document, sections, notice] of table) {
      expect.soft(sectionFilter(db, part(document), undefined), document).toEqual({
        ...(sections && { sections }),
        ...(notice && { notice }),
      });
    }
    const explicit = ['§15-7', '15-7'];
    const overrides: [string, string | undefined][] = [
      ['arbeidsmiljøloven', undefined],
      ['arbeidsmiljøloven § 15-7', undefined],
      ['arbeidsmiljøloven § 14-9', notices.override('§15-7', '§14-9', '§14-9')],
      [
        'arbeidsmiljøloven kapittel 14 § 14-9 annet ledd',
        notices.override('§15-7', 'kap14 §14-9 ledd 2', '§14-9'),
      ],
      ['arbeidsmiljøloven kapittel 14', notices.override('§15-7', 'kap14')],
      [
        `https://lovdata.no/dokument/NL/${aml}/KAPITTEL_14`,
        notices.override('§15-7', 'KAPITTEL_14'),
      ],
      ['arbeidsmiljøloven § 14-9 og § 14-10', notices.override('§15-7', '§ 14-9 og § 14-10')],
      ['arbeidsmiljøloven § 15-7 annet ledd', notices.subdivision.replace('"§14-9"', '"§15-7"')],
    ];
    for (const [document, notice] of overrides) {
      expect
        .soft(sectionFilter(db, part(document), parseRelationshipSection('15-7')), document)
        .toEqual({
          sections: explicit,
          ...(notice && { notice }),
        });
    }
  });
});

describe.each(tools)('%s applies a part embedded in document', (_name, tool) => {
  it('round-trips a citation URL through its exact in-record ID and closest provision', async () => {
    const result = success(
      await runToolContract(lookupCitation, {
        citations: ['arbeidsmiljøloven § 14-9 annet ledd'],
      }),
    );
    const [
      {
        provisionCitation: { url },
      },
    ] = z
      .tuple([z.object({ provisionCitation: z.object({ url: z.string() }) })])
      .parse(result.results);
    expect(url).toBe(`https://lovdata.no/dokument/NL/${aml}#${anchor}-nummer-2`);
    const expected = await call(tool, { document: aml, section: '14-9' });
    expect(await call(tool, { document: `${aml}#${anchor}` })).toEqual(expected);
    for (const document of [url, `${aml}#deep-point`]) {
      for (const input of [{ document }, { document, section: '14-9' }]) {
        const result = await call(tool, input);
        expect(rows(result)).toEqual(rows(expected));
        expect(result.notice).toContain('subdivision');
        expect(result.notice).toContain(document.split('#')[1]);
      }
    }
    const override = await call(tool, { document: url, section: '15-7' });
    expect(rows(override)).toEqual(rows(await call(tool, { document: aml, section: '15-7' })));
    expect(override.notice).toContain('§15-7');
    expect(override.notice).toContain(`${anchor}-nummer-2`);
    const empty = await call(tool, { document: `${aml}#x*y` });
    expect(empty.total).toBe(0);
    expect(empty.notice).toContain('x\\*y');
    expect(empty.notice).toContain('Try');
  });

  it('leaves duplicate, foreign, group, unenclosed and non-ID addresses unapplied', async () => {
    for (const id of ['dup', 'gdpr-a6', 'kapittel-15', 'no-parent', 'address-only', 'deep-Point']) {
      const reply = await call(tool, { document: `${aml}#${id}` });
      expect(reply.total).toBe(3);
      expect(reply.notice).toBe(notices.anchor(id));
    }
    expect(await call(tool, { document: `${nested}#inner` })).toMatchObject({
      total: 1,
      notice: expect.stringContaining('whole section "§5"'),
    });
    expect(await call(tool, { document: `${nested}#unlabelled` })).toMatchObject({
      notice: notices.anchor('unlabelled'),
    });
  });

  it('applies a group even when its embedded section is a member', async () => {
    for (const document of ['arbeidsmiljøloven § 14-9', `${aml}#${anchor}`]) {
      const reply = await call(tool, { document, section: 'kapittel 14' });
      expect(reply.total).toBe(1);
      expect(reply.notice).toContain('kap14');
      expect(reply.notice).toContain('embedded');
    }
    expect(await call(tool, { document: gdpr, section: 'GDPR' })).toMatchObject({ total: 1 });
    expect(await call(tool, { document: nested, section: 'kap15' })).toMatchObject({ total: 0 });
    expect(await call(tool, { document: nested, section: 'Odd label' })).toMatchObject({
      total: 0,
    });
    expect(await call(tool, { document: nested, section: '§77' })).toMatchObject({ total: 1 });
    expect(await call(tool, { document: nested, section: 'del 2 kapittel 14' })).toMatchObject({
      total: 1,
    });
  });

  it('does not filter on a list returning to an earlier subdivision kind', async () => {
    const part = '§ 14-9 (2) a, (3)';
    const document = `arbeidsmiljøloven ${part}`;
    expect(await call(tool, { document })).toMatchObject({
      total: 3,
      notice: notices.unparsed(part),
    });
    expect(await call(tool, { document, section: '15-7' })).toMatchObject({
      total: 1,
      notice: notices.override('§15-7', part),
    });
  });

  it('applies a whole section or article from every citation spelling without a notice', async () => {
    const explicit = rows(await call(tool, { document: 'arbeidsmiljøloven', section: '§ 14-9' }));
    expect(explicit.total).toBe(1);
    for (const document of [
      'arbeidsmiljøloven § 14-9',
      `${aml}/§14-9`,
      'LOV-2005-06-17-62-§14-9',
      `https://lovdata.no/dokument/NL/${aml}#§14-9`,
    ]) {
      const reply = await call(tool, { document });
      expect(rows(reply), document).toEqual(explicit);
      expect(reply.notice, document).toBeUndefined();
    }
    const article = rows(
      await call(tool, { document: 'personopplysningsloven', section: 'gdpr/a6' }),
    );
    expect(article.total).toBe(1);
    const embeddedArticle = await call(tool, { document: 'personopplysningsloven gdpr/a6' });
    expect(rows(embeddedArticle)).toEqual(article);
    expect(embeddedArticle.notice).toBeUndefined();
    expect(rows(await call(tool, { document: 'personopplysningsloven' })).total).toBe(2);
  });

  it('applies the enclosing section of a subdivision or chapter-qualified section with a notice', async () => {
    const explicit = rows(await call(tool, { document: 'arbeidsmiljøloven', section: '§ 14-9' }));
    for (const [document, notice] of [
      ['arbeidsmiljøloven § 14-9 annet ledd', notices.subdivision],
      [`${aml}/§14-9/ledd/2`, notices.subdivision],
      ['arbeidsmiljøloven kapittel 14 § 14-9', notices.chapterPath],
    ] as const) {
      const reply = await call(tool, { document });
      expect(rows(reply), document).toEqual(explicit);
      expect(reply.notice, document).toBe(notice);
    }
  });

  it('leaves a chapter, anchor or unparsed part unapplied with a notice whose recipe works', async () => {
    const whole = rows(await call(tool, { document: 'arbeidsmiljøloven' }));
    const section = rows(await call(tool, { document: 'arbeidsmiljøloven', section: '§ 14-9' }));
    expect(whole.total).toBe(3);
    const chapter = await call(tool, { document: 'arbeidsmiljøloven kapittel 14' });
    expect(rows(chapter)).toEqual(whole);
    expect(chapter.notice).toBe(notices.group('kap14'));
    // The recipe: list the chapter's sections, then pass one as section.
    const summary = z.object({ recordId: z.string() }).parse(chapter.act ?? chapter.document);
    const outline = success(
      await runToolContract(getDocument, {
        document: summary.recordId,
        part: 'kap14',
        outline: 'compact',
      }),
    );
    const labels = z
      .object({ outline: z.array(z.object({ label: z.string().optional() })) })
      .parse(outline)
      .outline.flatMap((entry) => (entry.label ? [entry.label] : []));
    expect(labels).toEqual(['kap14', '§14-9', '§14-10']);
    const listed = labels.find((label) => label.startsWith('§'));
    if (listed === undefined) throw new Error('Expected a listed section.');
    const followed = await call(tool, {
      document: 'arbeidsmiljøloven kapittel 14',
      section: listed,
    });
    expect(rows(followed)).toEqual(section);
    expect(followed.notice).toBe(notices.override('§14-9', 'kap14'));

    const anchor = await call(tool, {
      document: `https://lovdata.no/dokument/NL/${aml}/KAPITTEL_14`,
    });
    expect(rows(anchor)).toEqual(whole);
    expect(anchor.notice).toBe(notices.anchor('KAPITTEL_14'));
    const unparsed = await call(tool, { document: 'arbeidsmiljøloven § 14-9 og § 14-10' });
    expect(rows(unparsed)).toEqual(whole);
    expect(unparsed.notice).toBe(notices.unparsed('§ 14-9 og § 14-10'));
    // The recipe for both: keep the citation and pass one whole section.
    for (const document of [
      `https://lovdata.no/dokument/NL/${aml}/KAPITTEL_14`,
      'arbeidsmiljøloven § 14-9 og § 14-10',
    ]) {
      expect(rows(await call(tool, { document, section: '§ 14-9' })), document).toEqual(section);
    }
  });

  it('applies the enclosing section of a comma-joined or list-marked subdivision with a notice', async () => {
    const section = rows(await call(tool, { document: 'arbeidsmiljøloven', section: '§ 14-9' }));
    for (const [document, subdivision] of [
      ['arbeidsmiljøloven § 14-9, annet ledd', 'ledd 2'],
      ['arbeidsmiljøloven § 14-9 annet ledd bokstav a)', 'ledd 2 bokstav a'],
    ] as const) {
      const reply = await call(tool, { document });
      expect(rows(reply), document).toEqual(section);
      expect(reply.notice, document).toBe(
        `Filtered on the whole section "§14-9", without the subdivision "${subdivision}" embedded in document: a section filter matches whole sections only.`,
      );
    }
  });

  it('lets an explicit section win, disclosing a different embedded part only', async () => {
    const other = rows(await call(tool, { document: 'arbeidsmiljøloven', section: '§ 15-7' }));
    const differing = await call(tool, {
      document: 'arbeidsmiljøloven § 14-9',
      section: '§ 15-7',
    });
    expect(rows(differing)).toEqual(other);
    expect(differing.notice).toBe(notices.override('§15-7', '§14-9', '§14-9'));
    // The recipe: pass the embedded section as section.
    const followed = await call(tool, { document: 'arbeidsmiljøloven § 14-9', section: '§14-9' });
    expect(rows(followed)).toEqual(
      rows(await call(tool, { document: 'arbeidsmiljøloven', section: '§ 14-9' })),
    );
    expect(followed.notice).toBeUndefined();
    const same = await call(tool, { document: 'arbeidsmiljøloven § 15-7', section: '15-7' });
    expect(rows(same)).toEqual(other);
    expect(same.notice).toBeUndefined();
  });
});

describe('relationship evidence', () => {
  it.each(['§ 1 annet ledd', '§1/ledd/2', '§ 1 (2) a, (3)', 'kap1,kap2'])(
    'rejects an explicit subdivision or list before resolving the amended document (%s)',
    async (section) => {
      const result = await runToolContract(listAmendments, { document: 'ukjentlov', section });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { data: { reason: 'invalid_section_filter' } },
      });
      expect(result.content).toContainEqual({
        type: 'text',
        text: expect.stringContaining('§ 4'),
      });
    },
  );

  it.each([
    ['kapittel 14,', 'kap14'],
    ['kapittel 14;', 'kap14'],
    ['del II, kapittel 14', 'kap14'],
    ['del II kapittel 14,', 'kap14'],
    ['14 - 1', '14-1'],
    ['art 6', 'a6'],
    ['Article 6', 'a6'],
    ['§ 8 aa', '§8aa'],
    ['8aa', '§8aa'],
  ])('keeps the historical spelling %s', async (section, key) => {
    for (const [, tool] of tools) {
      const expected = await call(tool, { document: nested, section: key });
      expect(expected.total).toBe(1);
      expect(await call(tool, { document: nested, section })).toEqual(expected);
    }
  });

  it('accepts published suffix forms with no current evidence and rejects dangling list markers', async () => {
    for (const [, tool] of tools) {
      for (const section of ['§1aa', '§ 1 aa', '8iii', '§ 20-7 ca', 'artikkel 1 ab']) {
        expect(await call(tool, { document: nested, section })).toMatchObject({
          total: 0,
          items: [],
        });
      }
      for (const section of ['§ 1 og', '§ 1 til', '§ 1 nr', '§ 1 abc']) {
        const result = await runToolContract(tool, { document: nested, section });
        expect(result.structuredContent).toMatchObject({
          error: { data: { reason: 'invalid_section_filter' } },
        });
      }
    }
  });

  it('offers a usable authored label for an overridden element ID', async () => {
    for (const [, tool] of tools) {
      const document = `${nested}#odd-id`;
      const result = await call(tool, { document, section: '5' });
      expect(result.notice).toContain('Pass "Odd label" as section');
      const recovered = await call(tool, { document, section: 'Odd label' });
      expect(recovered).toMatchObject({ total: 0 });
      expect(recovered).toEqual(await call(tool, { document: nested, section: 'Odd label' }));
    }
  });

  it('resolves canonical historical keys and keeps unresolved authorities ahead of filters', async () => {
    for (const [, tool] of tools) {
      for (const section of ['a6', '§8aa', '14-1']) {
        expect(await call(tool, { document: nested, section })).toMatchObject({ total: 1 });
      }
    }
    expect(
      await call(findRegulations, { document: 'ukjentlov', section: '§ 1 annet ledd' }),
    ).toMatchObject({ total: 0, candidates: [], notice: expect.stringContaining('verify') });
  });

  it('matches only the selected subtree and the group key, before grouping and paging', async () => {
    for (const [section, keys] of [
      ['kapittel 14', ['§5', 'kap14']],
      ['del 2', ['§5']],
      ['kapittel XIV', ['§14-1']],
      ['vedlegg I', ['§88']],
    ] as const) {
      const input = { document: nested, section };
      const found = await call(findRegulations, input);
      expect(found).toMatchObject({
        total: 1,
        items: [{ paths: [...keys].sort().map((section) => ({ section })) }],
      });
      const amendments = await call(listAmendments, input);
      const evidence = [
        ...(keys[0] === '§5' ? [{ source: 'note', section: '§5' }] : []),
        ...(section === 'kapittel 14' ? [{ source: 'announcement_header', section: 'kap14' }] : []),
        section === 'kapittel XIV'
          ? { source: 'structured_target', section: '§14-1' }
          : { action: 'move', move: { from: { section: '§5' }, to: { section: '§88' } } },
      ];
      expect(amendments).toMatchObject({ total: 1, items: [{ amendingRefId: moved, evidence }] });
      for (const [, tool] of tools) {
        expect(
          success(await runToolContract(tool, { ...input, limit: 501, offset: 2 })),
        ).toMatchObject({
          total: 1,
          items: [],
          limit: 500,
          requestedLimit: 501,
        });
      }
    }
    expect(await call(listAmendments, { document: nested, section: '§1/ledd' })).toMatchObject({
      total: 1,
      items: [{ evidence: [{ section: '§1/ledd' }] }],
    });
    expect(await call(findRegulations, { document: nested, section: 'old-key' })).toMatchObject({
      total: 1,
      items: [{ paths: [{ section: 'old-key' }] }],
    });
  });
});

describe('notice composition', () => {
  it('joins the embedded-part notice with the zero-result guidance of norlaw_find_regulations', async () => {
    const reply = await call(findRegulations, { document: 'arbeidsmiljøloven § 14-10 annet ledd' });
    expect(reply).toMatchObject({ total: 0, items: [] });
    expect(reply.notice).toBe(
      `${notices.subdivision.replace('"§14-9"', '"§14-10"')} Try the Act without a section, a wider status, or includeLocal for local announcements.`,
    );
  });

  it('keeps the resolution notice alone when the cited document is unknown', async () => {
    for (const [, tool] of tools) {
      const reply = await call(tool, { document: 'ukjentloven § 14-9 annet ledd' });
      expect(reply).toMatchObject({ total: 0, items: [] });
      expect(reply.notice).toBe(
        'Use norlaw_search_documents with the instrument title or verify the Lovdata citation.',
      );
    }
  });
});

describe('norlaw_search_text documents with an embedded part', () => {
  const searched = (entries: string) =>
    `Searched each document whole: documents does not filter by part, so ${entries} not applied. Read a part with norlaw_get_provision.`;

  it('searches the whole document and names the entries whose part was not applied', async () => {
    const plain = success(
      await runToolContract(searchText, { documents: ['arbeidsmiljøloven'], query: 'oppsigelse' }),
    );
    expect(plain.notice).toBeUndefined();
    const embedded = success(
      await runToolContract(searchText, {
        documents: ['arbeidsmiljøloven § 14-9'],
        query: 'oppsigelse',
      }),
    );
    expect(embedded.groups).toEqual(plain.groups);
    expect(embedded.notice).toBe(searched('the part in "arbeidsmiljøloven § 14-9" was'));
    // The recipe: read the part itself.
    expect(
      success(
        await runToolContract(getProvision, {
          document: 'arbeidsmiljøloven',
          provisions: ['§ 14-9'],
        }),
      ),
    ).toMatchObject({ provisions: [{ outcome: 'found', part: { label: '§14-9' } }] });
    const several = success(
      await runToolContract(searchText, {
        documents: [`${aml}/KAPITTEL_14`, 'arbeidsmiljøloven § 14-9 [x]', 'personopplysningsloven'],
        query: 'oppsigelse',
      }),
    );
    expect(several.total).toBe(plain.total);
    expect(several.notice).toBe(
      searched(`the parts in "${aml}/KAPITTEL_14" and "arbeidsmiljøloven § 14-9 \\[x\\]" were`),
    );
  });

  it('joins the part notice with the zero-hit guidance', async () => {
    const reply = success(
      await runToolContract(searchText, {
        documents: ['arbeidsmiljøloven kapittel 14'],
        query: 'zzznoresult',
      }),
    );
    expect(reply).toMatchObject({ total: 0, groups: [] });
    expect(reply.notice).toBe(
      `${searched('the part in "arbeidsmiljøloven kapittel 14" was')} Try Bokmål or Nynorsk spelling, a word prefix with *, or a wider status filter.`,
    );
  });
});
