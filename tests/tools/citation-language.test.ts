/** @fileoverview Exact citation resolution when successive laws share a short title. @module tests/tools/citation-language.test */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const directory = await mkdtemp(join(tmpdir(), 'norlaw-citation-language-'));
vi.stubEnv('NORLAW_MIRROR_DIR', directory);
const [
  { lookupCitation },
  { getDocument },
  { getProvision },
  { store },
  { seedMirror },
  { documentWriter },
  { parseDocument },
] = await Promise.all([
  import('@/mcp-server/tools/definitions/lookup-citation.tool.js'),
  import('@/mcp-server/tools/definitions/get-document.tool.js'),
  import('@/mcp-server/tools/definitions/get-provision.tool.js'),
  import('@/mirror/store.js'),
  import('./mirror-fixture.js'),
  import('@/mirror/write-document.js'),
  import('@/domain/parse-document.js'),
]);

const alias = 'Prøvevergeloven';
const currentRef = 'lov/1981-04-08-7';
const pendingRef = 'lov/2025-06-20-40';
const filename = 'gjeldende-lover.tar.bz2';

beforeAll(async () => {
  await seedMirror();
  const db = await store.raw();
  const build = db
    .prepare<{ active_generation: number; last_modified: string }>(
      'SELECT active_generation,last_modified FROM packages WHERE filename = ?',
    )
    .get(filename);
  if (!build) throw new Error('Expected the fixture laws package to be active.');
  const write = documentWriter(db);
  db.transaction(() => {
    for (const [refId, language, commencement, member] of [
      [currentRef, 'nn', '1982-01-01', 'nl/nl-19810408-007.xml'],
      [pendingRef, 'no', 'Kongen bestemmer', 'nl/nl-20250620-040.xml'],
    ] as const) {
      const html = `<html lang="${language}"><body>
      <header class="documentHeader"><dl>
        <dd class="refid">${refId}</dd><dd class="dokid">NL/${refId}</dd>
        <dd class="title">Lov om vergeordningen</dd><dd class="titleShort">${alias}</dd>
        <dd class="dateInForce">${commencement}</dd>
      </dl></header><main class="documentBody"><p>Vergen representerer barnet.</p></main>
      </body></html>`;
      write(
        build.active_generation,
        parseDocument(html, { filename, member, lastModified: build.last_modified }),
      );
    }
    for (const [refId, language, title, shortTitle, member] of [
      [
        'lov/1814-05-17',
        'nb',
        'Kongeriket Norges Grunnlov',
        'Grunnloven (bokmål) – Grl.',
        'nl/nl-18140517-000.xml',
      ],
      [
        'lov/1814-05-17',
        'nn',
        'Kongeriket Noregs grunnlov',
        'Grunnlova (nynorsk) – Grl.',
        'nl/nl-18140517-000-nn.xml',
      ],
      [
        'lov/2005-06-17-62',
        'nb',
        'Lov om arbeidsmiljø, arbeidstid og stillingsvern mv.',
        'Arbeidsmiljøloven – aml',
        'nl/nl-20050617-062.xml',
      ],
    ] as const) {
      const html = `<html lang="${language}"><body>
      <header class="documentHeader"><dl>
        <dd class="refid">${refId}</dd><dd class="dokid">NL/${refId}</dd>
        <dd class="title">${title}</dd><dd class="titleShort">${shortTitle}</dd>
        <dd class="dateInForce">1814-05-17</dd>
      </dl></header><main class="documentBody">
        <article class="legalArticle" data-name="§100" id="paragraf-100"><h2>§ 100</h2><p class="legalP">${language === 'nn' ? 'Ytringsfridom.' : 'Ytringsfrihet.'}</p></article>
      </main></body></html>`;
      write(
        build.active_generation,
        parseDocument(html, { filename, member, lastModified: build.last_modified }),
      );
    }
  });
});

afterAll(async () => {
  await store.close();
  vi.unstubAllEnvs();
  await rm(directory, { force: true, recursive: true });
});

function verify(result: Awaited<ReturnType<typeof runToolContract>>, expected: object) {
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toMatchObject(expected);
  const [content] = result.content;
  if (content?.type !== 'text') throw new Error('Expected a formatted citation response.');
  expect(JSON.parse(content.text)).toMatchObject(expected);
  return result.structuredContent;
}

it('leaves a blank language unset and resolves a valid but unpublished tag as unavailable', async () => {
  verify(await runToolContract(getDocument, { document: 'Grunnloven', language: '' }), {
    found: true,
    document: { language: 'nb' },
  });
  verify(await runToolContract(lookupCitation, { citations: ['Grunnloven'], language: 'nb-NO' }), {
    results: [{ outcome: 'language_unavailable' }],
  });
});

it('explains BCP 47 syntax in the validation message and recovery hint of each read tool', async () => {
  const args = { document: 'Grunnloven', language: 'nb_NO' };
  const guidance = expect.stringMatching(/language.*BCP 47.*nb/);
  for (const response of [
    await runToolContract(getDocument, args),
    await runToolContract(getProvision, { ...args, provisions: ['§100'] }),
    await runToolContract(lookupCitation, { citations: [args.document], language: args.language }),
  ]) {
    expect(response.structuredContent).toMatchObject({
      error: {
        message: guidance,
        data: { reason: 'invalid_arguments', recovery: { hint: guidance } },
      },
    });
    expect(response.content).toContainEqual(expect.objectContaining({ text: guidance }));
  }
});

