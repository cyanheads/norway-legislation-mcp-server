/** @fileoverview Shared exact legislation lookup arguments and document-miss payload. @module lookup/lookup-input */
import { z } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { editionSchema, summarySchema } from './document-row.js';
import type { ExactSelector } from './select-part.js';

export const documentInput = {
  document: z
    .string()
    .trim()
    .min(1)
    .describe(
      'Returned recordId, Lovdata URL, dokID, refID, date code, journal number, or exact title or alias.',
    ),
  language: z
    .union([
      z.literal(''),
      z
        .string()
        .refine((value) => {
          try {
            return Intl.getCanonicalLocales(value).length === 1;
          } catch {
            return false;
          }
        })
        .describe('Published language as a BCP 47 tag.'),
    ])
    .optional()
    .describe(
      'Select the explicitly published language. Grunnloven defaults to Bokmål when unpinned.',
    ),
  edition: editionSchema
    .optional()
    .describe(
      'Select consolidated text or a promulgated gazette record. Omit to infer the edition from the citation.',
    ),
};

export const missFields = {
  reason: z
    .enum(['not_found', 'ambiguous', 'language_unavailable', 'edition_unavailable'])
    .optional()
    .describe('Reason a document could not be selected.'),
  candidates: z
    .array(summarySchema)
    .optional()
    .describe('Matching records when disambiguation is required.'),
};

/** Source paths are only valid with an opaque ID for the exact source record. */
export function validateSourceSelector(document: string, selector: ExactSelector): void {
  if (typeof selector !== 'string' && 'sourcePath' in selector && !document.startsWith('norlaw:')) {
    throw validationError('Use the returned recordId as document when selecting a source path.');
  }
}
