/**
 * @fileoverview Part tree, leaf locators and body amendment evidence.
 * @module domain/read-parts
 */

import { changeNote } from './change-note.js';
import { extractDate, parseCommencement } from './commencement.js';
import type {
  AmendmentEvidence,
  DocumentPart,
  ParsedDocument,
  PartStep,
  SourceLink,
} from './document.js';
import { languageTag, normalizePartLabel } from './identity.js';
import { markdownRenderer } from './render-markdown.js';
import {
  attr,
  type Element,
  elements,
  excluded,
  hasClass,
  identifyLink,
  linkOf,
  publishedUrl,
  safeUrl,
  sourceText,
} from './source-html.js';

const actions = new Map<string, NonNullable<AmendmentEvidence['action']>>([
  ['data-change-part', 'change'],
  ['data-add-new-part', 'add'],
  ['data-repeal-part', 'repeal'],
  ['data-move-part', 'move'],
]);

function kindOf(element: Element): DocumentPart['kind'] {
  if (element.tagName === 'main') return 'body';
  if (element.tagName === 'section') return 'group';
  if (hasClass(element, 'legalArticle') || hasClass(element, 'futureLegalArticle'))
    return 'provision';
  return 'block';
}

function stepFor(element: Element, ledd: number): PartStep | undefined {
  if (hasClass(element, 'legalP')) return { kind: 'ledd', value: ledd };
  if (hasClass(element, 'numberedLegalP')) {
    const value = Number(
      attr(element, 'data-numerator') ?? attr(element, 'data-name')?.match(/\d+/u)?.[0],
    );
    if (Number.isSafeInteger(value) && value > 0) return { kind: 'nr', value };
  }
  if (element.tagName === 'li') {
    const name = attr(element, 'data-name')?.match(/^[\p{L}\d]+/u)?.[0];
    if (name && /^\p{L}$/u.test(name)) return { kind: 'bokstav', value: name.toLowerCase() };
    const value = Number(name);
    if (Number.isSafeInteger(value) && value > 0) return { kind: 'nr', value };
  }
  return undefined;
}