it('applies the published language filter before preferring a current work', async () => {
  for (const [language, refId, otherRef, status] of [
    ['no', pendingRef, currentRef, 'not_in_force'],
    [undefined, currentRef, pendingRef, 'in_force'],
  ] as const) {
    const result = await runToolContract(lookupCitation, {
      citations: [alias],
      ...(language && { language }),
    });
    verify(result, {
      results: [
        {
          citation: alias,
          outcome: 'found',
          document: { refId, status, language: language ?? 'nn' },
          alternatives: [{ refId: otherRef }],
        },
      ],
    });
  }
});

it('resolves bilingual alias counterparts when language is explicitly pinned', async () => {
  verify(
    await runToolContract(lookupCitation, {
      citations: [
        'Grunnloven § 100',
        'Kongeriket Norges Grunnlov',
        'grl. § 100',
        'lov/1814-05-17 § 100',
      ],
      language: 'nn',
    }),
    {
      results: [
        {
          outcome: 'found',
          availability: 'found',
          document: { refId: 'lov/1814-05-17-nn', language: 'nn' },
          alternatives: [{ refId: 'lov/1814-05-17', language: 'nb' }],
        },
        {
          outcome: 'found',
          document: { refId: 'lov/1814-05-17-nn', language: 'nn' },
          alternatives: [{ refId: 'lov/1814-05-17', language: 'nb' }],
        },
        {
          outcome: 'found',
          availability: 'found',
          document: { refId: 'lov/1814-05-17-nn', language: 'nn' },
          alternatives: [{ refId: 'lov/1814-05-17', language: 'nb' }],
        },
        {
          outcome: 'found',
          availability: 'found',
          document: { refId: 'lov/1814-05-17-nn', language: 'nn' },
          alternatives: [{ refId: 'lov/1814-05-17', language: 'nb' }],
        },
      ],
    },
  );

  verify(
    await runToolContract(lookupCitation, {
      citations: ['Grunnlova § 100', 'Kongeriket Noregs grunnlov'],
      language: 'nb',
    }),
    {
      results: [
        {
          outcome: 'found',
          availability: 'found',
          document: { refId: 'lov/1814-05-17', language: 'nb' },
          alternatives: [{ refId: 'lov/1814-05-17-nn', language: 'nn' }],
        },
        {
          outcome: 'found',
          document: { refId: 'lov/1814-05-17', language: 'nb' },
          alternatives: [{ refId: 'lov/1814-05-17-nn', language: 'nn' }],
        },
      ],
    },
  );

  const docNn = getDocument.output.parse(
    verify(
      await runToolContract(getDocument, {
        document: 'grunnloven',
        language: 'nn',
        part: '§ 100',
      }),
      {
        found: true,
        document: { refId: 'lov/1814-05-17-nn', language: 'nn' },
        alternatives: [{ refId: 'lov/1814-05-17', language: 'nb' }],
        view: 'text',
        markdown: expect.stringContaining('Ytringsfridom.'),
      },
    ),
  );
  const nbRecordId = docNn.alternatives?.[0]?.recordId;
  if (!nbRecordId) throw new Error('Expected nb recordId in alternatives.');

  verify(
    await runToolContract(getProvision, {
      document: 'Grunnloven',
      language: 'nn',
      provisions: ['§ 100'],
    }),
    {
      found: true,
      document: { refId: 'lov/1814-05-17-nn', language: 'nn' },
      alternatives: [{ refId: 'lov/1814-05-17', language: 'nb' }],
      provisions: [
        { outcome: 'found', part: { markdown: expect.stringContaining('Ytringsfridom.') } },
      ],
    },
  );

  verify(
    await runToolContract(lookupCitation, {
      citations: ['Grunnloven', 'Grunnlova', 'grl.', 'lov/1814-05-17'],
    }),
    {
      results: [
        { outcome: 'found', document: { refId: 'lov/1814-05-17', language: 'nb' } },
        { outcome: 'found', document: { refId: 'lov/1814-05-17-nn', language: 'nn' } },
        { outcome: 'found', document: { refId: 'lov/1814-05-17', language: 'nb' } },
        { outcome: 'found', document: { refId: 'lov/1814-05-17', language: 'nb' } },
      ],
    },
  );

  verify(
    await runToolContract(lookupCitation, {
      citations: ['aml', nbRecordId],
      language: 'nn',
    }),
    {
      results: [
        {
          outcome: 'language_unavailable',
          candidates: [{ refId: 'lov/2005-06-17-62', language: 'nb' }],
        },
        {
          outcome: 'language_unavailable',
          candidates: [{ refId: 'lov/1814-05-17', language: 'nb' }],
        },
      ],
    },
  );

  verify(
    await runToolContract(lookupCitation, {
      citations: ['Grunnloven'],
      language: 'se',
    }),
    {
      results: [
        {
          outcome: 'language_unavailable',
          candidates: [
            { refId: 'lov/1814-05-17', language: 'nb' },
            { refId: 'lov/1814-05-17-nn', language: 'nn' },
          ],
        },
      ],
    },
  );

  verify(
    await runToolContract(lookupCitation, {
      citations: ['lov/1814-05-17-nn'],
      language: 'nb',
    }),
    {
      results: [
        {
          outcome: 'language_unavailable',
          candidates: [{ refId: 'lov/1814-05-17-nn', language: 'nn' }],
        },
      ],
    },
  );
});
