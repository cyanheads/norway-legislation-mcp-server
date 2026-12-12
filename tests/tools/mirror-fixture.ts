/** @fileoverview Synthetic Lovdata records for offline tool contracts. @module tests/tools/mirror-fixture */

import { PARSER_VERSION } from '@/domain/document.js';
import { parseDocument } from '@/domain/parse-document.js';
import { mirrorDirectory, store } from '@/mirror/store.js';
import { documentWriter } from '@/mirror/write-document.js';

export const act = 'lov/2020-01-15-1';
export const amendment = 'lov/2024-04-15-2';
export const regulation = 'forskrift/2021-02-10-3';
const delegation = 'forskrift/2021-02-01-2';
const local = 'forskrift/2024-03-08-4';
export const largeParagraph = 'Blåbær og måker. '.repeat(4_000);
const build = '2025-11-01T00:00:00.000Z';

function document(ref: string, base: string, title: string, body: string, headers = '') {
  return `<html lang="nb"><body>
  <header class="documentHeader"><dl><dd class="refid">${ref}</dd><dd class="dokid">${base}/${ref}</dd>
  <dd class="title">${title}</dd><dd class="dateInForce">2024-05-01</dd>${headers}</dl></header>
  <main class="documentBody">${body}</main></body></html>`;
}

function provision(label: string, text: string) {
  return `<article class="legalArticle" data-name="§ ${label}"><h2>§ ${label}</h2>${text}</article>`;
}

const actBasis = `<a href="/dokument/NL/${act}/%C2%A71">Act § 1</a>`;
const delegationBasis = `<a href="/dokument/DEL/${delegation}">Delegation</a>`;
const authority = (links: string) => `<dd class="basedOn">${links}</dd>`;
const title = 'Lov om prøvearkiv';
const actBody = `<section data-name="Kapittel 1"><h1>Kapittel 1</h1>
${provision('1', '<p class="legalP">Måker og skjærgård.</p><p class="legalP">Andre ledd om skjærgård.</p>')}
${provision('2', '<p class="legalP">Prøvearkivet omfatter skjærgård.</p>')}
<article class="futureLegalArticle" data-name="§ 2" id="future-two" data-date-in-force="2028-01-01">
  <h2>§ 2</h2><p class="legalP">Prøvearkivet utvides i 2028.</p>
</article>
${provision('3', `<p class="legalP">${largeParagraph}</p>`)}
</section>`;

const packages = [
  {
    filename: 'gjeldende-lover.tar.bz2',
    family: 'laws',
    members: [
      [
        'nl/nl-20200115-001.xml',
        document(
          act,
          'NL',
          title,
          actBody,
          '<dd class="titleShort">Prøvearkivloven</dd><dd class="ministry">Testdepartementet</dd><dd class="legalArea"><a href="/legal-areas/14.2">Arkiv</a></dd>',
        ),
      ],
    ],
  },
  {
    filename: 'gjeldende-sentrale-forskrifter.tar.bz2',
    family: 'central',
    members: [
      [
        'del/del-20210201-002.xml',
        document(
          delegation,
          'DEL',
          'Arkivdelegering',
          '<p>Myndigheten delegeres.</p>',
          authority(`${actBasis}<a href="/dokument/SF/${regulation}/%C2%A72">Forskriften § 2</a>`),
        ),
      ],
      [
        'sf/sf-20210210-003.xml',
        document(
          regulation,
          'SF',
          'Forskrift om prøvearkiv',
          '<p>Skjærgård omfattes.</p>',
          authority(actBasis + delegationBasis),
        ),
      ],
    ],
  },
  {
    filename: 'lovtidend-avd1-2024.tar.bz2',
    family: 'gazette1',
    members: [
      [
        'lti/2024/nl-20240415-002.xml',
        document(
          amendment,
          'LTI',
          'Lov om endring i prøvearkivloven',
          `<div class="document-change" data-change-part="${act}/%C2%A71/ledd/2"><p>Ikrafttredelse.</p></div>`,
          `<dd class="changesToDocuments"><a href="/dokument/NL/${act}">Prøvearkivloven</a></dd><dd class="journalNumber">2024-0002</dd>`,
        ),
      ],
    ],
  },
  {
    filename: 'lovtidend-avd2-2024.tar.bz2',
    family: 'gazette2',
    members: [
      [
        'ltii/2024/lf-20240308-004.xml',
        document(
          local,
          'LTII',
          'Lokal forskrift om prøvearkiv',
          '<p>Lokalt prøvearkiv.</p>',
          `${authority(actBasis)}<dd class="appliesTo">Prøvevik kommune</dd>`,
        ),
      ],
    ],
  },
] as const;

/** Seed a query-ready generation per family, including the real FTS trigger writes. */
export async function seedMirror() {
  // A static import can bind the store before a test sets its temporary directory.
  if (mirrorDirectory !== process.env.NORLAW_MIRROR_DIR)
    throw new Error('Set the fixture directory before importing the mirror store.');
  const db = await store.raw();
  const write = documentWriter(db);
  db.transaction(() => {
    db.prepare('UPDATE manifest_state SET checked_at = ? WHERE id = 1').run(build);
    for (const { filename, family, members } of packages) {
      db.prepare(
        "INSERT INTO packages(filename,family,last_modified,size_bytes,checked_at,status) VALUES (?,?,?,?,?,'ready')",
      ).run(filename, family, build, 512, build);
      const generation = Number(
        db
          .prepare(
            'INSERT INTO generations(filename,last_modified,size_bytes,built_at,parser_version) VALUES (?,?,?,?,?)',
          )
          .run(filename, build, 512, build, PARSER_VERSION).lastInsertRowid,
      );
      for (const [member, markup] of members) {
        write(generation, parseDocument(markup, { filename, member, lastModified: build }));
      }
      db.prepare('UPDATE packages SET active_generation = ? WHERE filename = ?').run(
        generation,
        filename,
      );
    }
    db.exec(`INSERT INTO search_units(id,doc_id,title,heading,body)
      SELECT p.id,p.doc_id,d.title,COALESCE(p.heading,''),p.plain_text
      FROM parts p JOIN active_documents d ON d.id = p.doc_id
      WHERE p.searchable = 1 AND p.plain_text <> ''`);
  });
}
