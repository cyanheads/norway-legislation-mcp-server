/** @fileoverview Retrieve Norwegian legislation metadata, outline or selected text. @module mcp-server/tools/definitions/get-document.tool */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  documentMetadata,
  documentSummary,
  ministriesSchema,
  statusBasisFor,
  statusBasisSchema,
  summarySchema,
} from '../../../lookup/document-row.js';
import {
  documentPartSchema,
  documentView,
  unparsedPartNotice,
  viewFields,
} from '../../../lookup/document-view.js';
import {
  documentInput,
  missFields,
  resolveReadTarget,
  validateSourceSelector,
} from '../../../lookup/lookup-input.js';
import { commencementSchema, linkSchema } from '../../../lookup/part-schema.js';
import { documentParts } from '../../../lookup/select-part.js';
import { withMirrorSnapshot } from '../../../mirror/legislation-mirror.js';
import { readOnly } from '../../../search/filters.js';
import { formatResult, resultFields } from '../../../shared/result.js';

/** Return the metadata and source-ordered structure of one resolved document. */
export const getDocument = tool('norlaw_get_document', {
  title: 'Get Norwegian legislation document',
  description:
    'Resolve one Norwegian instrument and navigate its groups and provisions. For an exact read with norlaw_get_provision, pair document.recordId with a locator containing the compact row’s sourcePath and document.build. Set outline to full to discover every source node with portable locators. Select a subsection or sibling range for complete Markdown up to 64 KiB. Larger selections include an outline with portable locators.',
  annotations: readOnly,
  input: z.strictObject({
    ...documentInput,
    outline: z
      .enum(['compact', 'full'])
      .default('compact')
      .describe('Without a part, return groups and labelled provisions or every source node.'),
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
    ministries: ministriesSchema,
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
    statusBasis: statusBasisSchema.optional(),
    withdrawn: z.literal(true).optional().describe('Explicit withdrawal evidence is present.'),
    ...viewFields,
    ...missFields,
  }),
  enrichment: {
    notice: z.string().optional().describe('Guidance for unresolved or oversized selections.'),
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
      reason: 'invalid_section_range',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The range bounds are not exact sibling sections.',
      recovery: 'Select two sections from the same enclosing group.',
      thrownBy: 'service',
    },
    {
      reason: 'reversed_section_range',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The first section follows the last section in source order.',
      recovery: 'Swap the section range bounds.',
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
    const { document, part } = input;
    if (part !== undefined && !(typeof part === 'object' && 'from' in part))
      validateSourceSelector(document, part);
    return withMirrorSnapshot((db, freshness) => {
      const { context, resolution } = resolveReadTarget(db, freshness, input);
      if (!resolution.found) {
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
      const { notice, ...view } = resolution.unparsedPart
        ? {
            part: resolution.unparsedPart,
            partReason: 'unparsed' as const,
            notice: unparsedPartNotice,
          }
        : documentView(db, row, documentParts(db, row), part, resolution.provision, input.outline);
      if (notice) ctx.enrich({ notice });
      return {
        ...context,
        found: true,
        document: documentSummary(row),
        alternatives: resolution.alternatives.map(documentSummary),
        ...(doc.ministry !== undefined && { ministry: doc.ministry }),
        ...(doc.ministries !== undefined && { ministries: doc.ministries }),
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
        statusBasis: statusBasisFor(doc.edition),
        ...(doc.withdrawn && { withdrawn: true as const }),
        ...view,
      };
    });
  },
  format: formatResult,
});
