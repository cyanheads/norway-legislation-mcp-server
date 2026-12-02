/**
 * @fileoverview Free-text commencement evidence from Lovdata.
 * @module domain/commencement
 */

import type { Commencement, DocumentStatus } from './document.js';
import { isoDate } from './identity.js';

const months =
  'januar februar mars april mai juni juli august september oktober november desember'.split(' ');
const datePattern = `\\d{4}-\\d{2}-\\d{2}|\\d{1,2}\\.?\\s+(?:${months.join('|')}|jan|feb|apr|aug|sep|sept|okt|nov|des)\\.?\\s+\\d{4}`;
const flags = {
  king_decides: /\bkongen\s+(?:bestemmer|fastset(?:t)?|fastsetter)\b/iu,
  ministry_decides: /\bdepartementet\s+(?:bestemmer|fastset(?:t)?|fastsetter)\b/iu,
  not_in_force: /\b(?:ikke|ikkje)\s+i\s+kraft\b/iu,
};

/** Finds the first supported, valid calendar date in a source string. */
export function extractDate(raw: string): string | undefined {
  for (const match of raw.matchAll(new RegExp(`(?<![\\d-])(?:${datePattern})(?![\\d-])`, 'giu'))) {
    const value = match[0];
    const iso = isoDate(value);
    if (iso) return iso;
    const named = /^(\d{1,2})\.?\s+(\p{L}+)\.?\s+(\d{4})$/iu.exec(value);
    if (!named?.[1] || !named[2] || !named[3]) continue;
    const month = months.findIndex((name) => name.startsWith(named[2]?.toLowerCase() ?? ''));
    if (month !== -1) {
      const result = isoDate(
        `${named[3]}-${String(month + 1).padStart(2, '0')}-${named[1].padStart(2, '0')}`,
      );
      if (result) return result;
    }
  }
  return undefined;
}

/** Preserves both parsed commencement dates and conditions the date alone cannot express. */
export function parseCommencement(raw?: string): Commencement {
  const result: Commencement = {
    ...(raw && { raw }),
    dates: [],
    flags: [],
    qualifiers: [],
    ranges: [],
  };
  if (!raw) return result;
  const dates = new Set<string>();
  const rangePattern = new RegExp(
    `^\\s*(?:fra\\s+)?(${datePattern})\\s*(?:[–—-]|til)\\s*(${datePattern})\\s*$`,
    'iu',
  );
  for (const clause of raw
    .split(/[,;\n]+/u)
    .map((part) => part.trim())
    .filter(Boolean)) {
    const range = rangePattern.exec(clause);
    const from = range?.[1] && extractDate(range[1]);
    const to = range?.[2] && extractDate(range[2]);
    if (from && to) {
      result.ranges.push({ from, to });
      result.qualifiers.push(clause);
      dates.add(from);
      continue;
    }
    const matches = [
      ...clause.matchAll(new RegExp(`(?<![\\d-])(?:${datePattern})(?![\\d-])`, 'giu')),
    ];
    for (const match of matches) {
      const date = extractDate(match[0]);
      if (date) dates.add(date);
    }
    let remainder = clause.replace(new RegExp(datePattern, 'giu'), '');
    for (const [flag, pattern] of Object.entries(flags)) {
      if (!pattern.test(clause)) continue;
      if (!result.flags.includes(flag)) result.flags.push(flag);
      remainder = remainder.replace(pattern, '');
    }
    if (remainder.replace(/\b(?:fra|frå|og|samt|i kraft)\b|[.\s]/giu, ''))
      result.qualifiers.push(clause);
  }
  result.dates = [...dates];
  return result;
}

const osloDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Oslo', dateStyle: 'short' });

/** Derives commencement at the source build's Oslo calendar day. */
export function deriveStatus(
  evidence: Commencement,
  lastModified: string,
  hasFuture: boolean,
): DocumentStatus {
  const today = osloDay.format(new Date(lastModified));
  const independent = parseCommencement(
    evidence.raw
      ?.split(/[,;\n]+/u)
      .map((part) => part.trim())
      .filter(
        (part) => !evidence.qualifiers.includes(part) || parseCommencement(part).ranges.length > 0,
      )
      .join(', '),
  );
  const commenced = independent.dates.some((date) => date <= today);
  const pending =
    evidence.flags.length > 0 || hasFuture || independent.dates.some((date) => date > today);
  if (commenced) return pending ? 'partly_pending' : 'in_force';
  return pending ? 'not_in_force' : 'unknown';
}
