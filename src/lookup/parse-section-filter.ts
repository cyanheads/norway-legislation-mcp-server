/** @fileoverview Whole-part keys for legal-basis and amendment filters. @module lookup/parse-section-filter */
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { normalizePartLabel } from '../domain/identity.js';
import { parsePartLocator } from './parse-part-locator.js';

/** Match both source spellings of a numbered section while rejecting subdivision filters. */
export function parseSectionFilter(value: string): string[] {
  const locator = parsePartLocator(value);
  if (
    locator?.tail?.length ||
    locator?.chapterPath?.length ||
    /[\s/](?:ledd|bokstav|setning|nr\.?|nummer)[\s/]+[^\s/]|[\s/](?:punktum|pkt\.?)(?=$|[\s/])/iu.test(
      value,
    )
  ) {
    throw validationError('The section filter accepts one whole section or authored part label.', {
      reason: 'invalid_section_filter',
      recovery: { hint: 'Supply only the section label, such as § 4 or 14-9.' },
    });
  }
  const normalized = normalizePartLabel(value);
  const numeric = /^§?(\d+[a-zæøå]?(?:[-—]\d+[a-zæøå]?)*)$/u.exec(normalized);
  const bare = numeric?.[1]?.replaceAll('—', '-');
  return bare ? [`§${bare}`, bare] : [normalized];
}
