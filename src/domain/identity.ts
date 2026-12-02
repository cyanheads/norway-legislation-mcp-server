/**
 * @fileoverview Shared normalization of Lovdata identities and lookup keys.
 * @module domain/identity
 */

/** Validates a calendar date without letting JavaScript roll it into the next month. */
export function isoDate(value: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
    ? value
    : undefined;
}

/** Normalizes an authored logical refID without discarding identity suffixes. */
export function normalizeRefId(source: string): string | undefined {
  const match = /^(lov|forskrift)\/(\d{4}-\d{2}-\d{2})(?:-(\d+))?(-[\p{L}][\p{L}\d-]*)?$/iu.exec(
    source.trim().normalize('NFC'),
  );
  if (!match?.[2] || !isoDate(match[2])) return undefined;
  const [base, date, sequence, suffix] = match.slice(1);
  return `${base?.toLowerCase()}/${date}${sequence === undefined ? '' : `-${sequence.replace(/^0+(?=\d)/, '')}`}${suffix?.toLowerCase() ?? ''}`;
}

/** Normalizes equivalent printed spellings while retaining instrument prefixes. */
export function normalizePartLabel(label: string): string {
  return label
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/^kap(?:ittel|\.)?\s*/u, 'kap')
    .replace(/^art(?:ikkel|icle|\.)?\s*(?=\d)/u, 'a')
    .replace(/[‐‑–]/gu, '-')
    .replace(/\s+/gu, '')
    .replace(/\.$/u, '')
    .replace(
      /^(kap|del|vedlegg)([ivxlcdm]+)$/u,
      (_, prefix: string, number: string) => `${prefix}${number.toUpperCase()}`,
    );
}

/** Validates and normalizes BCP 47 tags while leaving malformed evidence sparse. */
export function languageTag(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    return Intl.getCanonicalLocales(value)[0];
  } catch {
    return undefined;
  }
}

/** Folds Norwegian letters for metadata aliases only. */
export function normalizeAlias(value: string): string {
  return value
    .normalize('NFC')
    .toLowerCase()
    .replaceAll('æ', 'ae')
    .replaceAll('ø', 'o')
    .replaceAll('å', 'a')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
