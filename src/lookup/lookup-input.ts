/** @fileoverview Shared exact legislation lookup arguments, read-target resolution and document-miss payload. @module lookup/lookup-input */
import { z } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import type { DocumentEdition } from '../domain/document.js';
import { languageTag } from '../domain/identity.js';
import type { Freshness } from '../mirror/legislation-mirror.js';
import { resultContext } from '../shared/result.js';
import { editionSchema, summarySchema } from './document-row.js';
import { parseDocumentCitation } from './parse-document-citation.js';
import { citationFamilies, citationFreshness, resolveDocument } from './resolve-document.js';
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
        .refine(
          (value) => languageTag(value) !== undefined,
          'Use a BCP 47 language tag such as nb, nn or nb-NO.',
        )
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

/**
 * Resolve the single document an exact read targets, with coverage for the packages it needs.
 * Throws a validation error when the citation or record pins an edition other than the requested one.
 */
export function resolveReadTarget(
  db: SqliteHandle,
  freshness: Freshness,
  input: {
    document: string;
    edition?: DocumentEdition | undefined;
    language?: string | undefined;
  },
) {
  const citation = parseDocumentCitation(input.document);
  if ('edition' in citation && input.edition && citation.edition !== input.edition) {
    throw validationError(`The document citation requires edition ${citation.edition}.`, {
      reason: 'edition_mismatch',
      requiredEdition: citation.edition,
    });
  }
  const context = resultContext(
    citationFreshness(freshness, citation),
    citationFamilies(citation, input.edition),
    'complete',
  );
  const resolution = resolveDocument(db, citation, input);
  if (!resolution.found && resolution.requiredEdition) {
    throw validationError(`The document record requires edition ${resolution.requiredEdition}.`, {
      reason: 'edition_mismatch',
      requiredEdition: resolution.requiredEdition,
    });
  }
  const embedded =
    resolution.found && resolution.provision
      ? {
          locator: resolution.provision,
          urlAnchor: citation.urlAnchor,
          text: citation.urlAnchor ?? input.document,
        }
      : undefined;
  return { context, resolution, embedded };
}

/** Source paths are only valid with an opaque ID for the exact source record. */
export function validateSourceSelector(document: string, selector: ExactSelector): void {
  if (typeof selector !== 'string' && 'sourcePath' in selector && !document.startsWith('norlaw:')) {
    throw validationError('Use the returned recordId as document when selecting a source path.', {
      reason: 'source_record_required',
    });
  }
}
