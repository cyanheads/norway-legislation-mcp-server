/**
 * @fileoverview Free-text commencement evidence from Lovdata.
 * @module domain/commencement
 */

import type { Commencement, DocumentStatus } from './document.js';
import { isoDate } from './identity.js';

/** Norwegian month names in calendar order. */
const months =
  'januar februar mars april mai juni juli august september oktober november desember'.split(' ');
/** Every month spelling Lovdata prints in dated citations: the full names, then its abbreviations. */
const monthTokens = new Map<string, number>([
  ...months.map((name, index) => [name, index + 1] as const),
  ['jan', 1],
  ['feb', 2],
  ['apr', 4],
  ['aug', 8],
  ['sep', 9],
  ['sept', 9],
  ['okt', 10],
  ['nov', 11],
  ['des', 12],
]);
const datePattern = `\\d{4}-\\d{2}-\\d{2}|\\d{1,2}\\.?\\s+(?:${[...monthTokens.keys()].join('|')})\\.?\\s+\\d{4}`;
/** Global patterns are safe to share: `matchAll` clones and `replace` resets `lastIndex`. */
const dateMatches = new RegExp(`(?<![\\d-])(?:${datePattern})(?![\\d-])`, 'giu');
const dateTokens = new RegExp(datePattern, 'giu');
const rangePattern = new RegExp(
  `^\\s*(?:fra\\s+)?(${datePattern})\\s*(?:[–—-]|til)\\s*(${datePattern})\\s*$`,
  'iu',
);
const flags = {
  king_decides: /\bkongen\s+(?:bestemmer|fastset(?:t)?|fastsetter)\b/iu,
  ministry_decides: /\bdepartementet\s+(?:bestemmer|fastset(?:t)?|fastsetter)\b/iu,
  not_in_force: /\b(?:ikke|ikkje)\s+i\s+kraft\b/iu,
};

/** Calendar month (1–12) of one printed month token by exact match: any case, optional trailing period. */
export function monthNumber(token: string): number | undefined {
  const name = token.toLowerCase();
  return monthTokens.get(name.endsWith('.') ? name.slice(0, -1) : name);
}

/** Finds the first supported, valid calendar date in a source string. */
export function extractDate(raw: string): string | undefined {
  for (const [value] of raw.matchAll(dateMatches)) {
    const iso = isoDate(value);
    if (iso) return iso;
    const [, day, name, year] = /^(\d{1,2})\.?\s+(\p{L}+)\.?\s+(\d{4})$/iu.exec(value) ?? [];
    const month = name && monthNumber(name);
    if (!day || !month || !year) continue;
    const result = isoDate(`${year}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}`);
    if (result) return result;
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
    for (const [match] of clause.matchAll(dateMatches)) {
      const date = extractDate(match);
      if (date) dates.add(date);
    }
    let remainder = clause.replace(dateTokens, '');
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

/** Compare published dates with the civil date of the archive build. */
export function sourceBuildDay(lastModified: string): string {
  return osloDay.format(new Date(lastModified));
}

/** Derives commencement at the source build's Oslo calendar day. */
export function deriveStatus(
  evidence: Pick<Commencement, 'qualifiers' | 'flags'> & { raw?: string | undefined },
  day: string,
  hasFuture: boolean,
): DocumentStatus {
  const independent = parseCommencement(
    evidence.raw
      ?.split(/[,;\n]+/u)
      .map((part) => part.trim())
      .filter(
        (part) => !evidence.qualifiers.includes(part) || parseCommencement(part).ranges.length > 0,
      )
      .join(', '),
  );
  const commenced = independent.dates.some((date) => date <= day);
  const pending =
    evidence.flags.length > 0 || hasFuture || independent.dates.some((date) => date > day);
  if (commenced) return pending ? 'partly_pending' : 'in_force';
  return pending ? 'not_in_force' : 'unknown';
}

const refIdDatePattern =
  /^(lov|forskrift)\/(\d{4})-(\d{2})-(\d{2})(?:-(\d+))?(?:-[\p{L}][\p{L}\d-]*)?$/iu;

/** Points callers to Norsk Lovtidend commencement announcements when the King or a ministry sets the date. */
export function commencementResolutionNotice(
  refId: string,
  commencement: Pick<Commencement, 'flags'>,
): string | undefined {
  if (
    !commencement.flags.includes('king_decides') &&
    !commencement.flags.includes('ministry_decides')
  ) {
    return undefined;
  }
  const [, kind, year, monthIndex, day, number] = refIdDatePattern.exec(refId) ?? [];
  const month = monthIndex ? months[Number(monthIndex) - 1] : undefined;
  if (!kind || !year || !month || !day) return undefined;
  const query = `ikraft* ${kind.toLowerCase()} ${Number(day)}. ${month} ${year}${number ? ` nr. ${number}` : ''}`;
  return `Commencement is set by separate resolution. Call norlaw_search_documents with edition "promulgated" and query "${query}" to find the commencement announcement.`;
}
