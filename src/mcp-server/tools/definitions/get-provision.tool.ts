/** @fileoverview Retrieve complete source text for requested Norwegian provisions. @module mcp-server/tools/definitions/get-provision.tool */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, validationError } from '@cyanheads/mcp-ts-core/errors';
import { documentSummary, summarySchema } from '../../../lookup/document-row.js';
import { documentInput, missFields, validateSourceSelector } from '../../../lookup/lookup-input.js';
import { parseDocumentCitation } from '../../../lookup/parse-document-citation.js';
import {
  exactSelectorSchema,
  partCitationSchema,
  partTextSchema,
} from '../../../lookup/part-schema.js';
import {
  citationFamilies,
  citationFreshness,
  resolveDocument,
} from '../../../lookup/resolve-document.js';
import {
  checkCitationPart,
  citePart,
  documentParts,
  partText,
  selectPart,
} from '../../../lookup/select-part.js';
import { withMirrorSnapshot } from '../../../mirror/legislation-mirror.js';
import { formatResult, resultContext, resultFields } from '../../../shared/result.js';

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
    'Read up to ten cited provisions or exact source paths from one Norwegian legislation record. Returns complete source Markdown, change notes, footnotes, and parallel future variants when present. Use the exact returned recordId with a build-bound path from norlaw_get_document, norlaw_search_text, or norlaw_lookup_citation.',
  annotations: { readOnlyHint: true },
  input: z.strictObject({
    ...documentInput,
    provisions: z
      .array(exactSelectorSchema)
      .min(1)
      .max(10)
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
    ...missFields,
  }),
  enrichment: {
    notice: z.string().optional().describe('Guidance for an unresolved document lookup.'),
  },
  errors: [
    {
      reason: 'mirror_not_ready',
      code: JsonRpcErrorCode.ServiceUnavailable,
      retryable: true,
      when: 'A required package has no readable build.',
      recovery: 'Call norlaw_list_reference with topic freshness to check package progress.',
    },
  ],
  handler(input, ctx) {
    for (const selector of input.provisions) validateSourceSelector(input.document, selector);
    return withMirrorSnapshot((db, freshness) => {
      const citation = parseDocumentCitation(input.document);
      if ('edition' in citation && input.edition && citation.edition !== input.edition) {
        throw validationError(`The document citation requires edition ${citation.edition}.`, {
          requiredEdition: citation.edition,
        });
      }
      const context = resultContext(
        citationFreshness(freshness, citation),
        citationFamilies(citation, input.edition),
        'complete',
      );
      const resolution = resolveDocument(db, input.document, input);
      if (!resolution.found) {
        if (resolution.requiredEdition)
          throw validationError(
            `The document record requires edition ${resolution.requiredEdition}.`,
            { requiredEdition: resolution.requiredEdition },
          );
        ctx.enrich({ notice: resolution.notice });
        return {
          ...context,
          found: false,
          reason: resolution.reason,
          candidates: resolution.candidates.map(documentSummary),
        };
      }
      const doc = resolution.document;
      const parts = documentParts(db, doc);
      const provisions = input.provisions.map((requested): z.infer<typeof provisionResult> => {
        ctx.signal.throwIfAborted();
        const selected = selectPart(
          parts,
          doc,
          checkCitationPart(parts, doc, resolution.provision, requested),
        );
        if (selected.kind === 'found') {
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
              ? 'Call norlaw_get_document without a part to obtain selectors for the current build.'
              : 'Inspect the source outline with norlaw_get_document to locate the exact provision.',
        };
      });
      return {
        ...context,
        found: true,
        document: documentSummary(doc),
        alternatives: resolution.alternatives.map(documentSummary),
        provisions,
      };
    });
  },
  format: formatResult,
});
