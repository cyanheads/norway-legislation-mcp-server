/** @fileoverview Retrieve complete source text for requested Norwegian provisions. @module mcp-server/tools/definitions/get-provision.tool */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { documentSummary, summarySchema } from '../../../lookup/document-row.js';
import { refreshLocatorNotice, unparsedPartNotice } from '../../../lookup/document-view.js';
import {
  documentInput,
  missFields,
  resolveReadTarget,
  validateSourceSelector,
} from '../../../lookup/lookup-input.js';
import {
  exactSelectorSchema,
  partCitationSchema,
  partTextSchema,
} from '../../../lookup/part-schema.js';
import {
  citePart,
  documentParts,
  type Part,
  partReader,
  partText,
} from '../../../lookup/select-part.js';
import { withMirrorSnapshot } from '../../../mirror/legislation-mirror.js';
import { readOnly } from '../../../search/filters.js';
import { formatResult, resultFields } from '../../../shared/result.js';

const provisionBatchLimit = 10;

const provisionResult = z
  .object({
    requested: exactSelectorSchema.describe('Original selector for this provision result.'),
    outcome: z
      .enum([
        'found',
        'pending',
        'repealed',
        'ambiguous',
        'not_found',
        'unverified_address',
        'source_build_changed',
      ])
      .describe('Status of this exact address or published provision.'),
    part: partTextSchema
      .optional()
      .describe('Full published text and evidence for the selected node.'),
    future: z
      .array(partTextSchema)
      .optional()
      .describe('Parallel future texts for this address, ordered as published.'),
    candidates: z
      .array(partCitationSchema)
      .optional()
      .describe('Exact candidate locators or enclosing part for an unresolved address.'),
    notice: z.string().optional().describe('Guidance for reading an unresolved provision.'),
  })
  .describe('One caller-selected provision and its independent lookup outcome.');

/** Read full provision text, annotated evidence, and any parallel future variants. */
export const getProvision = tool('norlaw_get_provision', {
  title: 'Get Norwegian legislation provisions',
  description:
    'Read cited provisions or exact source paths from one Norwegian legislation record, processing up to ten per call. Returns complete source Markdown, change notes, footnotes, and parallel future variants when present. Use document.recordId with a portable locator from a full outline, search hit, or verified citation. For a compact outline, combine its sourcePath with document.build to form the locator.',
  annotations: readOnly,
  input: z.strictObject({
    ...documentInput,
    provisions: z
      .array(exactSelectorSchema)
      .min(1)
      .describe('Provision selectors in request order, including any repeated selectors.'),
  }),
  output: z.object({
    ...resultFields,
    found: z.boolean().describe('Whether the document was resolved.'),
    document: summarySchema
      .optional()
      .describe('Exact document citation, including its published language and build.'),
    alternatives: z
      .array(summarySchema)
      .optional()
      .describe('Other exact matches and published counterparts.'),
    provisions: z
      .array(provisionResult)
      .optional()
      .describe('One independent provision outcome per selector, in request order.'),
    partReason: z
      .literal('unparsed')
      .optional()
      .describe('The part embedded in the document citation could not be parsed.'),
    deferred: z
      .array(exactSelectorSchema)
      .optional()
      .describe('Unprocessed selectors to submit with the same document, edition and language.'),
    ...missFields,
  }),
  enrichment: {
    notice: z
      .string()
      .optional()
      .describe('Guidance for an unresolved lookup, unapplied embedded address or deferred batch.'),
  },
  errors: [
    {
      reason: 'source_record_required',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A source path is paired with a logical identifier.',
      recovery: 'Use the exact recordId returned with the locator.',
      thrownBy: 'service',
    },
    {
      reason: 'edition_mismatch',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The requested edition differs from the edition of the citation or source record.',
      recovery: 'Use requiredEdition or omit the edition filter.',
      thrownBy: 'service',
    },
    {
      reason: 'conflicting_citation_part',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The explicit selection conflicts with the part in the document citation.',
      recovery:
        'Pass the document without an embedded provision or select a part within that provision.',
      thrownBy: 'service',
    },
    {
      reason: 'mirror_not_ready',
      thrownBy: 'service',
      code: JsonRpcErrorCode.ServiceUnavailable,
      retryable: true,
      when: 'A required package has no readable build.',
      recovery: 'Call norlaw_list_reference with topic freshness to check package progress.',
    },
  ],
  handler(input, ctx) {
    const requestedParts = input.provisions.slice(0, provisionBatchLimit);
    for (const selector of requestedParts) validateSourceSelector(input.document, selector);
    return withMirrorSnapshot((db, freshness) => {
      const { context, resolution, embedded } = resolveReadTarget(db, freshness, input);
      if (!resolution.found) {
        ctx.enrich({ notice: resolution.notice });
        return {
          ...context,
          found: false,
          reason: resolution.reason,
          candidates: resolution.candidates.map(documentSummary),
        };
      }
      const doc = resolution.document;
      if (resolution.unparsedPart) {
        ctx.enrich.notice(unparsedPartNotice);
        return {
          ...context,
          found: true,
          document: documentSummary(doc),
          alternatives: resolution.alternatives.map(documentSummary),
          partReason: 'unparsed' as const,
        };
      }
      const reader = partReader(documentParts(db, doc), doc, embedded);
      const returned: Part[] = [];
      const provisions = requestedParts.map((requested): z.infer<typeof provisionResult> => {
        ctx.signal.throwIfAborted();
        const selected = reader.resolve(requested);
        if (selected.kind === 'found') {
          returned.push(selected.part, ...selected.future);
          const state = selected.part.state;
          return {
            requested,
            outcome: state === 'current' ? 'found' : state === 'future' ? 'pending' : 'repealed',
            part: partText(db, doc, selected.part),
            future: selected.future.map((node) => partText(db, doc, node)),
          };
        }
        if (selected.kind === 'ambiguous')
          return {
            requested,
            outcome: 'ambiguous',
            candidates: selected.candidates.map((node) => citePart(doc, node)),
          };
        if (selected.kind === 'unverified_address') {
          return {
            requested,
            outcome: 'unverified_address',
            candidates: [citePart(doc, selected.part)],
            notice:
              'Inspect the enclosing part using the returned recordId and whole locator before quoting this sentence.',
          };
        }
        return {
          requested,
          outcome: selected.kind,
          notice:
            selected.kind === 'source_build_changed'
              ? refreshLocatorNotice
              : 'Call norlaw_get_document without a part for groups and labelled provisions. Use outline "full" to locate other nodes.',
        };
      });
      const deferred = input.provisions.slice(provisionBatchLimit);
      const continuation = deferred.length
        ? `Submit deferred with the same document, edition and language to continue (${deferred.length} remaining).`
        : undefined;
      const notice = [reader.notice(returned), continuation].filter(Boolean).join(' ');
      if (notice) ctx.enrich({ notice });
      return {
        ...context,
        found: true,
        document: documentSummary(doc),
        alternatives: resolution.alternatives.map(documentSummary),
        provisions,
        ...(deferred.length && { deferred }),
      };
    });
  },
  format: formatResult,
});
