/** @fileoverview Retrieve Norwegian legislation metadata, outline or selected text. @module mcp-server/tools/definitions/get-document.tool */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, validationError } from '@cyanheads/mcp-ts-core/errors';
import { documentMetadata, documentSummary, summarySchema } from '../../../lookup/document-row.js';
import { documentPartSchema, documentView, viewFields } from '../../../lookup/document-view.js';
import { documentInput, missFields, validateSourceSelector } from '../../../lookup/lookup-input.js';
import { parseDocumentCitation } from '../../../lookup/parse-document-citation.js';
import { commencementSchema, linkSchema } from '../../../lookup/part-schema.js';
import {
  citationFamilies,
  citationFreshness,
  resolveDocument,
} from '../../../lookup/resolve-document.js';
import { documentParts } from '../../../lookup/select-part.js';
import { withMirrorSnapshot } from '../../../mirror/legislation-mirror.js';
import { formatResult, resultContext, resultFields } from '../../../shared/result.js';

/** Return the metadata and source-ordered structure of one resolved document. */
export const getDocument = tool('norlaw_get_document', {
  title: 'Get Norwegian legislation document',
  description:
    'Resolve one Norwegian instrument and read its metadata and source outline, or select a subsection or sibling range for complete Markdown up to 64 KiB. Larger selections return an outline with build-bound locators. Use norlaw_get_provision with the returned recordId and whole locator (sourcePath and build) for an oversized node.',
  annotations: { readOnlyHint: true },
  input: z.strictObject({
    ...documentInput,
    part: documentPartSchema
      .optional()
      .describe(
        'A section, group, build-bound locator (sourcePath and build), or inclusive sibling section range. Omit for the whole document outline.',
      ),
  }),
  output: z.object({
    ...resultFields,
    found: z.boolean().describe('Whether the document was resolved.'),
    document: summarySchema.optional().describe('Exact document and source build selected.'),
    alternatives: z
      .array(summarySchema)
      .optional()
      .describe('Other exact matches and published counterparts.'),
    ministry: z.string().optional().describe('Published ministry responsible for the instrument.'),
    subunit: z.string().optional().describe('Published ministry subunit.'),
    legalAreas: z
      .array(
        z
          .strictObject({
            code: z.string().describe('Authored legal area code.'),
            name: z.string().optional().describe('Published area name.'),
          })
          .describe('One published legal area.'),
      )
      .optional()
      .describe('Legal areas assigned in the source.'),
    commencement: commencementSchema.optional().describe('Parsed commencement evidence.'),
    promulgationDate: z.string().optional().describe('Observed gazette promulgation date.'),
    journalNumber: z
      .string()
      .optional()
      .describe('Published gazette journal number with source padding.'),
    legalBasis: z.array(linkSchema).optional().describe('Instruments cited as legal basis.'),
    amendedDocuments: z
      .array(z.string())
      .optional()
      .describe('Normalized affected instrument references in published amendment evidence.'),
    celex: z.array(z.string()).optional().describe('CELEX identifiers linked by the source.'),
    legislativeHistory: z
      .array(z.string())
      .optional()
      .describe('Published Norwegian legislative history references.'),
    appliesTo: z.string().optional().describe('Area of application supplied by the source.'),
    gazetteNotes: z
      .array(
        z
          .strictObject({
            subtype: z.string().describe('Source gazette note type.'),
            markdown: z.string().describe('Complete published gazette note.'),
          })
          .describe('One standalone gazette note.'),
      )
      .optional()
      .describe('Published gazette notes annotating the record.'),
    statusBasis: z
      .enum(['announcement_commencement', 'consolidated_commencement'])
      .optional()
      .describe('Publication context of the commencement evidence.'),
    withdrawn: z.literal(true).optional().describe('Explicit withdrawal evidence is present.'),
    ...viewFields,
    ...missFields,
  }),
  enrichment: {
    notice: z.string().optional().describe('Guidance for unresolved or oversized selections.'),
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
    const { document, part, edition } = input;
    if (part !== undefined && !(typeof part === 'object' && 'from' in part))
      validateSourceSelector(document, part);
    return withMirrorSnapshot((db, freshness) => {
      const citation = parseDocumentCitation(document);
      if ('edition' in citation && edition && citation.edition !== edition) {
        throw validationError(`The document citation requires edition ${citation.edition}.`, {
          requiredEdition: citation.edition,
        });
      }
      const context = resultContext(
        citationFreshness(freshness, citation),
        citationFamilies(citation, edition),
        'complete',
      );
      const resolution = resolveDocument(db, document, input);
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
      const row = resolution.document;
      const doc = documentMetadata(row);
      const { notice, ...view } = documentView(
        db,
        row,
        documentParts(db, row),
        part,
        resolution.provision,
      );
      if (notice) ctx.enrich({ notice });
      return {
        ...context,
        found: true,
        document: documentSummary(row),
        alternatives: resolution.alternatives.map(documentSummary),
        ...(doc.ministry !== undefined && { ministry: doc.ministry }),
        ...(doc.subunit !== undefined && { subunit: doc.subunit }),
        legalAreas: doc.legalAreas,
        commencement: doc.commencement,
        ...(doc.promulgationDate !== undefined && { promulgationDate: doc.promulgationDate }),
        ...(doc.journalNumber !== undefined && { journalNumber: doc.journalNumber }),
        legalBasis: doc.basis,
        amendedDocuments: [
          ...new Set(
            doc.amendments
              .filter(
                (note) => note.amendingRefId === doc.refId && note.affectedRefId !== doc.refId,
              )
              .map((note) => note.affectedRefId),
          ),
        ],
        celex: doc.celex,
        legislativeHistory: doc.legislativeHistory,
        ...(doc.appliesTo !== undefined && { appliesTo: doc.appliesTo }),
        gazetteNotes: doc.gazetteNotes,
        statusBasis:
          doc.edition === 'promulgated'
            ? ('announcement_commencement' as const)
            : ('consolidated_commencement' as const),
        ...(doc.withdrawn && { withdrawn: true as const }),
        ...view,
      };
    });
  },
  format: formatResult,
});
