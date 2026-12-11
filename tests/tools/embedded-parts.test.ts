/** @fileoverview Parts embedded in document citations for the relationship and text-search filters. @module tests/tools/embedded-parts.test */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from '@cyanheads/mcp-ts-core';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseDocumentCitation } from '@/lookup/parse-document-citation.js';
import type { SectionKeys } from '@/lookup/parse-section-filter.js';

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
]);

const aml = 'lov/2005-06-17-62';
const gdpr = 'lov/2018-06-15-38';
const laws = 'gjeldende-lover.tar.bz2';
const central = 'gjeldende-sentrale-forskrifter.tar.bz2';
const gazette = 'lovtidend-avd1-2024.tar.bz2';
const link = (target: string, text: string) => `<a href="/dokument/NL/${target}">${text}</a>`;
const basis = (links: string) => `<dd class="basedOn">${links}</dd>`;
const changes = (target: string, journal: string) =>
  `<dd class="changesToDocuments">${link(target, 'endret lov')}</dd><dd class="journalNumber">${journal}</dd>`;
const change = (path: string) =>
  `<div class="document-change" data-change-part="${path.replaceAll('§', '%C2%A7')}"><p>Endring.</p></div>`;

/** Act sections: § 14-9 (two ledd) and § 14-10 in chapter 14, § 15-7 in chapter 15. */
const amlBody = `<section data-name="kap14"><h2>Kapittel 14. Ansettelse</h2>
  <article class="legalArticle" data-name="§14-9"><h3>§ 14-9. Fast og midlertidig ansettelse</h3>
    <p class="legalP">Arbeidstaker skal ansettes fast, og oppsigelse krever saklig grunn.</p>
    <p class="legalP">Midlertidig ansettelse kan avtales.</p></article>
  <article class="legalArticle" data-name="§14-10"><h3>§ 14-10. Fortrinnsrett</h3>
    <p class="legalP">Fortrinnsrett ved oppsigelse.</p></article>
  </section>
  <section data-name="kap15"><h2>Kapittel 15. Opphør</h2>
  <article class="legalArticle" data-name="§15-7"><h3>§ 15-7. Vern mot usaklig oppsigelse</h3>
    <p class="legalP">Arbeidstaker kan ikke sies opp uten saklig grunn.</p></article>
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
    member: 'nl/nl-20050617-062.xml',
    ref: aml,
    base: 'NL',
    title: 'Lov om arbeidsmiljø, arbeidstid og stillingsvern mv. (arbeidsmiljøloven)',
    headers: '<dd class="titleShort">Arbeidsmiljøloven – aml</dd>',
    body: amlBody,
  },
  {
    filename: laws,
    member: 'nl/nl-20180615-038.xml',
    ref: gdpr,
    base: 'NL',
    title: 'Lov om behandling av personopplysninger (personopplysningsloven)',
    headers: '<dd class="titleShort">Personopplysningsloven – popplyl</dd>',
    body: '<article class="legalArticle" data-name="gdpr/a6" id="gdpr-a6"><h2>Artikkel 6</h2><p class="legalP">Lovlig behandling.</p></article>',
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
    `Not filtered by the element anchor "${anchor}" embedded in document: an anchor is not a section label. Pass one whole section as section, such as § 14-9.`,
  unparsed: (part: string) =>
    `Not filtered by "${part}" embedded in document: it does not read as one whole section. Pass one whole section as section, such as § 14-9, once per section.`,
  override: (section: string, part: string, label?: string) =>
    `Filtered on section "${section}", not on "${part}" embedded in document.${label ? ` Pass "${label}" as section to filter on it instead.` : ''}`,
};

describe('characterization: behavior that holds before and after embedded parts apply', () => {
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

describe('the shared mapping from an embedded part to a section filter', () => {
  it('maps each part shape once, at its own seam', async () => {
    const { sectionFilter } = await import('@/lookup/parse-section-filter.js');
    const part = (document: string) => {
      const { provision, unparsedPart } = parseDocumentCitation(document);
      return { provision, unparsedPart };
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
      expect.soft(sectionFilter(part(document), undefined), document).toEqual({
        ...(sections && { sections }),
        ...(notice && { notice }),
      });
    }
    const explicit: SectionKeys = ['§15-7', '15-7'];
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
      expect.soft(sectionFilter(part(document), explicit), document).toEqual({
        sections: explicit,
        ...(notice && { notice }),
      });
    }
  });
});

describe.each(tools)('%s applies a part embedded in document', (_name, tool) => {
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
