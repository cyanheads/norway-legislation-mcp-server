/**
 * @fileoverview Lovdata HTML traversal and safe source-link decoding.
 * @module domain/source-html
 */

import type { DefaultTreeAdapterTypes } from 'parse5';
import type { SourceLink } from './document.js';
import { normalizePartLabel, normalizeRefId } from './identity.js';

export type Element = DefaultTreeAdapterTypes.Element;
export type Node = DefaultTreeAdapterTypes.ChildNode;
export type Parent = DefaultTreeAdapterTypes.ParentNode;

/** Reads a parse5 HTML attribute (HTML5 lowercases source attribute names). */
export function attr(node: Element, name: string): string | undefined {
  return node.attrs.find((entry) => entry.name === name)?.value;
}

/** Checks one exact HTML class token. */
export function hasClass(node: Element, name: string): boolean {
  return attr(node, 'class')?.split(/\s+/u).includes(name) ?? false;
}

/** Walks elements in authored DOM order while ignoring page chrome. */
export function* elements(parent: Parent): Generator<Element> {
  for (const node of parent.childNodes) {
    if (!('tagName' in node) || excluded(node)) continue;
    yield node;
    yield* elements(node);
  }
}

/** Prevents coercing markup or chrome into legislative text. */
export function excluded(node: Element): boolean {
  return /^(?:script|style|template|nav|iframe|object)$/u.test(node.tagName);
}

/** Gets decoded source text, with HTML whitespace collapsed. */
export function sourceText(node: Node | Parent | Node[]): string {
  function visit(child: Node | Parent): string {
    if ('value' in child) return child.value;
    if ('tagName' in child && excluded(child)) return '';
    if ('tagName' in child && child.tagName === 'br') return '\n';
    if (!('childNodes' in child)) return '';
    const text = child.childNodes.map(visit).join('');
    return 'tagName' in child &&
      /^(?:li|ul|ol|p|article|div|tr|td|th|section|h[1-6])$/u.test(child.tagName)
      ? ` ${text} `
      : text;
  }
  return (Array.isArray(node) ? node.map(visit).join('') : visit(node))
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Resolves safe URLs using the fixed Lovdata origin instead of upstream base tags. */
export function safeUrl(raw: string, base = 'https://lovdata.no/'): string | undefined {
  try {
    const url = new URL(raw, base);
    if (/^(?:https?:|mailto:)$/u.test(url.protocol) && !url.username && !url.password)
      return url.href;
  } catch {
    return undefined;
  }
  return undefined;
}

/** Maps a published data-lovdata-URL to its base-qualified URL. */
export function publishedUrl(raw: string): string | undefined {
  const path = raw.trim().replace(/^\//u, '');
  const url = safeUrl(
    /^(?:NL|SF|DEL|INS|STV|LTI|LTII)\//iu.test(path) ? `/dokument/${path}` : path,
  );
  return url && /^https:\/\/(?:www\.)?lovdata\.no\//u.test(url) ? url : undefined;
}

/** Extracts logical document and part identity from rooted Lovdata link paths. */
export function identifyLink(
  url: string,
): { refId: string; section?: string; partPath?: string } | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.origin !== 'https://lovdata.no' && parsed.origin !== 'https://www.lovdata.no')
      return undefined;
    const path = decodeURIComponent(parsed.pathname);
    const fragment = decodeURIComponent(parsed.hash.slice(1));
    const eli = /^\/eli\/(lov|forskrift)\/(\d{4})\/(\d{2})\/(\d{2})(?:\/(\d+))?\/?$/iu.exec(path);
    if (eli) {
      const refId = normalizeRefId(
        `${eli[1]}/${eli[2]}-${eli[3]}-${eli[4]}${eli[5] && eli[5] !== '0' ? `-${eli[5]}` : ''}`,
      );
      return refId ? { refId } : undefined;
    }
    const target =
      /^\/(?:(?:dokument\/)?(?:NL|SF|DEL|INS|STV|LTI|LTII)\/)?((?:lov|forskrift)\/[^/]+)(?:\/(.+))?$/iu.exec(
        path.replace(/\/$/u, ''),
      );
    if (!target?.[1]) return undefined;
    const refId = normalizeRefId(target[1]);
    if (!refId) return undefined;
    const partPath = fragment.startsWith('§') ? fragment : target[2];
    const section = partPath?.split(/\/(?:ledd|setning|nr|nummer|bokstav)\//iu)[0];
    return {
      refId,
      ...(section && { section: normalizePartLabel(section) }),
      ...(partPath && { partPath }),
    };
  } catch {
    return undefined;
  }
}

/** Keeps source URLs and their structured legislation or CELEX identifiers. */
export function linkOf(node: Element, documentUrl: string): SourceLink | undefined {
  const raw = attr(node, 'href');
  if (!raw) return undefined;
  const url = safeUrl(raw, raw.startsWith('#') ? documentUrl : undefined);
  if (!url) return undefined;
  const identity = identifyLink(url);
  const celex = /^https:\/\/(?:www\.)?lovdata\.no\/eu\/([\w()-]+)(?:[/?#]|$)/iu
    .exec(url)?.[1]
    ?.toUpperCase();
  return {
    text: sourceText(node),
    raw,
    url,
    ...(identity && {
      refId: identity.refId,
      ...(identity.section && { section: identity.section }),
    }),
    ...(celex && { celex }),
  };
}