/** Reads ordered source parts and extracts their attached gazette and amendment evidence. */
export function readParts(
  root: Element,
  outsideNotes: Element[],
  url: string,
  refId: string,
  documentLanguage?: string,
) {
  const parts: DocumentPart[] = [];
  const amendments: AmendmentEvidence[] = [];
  const gazetteNotes: ParsedDocument['gazetteNotes'] = [];
  const render = markdownRenderer(url);
  const markdown = (node: Element) => render([node]);
  const linksCache = new WeakMap<Element, SourceLink[]>();
  const branchLinks = (element: Element): SourceLink[] => {
    const cached = linksCache.get(element);
    if (cached) return cached;
    const link = element.tagName === 'a' ? linkOf(element, url) : undefined;
    const links = link
      ? [link]
      : element.childNodes.flatMap((child) =>
          'tagName' in child && !excluded(child) ? branchLinks(child) : [],
        );
    linksCache.set(element, links);
    return links;
  };
  const visit = (
    element: Element,
    sourcePath: number[],
    chapterPath: string[],
    parentState: DocumentPart['state'],
    tail: PartStep[],
    section?: string,
    parentLanguage?: string,
    ownStep = false,
    numberedParagraph?: number,
  ) => {
    const kind = kindOf(element);
    const label = attr(element, 'data-name');
    const labelKey = label && normalizePartLabel(label);
    const ownSection = kind === 'provision' ? labelKey : section;
    const headingElement = element.childNodes.find(
      (node): node is Element =>
        'tagName' in node &&
        (/^h[1-6]$/u.test(node.tagName) || hasClass(node, 'futureLegalArticleHeader')),
    );
    const heading = headingElement && sourceText(headingElement);
    const repealDate = extractDate(attr(element, 'data-repealeddate') ?? '');
    const state =
      kind === 'provision' && (repealDate || /\((?:opphevet|oppheva)\)/iu.test(heading ?? ''))
        ? 'repealed'
        : hasClass(element, 'futureLegalArticle')
          ? 'future'
          : parentState;
    const authoredUrl = attr(element, 'data-lovdata-url');
    const elementId = attr(element, 'id');
    const anchorUrl = authoredUrl ? publishedUrl(authoredUrl) : undefined;
    const partUrl =
      sourcePath.length && elementId && (!anchorUrl || state === 'future')
        ? safeUrl(`#${encodeURIComponent(elementId)}`, url)
        : anchorUrl;
    const rawLanguage = attr(element, 'lang');
    const language = rawLanguage ? languageTag(rawLanguage) : parentLanguage;
    const absoluteAddress = attr(element, 'data-absoluteaddress');
    const commencementRaw =
      attr(element, 'data-date-in-force') ??
      (state === 'future' ? attr(element, 'data-dateinforce') : undefined);
    const children = sourcePath.length
      ? element.childNodes
      : [...element.childNodes, ...outsideNotes];
    const footnotes = children.flatMap((child) =>
      'tagName' in child && hasClass(child, 'footnotes')
        ? child.childNodes
            .filter((note): note is Element => 'tagName' in note && hasClass(note, 'footnote'))
            .map(markdown)
        : [],
    );
    const outside = sourcePath.length ? [] : outsideNotes;
    const links = [...branchLinks(element), ...outside.flatMap(branchLinks)];
    const text = [sourceText(element), ...outside.map(sourceText)].filter(Boolean).join(' ');
    const part: DocumentPart = {
      sourcePath,
      chapterPath,
      kind,
      state,
      tail: ownStep ? tail : [],
      markdown: [markdown(element), ...outside.map(markdown)].filter(Boolean).join('\n\n'),
      text,
      links,
      ...(numberedParagraph !== undefined &&
        text.startsWith(`(${numberedParagraph})`) && {
          numberedLedd: true as const,
        }),
      ...(footnotes.length > 0 && { footnotes }),
      ...(label && labelKey && { label, labelKey }),
      ...(elementId && { elementId }),
      ...(absoluteAddress && { absoluteAddress }),
      ...(authoredUrl && { authoredUrl }),
      ...(heading && { heading }),
      ...(partUrl && { url: partUrl }),
      ...(language && { language }),
      ...(rawLanguage && !language && { rawLanguage }),
      ...(repealDate && { repealDate }),
      ...(commencementRaw && { commencement: parseCommencement(commencementRaw) }),
    };
    parts.push(part);
    if (hasClass(element, 'gazettenote')) {
      gazetteNotes.push({
        subtype: attr(element, 'data-gazette-note-type') ?? 'unknown',
        markdown: part.markdown,
      });
    }
    if (hasClass(element, 'changesToParent'))
      amendments.push(
        ...changeNote(element, {
          documentUrl: url,
          affectedRefId: refId,
          sourcePath,
          raw: part.markdown,
          render,
          ...(ownSection && { section: ownSection }),
        }),
      );
    for (const [attribute, action] of actions) {
      const raw = attr(element, attribute);
      if (!raw) continue;
      const paths = raw.split(/(?=(?:lov|forskrift)\/\d{4}-\d{2}-\d{2})/giu);
      const seen = new Set<string>();
      for (const [index, path] of paths.entries()) {
        const trimmed = path.trim().replace(/[;,\s]+$/u, '');
        if (!trimmed) continue;
        const targetUrl = publishedUrl(trimmed);
        const target = targetUrl && identifyLink(targetUrl);
        if (!target) continue;
        if (action === 'move') {
          if (!path.trimEnd().endsWith(';;')) continue;
          const nextPath = paths[index + 1]?.trim().replace(/[;,\s]+$/u, '');
          const nextUrl = nextPath && publishedUrl(nextPath);
          const destination = nextUrl && identifyLink(nextUrl);
          if (!destination || paths[index + 1]?.trimEnd().endsWith(';;')) continue;
          const endpoints = destination.refId === target.refId ? [target] : [target, destination];
          for (const { refId: affectedRefId, ...address } of endpoints) {
            amendments.push({
              affectedRefId,
              amendingRefId: refId,
              ...address,
              action,
              type: 'structured_target',
              move: { from: target, to: destination },
              raw,
              sourcePath,
              ...(part.commencement && { commencement: part.commencement }),
            });
          }
          continue;
        }
        if (seen.has(trimmed)) continue;
        const { refId: affectedRefId, ...address } = target;
        seen.add(trimmed);
        amendments.push({
          affectedRefId,
          amendingRefId: refId,
          ...address,
          action,
          type: 'structured_target',
          raw,
          sourcePath,
          ...(part.commencement && { commencement: part.commencement }),
        });
      }
    }
    const nextChapters = kind === 'group' && labelKey ? [...chapterPath, labelKey] : chapterPath;
    if (element.tagName === 'table' || hasClass(element, 'latexBlock')) return;
    const isBlock = (child: (typeof children)[number]): child is Element =>
      'tagName' in child &&
      !excluded(child) &&
      (/^(?:article|section|footer|aside|figure|div|blockquote|ol|ul|li|p|table|h[1-6]|dl|pre|hr)$/u.test(
        child.tagName,
      ) ||
        Boolean(attr(child, 'id')));
    if (kind === 'block' && !children.some(isBlock)) return;
    let ordinal = 0;
    let ledd = 0;
    let inline: (typeof element.childNodes)[number][] = [];
    const flush = () => {
      if (!inline.length) return;
      const printed = render(inline);
      const text = sourceText(inline);
      if (printed || text) {
        parts.push({
          sourcePath: [...sourcePath, ordinal++],
          chapterPath: nextChapters,
          kind: 'block',
          state,
          tail: [],
          markdown: printed,
          text,
          links: inline.flatMap((child) => ('tagName' in child ? branchLinks(child) : [])),
          ...(language && { language }),
        });
      }
      inline = [];
    };
    for (const child of children) {
      if ('tagName' in child && excluded(child)) continue;
      if (isBlock(child)) {
        flush();
        if (hasClass(child, 'legalP')) ledd += 1;
        const step = stepFor(child, ledd);
        const childTail = kindOf(child) !== 'block' ? [] : step ? [...tail, step] : tail;
        // The same Lovdata class also marks list items. A direct printed (N) supplies the evidence.
        const numberedParagraph =
          kind === 'provision' && step?.kind === 'nr' && hasClass(child, 'numberedLegalP')
            ? step.value
            : undefined;
        visit(
          child,
          [...sourcePath, ordinal++],
          nextChapters,
          state,
          childTail,
          ownSection,
          language,
          Boolean(step),
          numberedParagraph,
        );
      } else {
        inline.push(child);
      }
    }
    flush();
  };
  visit(root, [], [], 'current', [], undefined, documentLanguage);
  const urlCounts = new Map<string, number>();
  const idCounts = new Map<string, number>();
  for (const part of parts) {
    if (part.url) urlCounts.set(part.url, (urlCounts.get(part.url) ?? 0) + 1);
    if (part.elementId) idCounts.set(part.elementId, (idCounts.get(part.elementId) ?? 0) + 1);
  }
  for (const part of parts) {
    if (!part.url || urlCounts.get(part.url) === 1) continue;
    part.url =
      part.elementId && idCounts.get(part.elementId) === 1
        ? new URL(`#${encodeURIComponent(part.elementId)}`, url).href
        : url;
  }
  return { parts, amendments, gazetteNotes };
}

/** Collects notes placed alongside, rather than inside, the body. */
export function standaloneNotes(parent: Element, root: Element): Element[] {
  const inside = new Set(elements(root));
  return [...elements(parent)].filter(
    (node) =>
      !inside.has(node) &&
      (hasClass(node, 'gazettenote') || (node.tagName === 'footer' && hasClass(node, 'footnotes'))),
  );
}
