/** @fileoverview Decode source citations without making network requests. @module lookup/parse-document-citation */

import { monthNumber } from '../domain/commencement.js';
import {
  type DocumentBase,
  type DocumentEdition,
  documentBases,
  type PartLocator,
} from '../domain/document.js';
import { normalizeAlias, normalizeRefId } from '../domain/identity.js';
import { incorporatedArticleAddress, parsePartLocator } from './parse-part-locator.js';

const bases = /^(NL|SF|DEL|INS|STV|LTII|LTI)\/(?:lov|forskrift)\/.+$/i;
const dateCodePattern =
  /^(lov|forskrift|for)(?:-|\s+)(\d{4}-\d{2}-\d{2}(?:-\d+)?(?:-[\p{L}][\p{L}\d-]*)?)$/iu;
const lovdataPath =
  /^\/?(?:dokument|eli)\/|^\/(?:lov|forskrift)\/|^\/?(?:(?:NL|SF|DEL|INS|STV|LTII|LTI)\/)?(?:lov|forskrift)\/[^\s/#]+[/#]/i;

export type Citation = (
  | { type: 'record'; key: string }
  | { type: 'dok'; key: string; refId: string; base: DocumentBase; edition: DocumentEdition }
  | { type: 'ref'; key: string }
  | { type: 'journal'; key: string; edition: 'promulgated' }
  | { type: 'alias'; key: string; wholeKey?: string }
  | { type: 'invalid' }
) & {
  provision?: PartLocator | undefined;
  unparsedPart?: string | undefined;
  /** Decoded Lovdata address before label normalization. A leading # denotes a fragment. */
  urlAnchor?: string;
};

function identity(value: string): Citation | undefined {
  const prefix = bases.exec(value)?.[1]?.toUpperCase();
  const base = documentBases.find((name) => name === prefix);
  if (base) {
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
  const marker = value.includes('/') ? markersWithArticle : markers;
  // Check once per whitespace run, at the start of the next token.
  for (const whitespace of value.matchAll(/\s+/gu)) {
    marker.lastIndex = whitespace.index + whitespace[0].length;
    if (marker.test(value)) return whitespace.index;
  }
  return undefined;
}

const markers =
  /§|kap(?:ittel|\.)?\s|kap\d+[a-zæøå]?(?=$|[\s,;/:.])|art(?:ikkel|\.)\s|(?:del|vedlegg)\s*(?:[ivxlcdm]+|\d+(?:\s*[a-zæøå])?)(?=$|[\s,;/:.])/iuy;
const markersWithArticle = new RegExp(
  `${markers.source}|${incorporatedArticleAddress.source}(?:[a-z](?![\\p{L}\\p{N}]))?(?=$|[\\s_])`,
  'iuy',
);
const inlineArticle = new RegExp(`^${incorporatedArticleAddress.source}`, 'iu');
/**
 * A royal resolution (res., kgl.res., kongelig resolusjon) is cited by the regulation it made.
 * A comma ends the citation only where the part follows (`nr. 62, § 14-9`), never inside a list.
 */
const datedCitation =
  /^(lov|forskrift|(?:kgl\.?\s*|kongelig\s+)?res(?:olusjon|\.)?)\s+(?:av\s+)?(\d{1,2})\.?\s+(\p{L}+\.?)\s+(\d{4})(?:\s+nr\.?\s*(\d+))?(?:,?\s*$|\s|:)/iu;

/** Parse supported Lovdata source URLs, published IDs, date citations and exact aliases. */
export function parseDocumentCitation(source: string): Citation {
  const textInput = source.trim().normalize('NFC');
  const value = /^(?:www\.)?lovdata\.no(?=\/|#|$)/i.test(textInput)
    ? `https://${textInput}`
    : textInput;
  if (value.startsWith('norlaw:')) return { type: 'record', key: value };

  const pathLike = lovdataPath.test(value);
  if (pathLike || /^https?:|^\/\/|^(?:[\w-]+\.)+[\w-]+\//i.test(value)) {
    if (!pathLike && !/^https:\/\/(?:www\.)?lovdata\.no(?:\/|#|$)/i.test(value)) {
      return { type: 'invalid' };
    }
    try {
      const url = new URL(
        pathLike && !value.startsWith('/') ? `/${value}` : value,
        'https://lovdata.no',
      );
      const path = decodeURIComponent(url.pathname).replace(/^\/(?:dokument\/)?|\/$/gi, '');
      const eli = /^eli\/(lov|forskrift)\/(\d{4})\/(\d{2})\/(\d{2})(?:\/(\d+))?(?:\/(.+))?$/i.exec(
        path,
      );
      const short = /^((?:(?:NL|SF|DEL|INS|STV|LTII|LTI)\/)?(?:lov|forskrift)\/[^/]+)\/(.+)$/i.exec(
        path,
      );
      const citation = identity(
        eli
          ? `${eli[1]}/${eli[2]}-${eli[3]}-${eli[4]}${eli[5] && !/^0+$/.test(eli[5]) ? `-${eli[5]}` : ''}`
          : (short?.[1] ?? path),
      );
      if (!citation || citation.type === 'invalid') return { type: 'invalid' };
      const anchor =
        url.hash.length > 1 ? decodeURIComponent(url.hash.slice(1)) : (eli?.[6] ?? short?.[2]);
      if (anchor) {
        citation.urlAnchor = url.hash.length > 1 ? `#${anchor}` : anchor;
        citation.provision = parsePartLocator(anchor) ?? { label: anchor, elementId: anchor };
      }
      return citation;
    } catch {
      return { type: 'invalid' };
    }
  }

  let separator = value.indexOf('-§');
  if (separator < 0 && /^(?:lov|forskrift|for)(?:-|\s+)/i.test(value)) {
    // Before the first slash, the final dash is the only possible inline article boundary.
    const slash = value.indexOf('/');
    if (slash >= 0) {
      const dash = value.lastIndexOf('-', slash);
      if (inlineArticle.test(value.slice(dash + 1))) separator = dash;
    }
  }
  const inline = separator >= 0 && dateCodePattern.test(value.slice(0, separator));
  const section = inline ? separator : provisionStart(value);
  const text = section === undefined ? value : value.slice(0, section);
  const part =
    section === undefined ? undefined : value.slice(inline ? section + 1 : section).trim();
  const provision = part && parsePartLocator(part);
  const locator = provision ? { provision } : part ? { unparsedPart: part } : {};
  const direct = identity(text);
  if (direct) return { ...direct, ...locator };
  const dateCode = dateCodePattern.exec(text);
  if (dateCode) {
    const key = normalizeRefId(
      (dateCode[1]?.toUpperCase() === 'LOV' ? 'lov/' : 'forskrift/') + dateCode[2],
    );
    return key ? { type: 'ref', key, ...locator } : { type: 'invalid' };
  }
  if (/^\d{4}-\d{4}$/.test(text))
    return { type: 'journal', key: text, edition: 'promulgated', ...locator };
  const long = datedCitation.exec(text);
  if (long) {
    const month = long[3] && monthNumber(long[3]);
    const remainder = text.slice(long[0].length).trimStart();
    // A dangling nr (no number, or one run into letters) is a malformed number, never a title tail.
    if (!month || (!long[5] && /^nr(?!\p{L})/iu.test(remainder))) return { type: 'invalid' };
    const kind = long[1]?.toLowerCase() === 'lov' ? 'lov' : 'forskrift';
    const key = normalizeRefId(
      `${kind}/${long[4]}-${String(month).padStart(2, '0')}-${long[2]?.padStart(2, '0')}${long[5] ? `-${long[5]}` : ''}`,
    );
    return key ? { type: 'ref', key, ...locator } : { type: 'invalid' };
  }
  const key = normalizeAlias(text);
  if (!key) return { type: 'invalid' };
  // Published titles can contain the same part markers as citations.
  const wholeKey = part && normalizeAlias(value);
  return { type: 'alias', key, ...locator, ...(wholeKey && wholeKey !== key && { wholeKey }) };
}
