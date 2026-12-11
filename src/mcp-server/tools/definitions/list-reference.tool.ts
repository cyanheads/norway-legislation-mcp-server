/** @fileoverview Legislation vocabulary, source coverage and local freshness. @module tools/list-reference */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { getFreshness, withMirrorSnapshot } from '../../../mirror/legislation-mirror.js';
import { readOnly } from '../../../search/filters.js';
import { attribution, formatResult, resultContext, resultFields } from '../../../shared/result.js';

const topic = z.enum([
  'kinds',
  'legal_areas',
  'ministries',
  'provision_addresses',
  'status',
  'coverage',
  'freshness',
  'attribution',
]);
const entry = z
  .object({
    key: z.string().describe('Reference key, code or example.'),
    description: z.string().describe('Meaning or authored vocabulary term.'),
    parent: z.string().optional().describe('Parent area code.'),
  })
  .describe('One vocabulary entry or usage example for the selected topic.');
const examples: Record<
  Exclude<z.infer<typeof topic>, 'ministries' | 'legal_areas' | 'freshness' | 'attribution'>,
  [string, string][]
> = {
  kinds: [
    ['NL', 'Consolidated edition, kind law.'],
    ['SF', 'Consolidated edition, kind central_regulation.'],
    ['DEL', 'Consolidated edition, kind delegation_decision.'],
    ['INS', 'Consolidated edition, kind instruction.'],
    ['STV', 'Consolidated edition, kind storting_resolution.'],
    ['LTI', 'Promulgated edition, kind law or central_regulation, from gazette department I.'],
    ['LTII', 'Promulgated edition, kind local_regulation, from gazette department II.'],
  ],
  provision_addresses: [
    ['lov/1814-05-17', 'An unnumbered Act can be cited by its date.'],
    [
      'lov av 17. juni 2005 nr 62',
      'Dated citation as Lovdata prints it: optional av, full or abbreviated month (des, sept.), nr with or without a period.',
    ],
    [
      'res. 16 juni 2023 nr. 898',
      'A royal resolution (res., kgl.res., kongelig resolusjon) cites the regulation it made: forskrift/2023-06-16-898.',
    ],
    ['§ 12 a', 'Section with a letter suffix.'],
    [
      '§ 2-1 annet ledd bokstav b',
      'Paragraph and list item within a section, also printed § 2-1, annet ledd, bokstav b).',
    ],
    [
      '§ 15-7 annet ledd første punktum',
      'Sentence subdivision (setning, punktum, or ordinal/numeric pkt.); returns the enclosing part unless explicitly marked in source.',
    ],
    ['§ 4-2 nr. 3', 'A numbered provision.'],
    [
      'lov/2005-06-17-62/§14-1b/ledd/2',
      'Host-less Lovdata path with slash-delimited subdivisions (/ledd/N, /bokstav/X, /nr/N, /nummer/N, /setning/N), dokument/…, or eli/….',
    ],
    ['kapittel III', 'Chapter in Arabic, alphanumeric (kapittel 2A), or Roman numerals.'],
    ['del II', 'Part of a document.'],
    ['vedlegg 1', 'Appendix.'],
    [
      'gdpr/a6',
      'Article in an incorporated instrument. Other source prefixes include eøsl/, emke/ and emkn/.',
    ],
    ['emke/p1/a1', 'Article in a numbered protocol within an incorporated instrument.'],
    [
      'recordId and sourcePath',
      'Read a compact outline row with document.recordId and a locator containing its sourcePath and document.build. Use outline "full" to obtain portable locators for unnamed nodes.',
    ],
  ],
  status: [
    ['in_force', 'Commencement recorded by the package build date.'],
    ['partly_pending', 'A commencement date has passed and other text is pending.'],
    [
      'not_in_force',
      'Commencement is pending, including Kongen bestemmer, Kongen fastset, or Ikkje i kraft.',
    ],
    ['unknown', 'Absent or indeterminate commencement evidence.'],
    [
      'current',
      'Searches include in_force, partly_pending, and unknown consolidated records. Announcements record commencement and cannot establish continued applicability.',
    ],
  ],
  coverage: [
    [
      'gjeldende-lover',
      'Consolidated Norwegian laws. The package includes adopted laws awaiting commencement.',
    ],
    [
      'gjeldende-sentrale-forskrifter',
      'Consolidated central regulations, delegations, instructions and Storting resolutions.',
    ],
    [
      'lovtidend-avd1',
      'Official law and central regulation announcements since 2001. Structured amendment targets occur in some recent laws.',
    ],
    ['lovtidend-avd2', 'Promulgated local regulations since 2001.'],
    [
      'Scope',
      'The packages exclude case law, earlier consolidations, a repealed-law archive and translations of Norwegian legislation. Incorporated international instruments retain their published languages.',
    ],
  ],
};
const failure = z.object({
  code: z.string().describe('Diagnostic code.'),
  at: z.string().describe('Diagnostic timestamp.'),
});
const advertised = z.object({
  filename: z.string().describe('Package filename.'),
  lastModified: z.string().describe('Source build instant.'),
  sizeBytes: z.number().describe('Compressed archive size in bytes.'),
});
const active = advertised.extend({
  builtAt: z.string().describe('Activation instant.'),
  parserVersion: z.number().describe('Parser revision.'),
});
const freshSchema = z.object({
  worker: z.string().describe('Local worker state.'),
  checkedAt: z.string().optional().describe('Last manifest check.'),
  failure: failure.optional().describe('Last manifest or worker failure.'),
  packages: z
    .array(
      z
        .object({
          filename: z.string().describe('Source package filename.'),
          family: z.string().describe('Package family.'),
          status: z.string().describe('Package readiness.'),
          checkedAt: z.string().optional().describe('Last package check.'),
          failure: failure.optional().describe('Last failure affecting this package.'),
          advertised: advertised.optional().describe('Build advertised by Lovdata.'),
          active: active.optional().describe('Successfully activated local build.'),
        })
        .describe('Readiness, advertised build and active build for one Lovdata package.'),
    )
    .describe('Status of each known package.'),
});
export const listReference = tool('norlaw_list_reference', {
  title: 'Read legislation reference and mirror status',
  annotations: readOnly,
  description:
    'Inspect package freshness during initial sync, or look up document kinds, areas, ministries, citation grammar, status rules, source coverage and attribution. Reference guidance works offline.',
  input: z.strictObject({
    topic: topic.describe(
      'Select kinds for edition compatibility, legal_areas or ministries for search vocabulary, provision_addresses for citation examples, status for commencement rules, coverage for source scope, freshness for package readiness, or attribution for licensing.',
    ),
  }),
  output: z.object({
    ...resultFields,
    topic: topic.describe('Selected topic.'),
    reference: z
      .object({
        entries: z.array(entry).describe('Reference entries for the selected topic.'),
        freshness: freshSchema.optional().describe('Mirror diagnostics when requested.'),
      })
      .describe('Topic-specific reference data.'),
  }),
  async handler({ topic }) {
    const freshness = await getFreshness();
    const context = resultContext(freshness, undefined, 'reference');
    if (topic === 'freshness') return { ...context, topic, reference: { entries: [], freshness } };
    if (topic === 'ministries' || topic === 'legal_areas') {
      if (!context.coverage.builds.length) return { ...context, topic, reference: { entries: [] } };
      return withMirrorSnapshot((db, f) => {
        const entries =
          topic === 'ministries'
            ? db
                .prepare<{ key: string; description: string }>(
                  'SELECT min(m.name) AS key,min(m.name) AS description FROM document_ministries m JOIN active_documents d ON d.id=m.doc_id GROUP BY m.key ORDER BY key',
                )
                .all()
            : db
                .prepare<{ key: string; description: string }>(
                  // Group by position: GROUP BY key would bind json_each's array-index column, not the alias.
                  `SELECT json_extract(a.value,'$.code') AS key,coalesce(max(json_extract(a.value,'$.name')),json_extract(a.value,'$.code')) AS description FROM active_documents d,json_each(d.metadata,'$.legalAreas') a GROUP BY 1 ORDER BY 1`,
                )
                .all()
                .map((v) => ({
                  ...v,
                  ...(v.key.includes('.') ? { parent: v.key.split('.')[0] } : {}),
                }));
        return { ...resultContext(f, undefined, 'reference'), topic, reference: { entries } };
      });
    }
    const entries =
      topic === 'attribution'
        ? Object.entries(attribution).map(([key, description]) => ({ key, description }))
        : examples[topic].map(([key, description]) => ({ key, description }));
    return { ...context, topic, reference: { entries } };
  },
  format: formatResult,
});
