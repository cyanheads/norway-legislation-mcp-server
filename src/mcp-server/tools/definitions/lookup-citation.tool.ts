/** @fileoverview Resolve batches of published Norwegian legislation citations. @module mcp-server/tools/definitions/lookup-citation.tool */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { commencementResolutionNotice } from '../../../domain/commencement.js';
import {
  documentMetadata,
  documentSummary,
  editionSchema,
  summarySchema,
} from '../../../lookup/document-row.js';
import { unparsedPartNotice } from '../../../lookup/document-view.js';
import { documentInput } from '../../../lookup/lookup-input.js';
import { parseDocumentCitation } from '../../../lookup/parse-document-citation.js';
import { partCitationSchema, partLocatorSchema } from '../../../lookup/part-schema.js';
import {
  citationFamilies,
  citationFreshness,
  missingRecordArchive,
  resolveDocument,
} from '../../../lookup/resolve-document.js';
import { citePart, documentParts, selectPart } from '../../../lookup/select-part.js';
import { withMirrorSnapshot } from '../../../mirror/legislation-mirror.js';
import { readOnly } from '../../../search/filters.js';
import { formatResult, resultContext, resultFields } from '../../../shared/result.js';

const citationBatchLimit = 25;
const citationInput = z
  .string()
  .min(1)
  .refine((value) => value.trim().length > 0)
  .describe('One Lovdata citation, identifier, or alias.');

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
    reason: z
      .literal('mirror_not_ready')
      .optional()
      .describe('No package that could contain the unmatched citation has a readable build.'),
    notice: z
      .string()
      .optional()
      .describe(
        'Recovery guidance for an unresolved citation or part, or how to find a separate commencement resolution.',
      ),
    provision: partLocatorSchema
      .optional()
      .describe('Legal provision locator parsed from the citation.'),
    provisionCitation: partCitationSchema
      .optional()
      .describe('Exact source selector and citation for a verified part of the resolved record.'),
    availability: z
      .enum(['found', 'not_found', 'ambiguous', 'unparsed'])
      .optional()
      .describe('Verification or parsing outcome for the embedded part.'),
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
    'Resolve exact legislation citations in request order, processing up to 25 per call. Accepts recordIds, Lovdata URLs and ELI, published IDs, Norwegian date citations, gazette journal numbers, and exact titles or abbreviations. Append an incorporated article address such as gdpr/a6 or emke/p1/a1 to a document citation. Omit edition to prefer consolidated text. Verified provisions include build-bound locators for norlaw_get_provision.',
  annotations: readOnly,
  input: z.strictObject({
    citations: z.array(citationInput).min(1).describe('Citations in the order to resolve them.'),
    language: documentInput.language,
    edition: documentInput.edition.describe(
      'Explicit edition filter. Omit to prefer consolidated records and allow promulgated-only matches.',
    ),
  }),
  output: z.object({
    ...resultFields,
    results: z.array(citationResult).describe('Independent resolutions, in request order.'),
    deferred: z
      .array(citationInput)
      .optional()
      .describe('Unprocessed citations to submit with the same edition and language.'),
  }),
  enrichment: {
    notice: z.string().optional().describe('Guidance for continuing a deferred citation batch.'),
  },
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
      const pending = input.citations.slice(0, citationBatchLimit).map((citation) => {
        const parsed = parseDocumentCitation(citation);
        const families = citationFamilies(parsed, input.edition, true);
        const scoped = citationFreshness(freshness, parsed);
        const packages = scoped.packages.filter((packageState) =>
          families.includes(packageState.family),
        );
        return {
          citation,
          parsed,
          families,
          freshness: { ...scoped, packages },
          unadvertised: missingRecordArchive(freshness, parsed),
        };
      });
      const families = [...new Set(pending.flatMap((item) => item.families))];
      const scopedPackages = new Set(pending.flatMap((item) => item.freshness.packages));
      const packages = freshness.packages.filter((packageState) =>
        scopedPackages.has(packageState),
      );
      const context = resultContext({ ...freshness, packages }, families);
      const incomplete = new Set(context.coverage.incomplete);
      const results = pending.map((item): z.infer<typeof citationResult> => {
        ctx.signal.throwIfAborted();
        const { citation } = item;
        const resolution = resolveDocument(db, item.parsed, { ...input, crossEdition: true });
        if (!resolution.found) {
          const missingArchive = resolution.match === 'unmatched' ? item.unadvertised : undefined;
          if (missingArchive) incomplete.add(missingArchive);
          const unavailable =
            !missingArchive &&
            resolution.match === 'unmatched' &&
            !item.freshness.packages.some((packageState) => packageState.active);
          let notice = resolution.notice;
          if (missingArchive) {
            notice = `The exact record's archive ${missingArchive} is absent from the mirror. Resolve again by logical citation or inspect norlaw_list_reference with topic freshness.`;
          } else if (unavailable) {
            const missing = resultContext(item.freshness, item.families, 'reference').coverage
              .incomplete;
            notice = `No readable build for ${missing.join(', ')}. Check norlaw_list_reference with topic freshness, then retry this citation.`;
          }
          return {
            citation,
            outcome: resolution.reason,
            candidates: resolution.candidates.map(documentSummary),
            ...(resolution.requiredEdition && { requiredEdition: resolution.requiredEdition }),
            ...(resolution.match && { match: resolution.match }),
            ...(unavailable && { reason: 'mirror_not_ready' as const }),
            notice,
          };
        }
        const { document, alternatives, provision, unparsedPart } = resolution;
        const metadata = documentMetadata(document);
        const notice = [
          unparsedPart ? unparsedPartNotice : undefined,
          commencementResolutionNotice(metadata.refId, metadata.commencement),
        ]
          .filter(Boolean)
          .join(' ');
        const outcome = {
          citation,
          outcome: 'found' as const,
          document: documentSummary(document),
          alternatives: alternatives.map(documentSummary),
          ...(provision && { provision }),
          ...(notice && { notice }),
        };
        if (unparsedPart) return { ...outcome, availability: 'unparsed' };
        if (!provision) return outcome;
        const selected = selectPart(
          documentParts(db, document),
          document,
          provision,
          item.parsed.urlAnchor,
        );
        if (selected.kind === 'found') {
          return {
            ...outcome,
            availability: 'found',
            provisionCitation: citePart(document, selected.part, metadata),
          };
        }
        if (selected.kind === 'ambiguous') {
          return {
            ...outcome,
            availability: 'ambiguous',
            partCandidates: selected.candidates.map((node) => citePart(document, node, metadata)),
          };
        }
        return {
          ...outcome,
          availability: 'not_found',
          ...(selected.kind === 'unverified_address' && {
            partCandidates: [citePart(document, selected.part, metadata)],
          }),
        };
      });
      const deferred = input.citations.slice(citationBatchLimit);
      if (deferred.length) {
        ctx.enrich({
          notice: `Submit deferred with the same edition and language to continue (${deferred.length} remaining).`,
        });
      }
      context.coverage.incomplete = [...incomplete];
      return { ...context, results, ...(deferred.length && { deferred }) };
    });
  },
  format: formatResult,
});
