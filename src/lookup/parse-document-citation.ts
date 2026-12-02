/** @fileoverview Decode source citations without making network requests. @module lookup/parse-document-citation */

import type { DocumentBase, DocumentEdition, PartLocator } from '../domain/document.js';
import { normalizeAlias, normalizeRefId } from '../domain/identity.js';
import { parsePartLocator } from './parse-part-locator.js';

const bases = /^(NL|SF|DEL|INS|STV|LTII|LTI)\/(?:lov|forskrift)\/.+$/i;
const months = [
  'januar',
  'februar',
  'mars',
  'april',
  'mai',
  'juni',
  'juli',
  'august',
  'september',
  'oktober',
  'november',
  'desember',
];

export type Citation = (
  | { type: 'record'; key: string }
  | { type: 'dok'; key: string; refId: string; base: DocumentBase; edition: DocumentEdition }
  | { type: 'ref'; key: string }
  | { type: 'journal'; key: string; edition: 'promulgated' }
  | { type: 'alias'; key: string }
  | { type: 'invalid' }
) & { provision?: PartLocator | undefined };

function identity(value: string): Citation | undefined {
  const base = bases.exec(value)?.[1]?.toUpperCase();
  if (
    base === 'NL' ||
    base === 'SF' ||
    base === 'DEL' ||
    base === 'INS' ||
    base === 'STV' ||
    base === 'LTI' ||
    base === 'LTII'
  ) {
    const refId = normalizeRefId(value.slice(base.length + 1));
    return refId
      ? {
          type: 'dok',
          key: `${base.toLowerCase()}/${refId}`,
          refId,
          base,
          edition: base === 'LTI' || base === 'LTII' ? 'promulgated' : 'consolidated',
        }
      : { type: 'invalid' };
  }
  if (/^(?:lov|forskrift)\//i.test(value)) {
    const key = normalizeRefId(value);
    return key ? { type: 'ref', key } : { type: 'invalid' };
  }
  return undefined;
}

function provisionStart(value: string): number | undefined {
  const marker =
    /§|kap(?:ittel|\.)?\s|art(?:ikkel|\.)\s|(?:del|vedlegg)\s*(?:[ivxlcdm]+|\d+)(?=$|[\s,;/:.])/iuy;
  // Check once per whitespace run, at the start of the next token.
  for (const whitespace of value.matchAll(/\s+/gu)) {
    marker.lastIndex = whitespace.index + whitespace[0].length;
    if (marker.test(value)) return whitespace.index;
  }
  return undefined;
}

/** Parse supported Lovdata source URLs, published IDs, date citations and exact aliases. */
export function parseDocumentCitation(source: string): Citation {
  const value = source.trim().normalize('NFC');
  if (value.startsWith('norlaw:')) return { type: 'record', key: value };

  const rooted = /^\/(?:dokument|eli|lov|forskrift)\//i.test(value);
  if (rooted || /^https?:|^\/\//i.test(value)) {
    if (!rooted && !/^https:\/\/(?:www\.)?lovdata\.no(?:\/|#|$)/i.test(value)) {
      return { type: 'invalid' };
    }
    try {
      const url = new URL(value, 'https://lovdata.no');
      const path = decodeURIComponent(url.pathname).replace(/^\/(?:dokument\/)?|\/$/gi, '');
      const eli = /^eli\/(lov|forskrift)\/(\d{4})\/(\d{2})\/(\d{2})(?:\/(\d+))?$/i.exec(path);
      const short = /^((?:(?:NL|SF|DEL|INS|STV|LTII|LTI)\/)?(?:lov|forskrift)\/[^/]+)\/(.+)$/i.exec(
        path,
      );
      const citation = identity(
        eli ? `${eli[1]}/${eli.slice(2, eli[5] ? 6 : 5).join('-')}` : (short?.[1] ?? path),
      );
      if (!citation) return { type: 'invalid' };
      const anchor = url.hash.length > 1 ? decodeURIComponent(url.hash.slice(1)) : short?.[2];
      if (anchor) {
        citation.provision = parsePartLocator(anchor) ?? { label: anchor, elementId: anchor };
      }
      return citation;
    } catch {
      return { type: 'invalid' };
    }
  }

  const section = provisionStart(value);
  const text = section === undefined ? value : value.slice(0, section);
  const provision = section === undefined ? undefined : parsePartLocator(value.slice(section));
  if (section !== undefined && !provision) return { type: 'invalid' };
  const direct = identity(text);
  if (direct) return { ...direct, provision };
  const dateCode = /^(LOV|FOR)-(\d{4}-\d{2}-\d{2}(?:-\d+)?(?:-[\p{L}][\p{L}\d-]*)?)$/iu.exec(text);
  if (dateCode) {
    const key = normalizeRefId(
      (dateCode[1]?.toUpperCase() === 'LOV' ? 'lov/' : 'forskrift/') + dateCode[2],
    );
    return key ? { type: 'ref', key, provision } : { type: 'invalid' };
  }
  if (/^\d{4}-\d{4}$/.test(text))
    return { type: 'journal', key: text, edition: 'promulgated', provision };
  const long =
    /^(lov|forskrift)\s+(\d{1,2})\.?\s+([\p{L}]+)\s+(\d{4})(?:\s+nr\.\s*(\d+))?(?:$|\s|:)/iu.exec(
      text,
    );
  if (long) {
    const month = months.indexOf(long[3]?.toLowerCase() ?? '') + 1;
    const remainder = text.slice(long[0].length).trimStart();
    if (!month || (!long[5] && /^nr\b/i.test(remainder))) return { type: 'invalid' };
    const key = normalizeRefId(
      `${long[1]}/${long[4]}-${String(month).padStart(2, '0')}-${long[2]?.padStart(2, '0')}${long[5] ? `-${long[5]}` : ''}`,
    );
    return key ? { type: 'ref', key, provision } : { type: 'invalid' };
  }
  const key = normalizeAlias(text);
  return key ? { type: 'alias', key, provision } : { type: 'invalid' };
}
