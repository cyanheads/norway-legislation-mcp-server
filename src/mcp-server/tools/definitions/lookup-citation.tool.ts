/** @fileoverview Resolve batches of published Norwegian legislation citations. @module mcp-server/tools/definitions/lookup-citation.tool */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { documentSummary, editionSchema, summarySchema } from '../../../lookup/document-row.js';
import { documentInput } from '../../../lookup/lookup-input.js';
import { parseDocumentCitation } from '../../../lookup/parse-document-citation.js';
import { partCitationSchema, partLocatorSchema } from '../../../lookup/part-schema.js';
import { citationFamilies, resolveDocument } from '../../../lookup/resolve-document.js';
import { citePart, documentParts, selectPart } from '../../../lookup/select-part.js';
import { withMirrorSnapshot } from '../../../mirror/legislation-mirror.js';
import { formatResult, resultContext, resultFields } from '../../../shared/result.js';

const citationResult = z
  .object({
    citation: z.string().describe('Caller citation in its original spelling.'),
    outcome: z
      .enum(['found', 'not_found', 'ambiguous', 'language_unavailable', 'edition_unavailable'])
      .describe('Resolution outcome for this citation.'),
    document: summarySchema
      .optional()
      .describe('Resolved record containing the cited instrument or provision.'),
    alternatives: z
      .array(summarySchema)
      .optional()
      .describe('Other exact matches and published counterparts.'),
    candidates: z
      .array(summarySchema)
      .optional()
      .describe('Records that match but require an edition, language, or identity choice.'),
    requiredEdition: editionSchema
      .optional()
      .describe('Edition identified by the supplied record, journal number, or dokID.'),
    match: z
      .enum(['unparsed', 'unmatched'])
      .optional()
      .describe('Whether the source spelling failed parsing or identified no available record.'),
    notice: z.string().optional().describe('How to recover from an unresolved citation.'),
    provision: partLocatorSchema
      .optional()
      .describe('Legal provision locator parsed from the citation.'),
    provisionCitation: partCitationSchema
      .optional()
      .describe('Exact source selector and citation for a verified part of the resolved record.'),
    availability: z
      .enum(['found', 'not_found', 'ambiguous'])
      .optional()
      .describe('Verification outcome for the parsed provision.'),
    partCandidates: z
      .array(partCitationSchema)
      .optional()
      .describe(
        'Exact possible provision matches or enclosing address for an unverified subdivision.',
      ),
  })
  .describe('One citation and its independent resolution outcome.');

/** Resolve each citation independently, preserving input order and all exact alternatives. */
export const lookupCitation = tool('norlaw_lookup_citation', {
  title: 'Look up Norwegian legislation citations',
  description:
    'Resolve up to 25 exact legislation citations in request order. Accepts returned recordIds, Lovdata source URLs and ELI, published IDs, Norwegian date citations, gazette journal numbers, and exact titles or abbreviations. Omit edition to prefer consolidated text where available. Verified provisions include build-bound locators for norlaw_get_provision.',
  annotations: { readOnlyHint: true },
  input: z.strictObject({
    citations: z
      .array(
        z
          .string()
          .min(1)
          .refine((value) => value.trim().length > 0)
          .describe('One Lovdata citation, identifier, or alias.'),
      )
      .min(1)
      .max(25)
      .describe('Citations in the order to resolve them.'),
    language: documentInput.language,
    edition: documentInput.edition.describe(
      'Explicit edition filter. Omit to prefer consolidated records and allow promulgated-only matches.',
    ),
  }),
  output: z.object({
    ...resultFields,
    results: z.array(citationResult).describe('Independent resolutions, in request order.'),
  }),
  errors: [
    {
      reason: 'mirror_not_ready',
      code: JsonRpcErrorCode.ServiceUnavailable,
      retryable: true,
      when: 'No relevant package has a readable build.',
      recovery: 'Call norlaw_list_reference with topic freshness to check package progress.',
    },
  ],
  handler(input, ctx) {
    return withMirrorSnapshot((db, freshness) => {
      const families = [
        ...new Set(
          input.citations.flatMap((value) =>
            citationFamilies(parseDocumentCitation(value), input.edition, true),
          ),
        ),
      ];
      const context = resultContext(freshness, families);
      const results = input.citations.map((citation): z.infer<typeof citationResult> => {
        ctx.signal.throwIfAborted();
        const resolution = resolveDocument(db, citation, { ...input, crossEdition: true });
        if (!resolution.found) {
          return {
            citation,
            outcome: resolution.reason,
            candidates: resolution.candidates.map(documentSummary),
            ...(resolution.requiredEdition && { requiredEdition: resolution.requiredEdition }),
            ...(resolution.match && { match: resolution.match }),
            notice: resolution.notice,
          };
        }
        const { document, alternatives, provision } = resolution;
        const outcome = {
          citation,
          outcome: 'found' as const,
          document: documentSummary(document),
          alternatives: alternatives.map(documentSummary),
          ...(provision && { provision }),
        };
        if (!provision) return outcome;
        const selected = selectPart(documentParts(db, document), document, provision);
        if (selected.kind === 'found') {
          return {
            ...outcome,
            availability: 'found',
            provisionCitation: citePart(document, selected.part),
          };
        }
        if (selected.kind === 'ambiguous') {
          return {
            ...outcome,
            availability: 'ambiguous',
            partCandidates: selected.candidates.map((node) => citePart(document, node)),
          };
        }
        return {
          ...outcome,
          availability: 'not_found',
          ...(selected.kind === 'unverified_address' && {
            partCandidates: [citePart(document, selected.part)],
          }),
        };
      });
      return { ...context, results };
    });
  },
  format: formatResult,
});
