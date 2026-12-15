/** @fileoverview Select and cite specific nodes in a published document tree. @module lookup/select-part */

import type { z } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import type { DocumentPart, PartLocator, PartStep } from '../domain/document.js';
import { normalizePartLabel } from '../domain/identity.js';
import { type DocumentRow, documentMetadata, sourceBuild } from './document-row.js';
import { type Citation, parseDocumentCitation } from './parse-document-citation.js';
import { parsePartLocator } from './parse-part-locator.js';
import type {
  exactSelectorSchema,
  partTextSchema,
  sourcePartLocatorSchema,
} from './part-schema.js';

export type ExactSelector = z.infer<typeof exactSelectorSchema>;
type SourcePartLocator = z.infer<typeof sourcePartLocatorSchema>;

interface PartRow {
  data: string;
  id: number;
  parent_id: number | null;
  size_bytes: number;
}

export type Part = Omit<DocumentPart, 'markdown' | 'text'> & {
  id: number;
  parentId: number | null;
  sizeBytes: number;
};

export type PartSelection =
  | { kind: 'found'; part: Part; future: Part[] }
  | { kind: 'ambiguous'; candidates: Part[] }
  | { kind: 'unverified_address'; part: Part; future: Part[] }
  | { kind: 'not_found' | 'source_build_changed' };

function equal<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

function sameTail(a: PartStep[], b: PartStep[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (step, i) =>
        step.kind === b[i]?.kind &&
        String(step.value).toLowerCase() === String(b[i]?.value).toLowerCase(),
    )
  );
}

const roman = new Map([
  ['I', 1],
  ['V', 5],
  ['X', 10],
  ['L', 50],
  ['C', 100],
  ['D', 500],
  ['M', 1000],
]);

const groupNumeral = /^(kap|del|vedlegg)([IVXLCDM]+|\d+)$/;

function groupKey(label: string): string {
  const normalized = normalizePartLabel(label).replace(/^§/, '');
  const match = groupNumeral.exec(normalized);
  if (!match?.[2]) return normalized;
  let largest = 0;
  let sum = 0;
  for (const letter of [...match[2]].reverse()) {
    const value = roman.get(letter);
    if (!value) return match[1] + String(Number(match[2]));
    sum += value < largest ? -value : value;
    largest = Math.max(value, largest);
  }
  return match[1] + String(sum);
}

/** True when path names the same source node or one of its descendants. */
export function withinPath(path: number[], parent: number[]): boolean {
  return path.length >= parent.length && parent.every((step, i) => step === path[i]);
}

/** Load ordered part descriptions, leaving the potentially large text in SQLite until selected. */
export function documentParts(
  db: SqliteHandle,
  doc: DocumentRow,
  scope: 'all' | 'labelled' = 'all',
): Part[] {
  return db
    .prepare<PartRow>(
      `SELECT id, parent_id, data, size_bytes FROM parts WHERE doc_id = ?${scope === 'labelled' ? ' AND label_key IS NOT NULL' : ''} ORDER BY position`,
    )
    .all(doc.id)
    .map((row) => {
      const data: Omit<DocumentPart, 'markdown' | 'text'> = JSON.parse(row.data);
      return { ...data, id: row.id, parentId: row.parent_id, sizeBytes: row.size_bytes };
    });
}

function matchesLabel(part: Part, label: string): boolean {
  const source = part.labelKey ?? part.label;
  if (!source) return false;
  const key = groupKey(source);
  return key === label || (/^a\d/.test(label) && key.split('/').at(-1) === label);
}

function sameRecord(link: Citation, doc: DocumentRow): boolean {
  return (
    (link.type === 'dok' && link.key === doc.dok_id) ||
    (link.type === 'ref' && link.key === doc.ref_id)
  );
}

/** Resolve a source XPath equivalent or a legal label plus explicit subdivision path. */
export function selectPart(
  parts: Part[],
  doc: DocumentRow,
  selector: ExactSelector,
  urlAnchor?: string,
): PartSelection {
  if (typeof selector !== 'string' && 'sourcePath' in selector) {
    if (!sameBuild(doc, selector.build)) return { kind: 'source_build_changed' };
    const part = parts.find((node) => equal(node.sourcePath, selector.sourcePath));
    return part ? { kind: 'found', part, future: [] } : { kind: 'not_found' };
  }
  if (typeof selector === 'string' && selector.includes('/')) {
    const link = parseDocumentCitation(selector);
    if (link.urlAnchor && link.provision) {
      if (!sameRecord(link, doc)) return { kind: 'not_found' };
      return selectPart(parts, doc, link.provision, link.urlAnchor);
    }
  }
  if (urlAnchor) {
    const fragment = urlAnchor.startsWith('#');
    const address = fragment ? urlAnchor.slice(1) : urlAnchor;
    const exact = parts.filter(
      (part) => part.elementId === address || part.absoluteAddress === address,
    );
    if (exact.length) return choosePart(exact);
    if (!fragment) {
      // Duplicate links get distinct fragments for display. Keep their authored addresses tied.
      const suffix = `/${address}`;
      const encoded = new URL('https://lovdata.no');
      encoded.pathname = suffix;
      const encodedSuffix = encoded.pathname;
      const published = parts.filter((part) => {
        const url = part.authoredUrl ?? part.url;
        if (!url || (!url.endsWith(suffix) && !url.endsWith(encodedSuffix))) return false;
        const link = parseDocumentCitation(url);
        return sameRecord(link, doc) && link.urlAnchor === address;
      });
      if (published.length) return choosePart(published);
    }
  }
  const query = typeof selector === 'string' ? parsePartLocator(selector) : selector;
  if (!query) {
    const address = typeof selector === 'string' ? selector.trim() : '';
    const label = address.normalize('NFC').toLowerCase();
    const groups = parts.filter(
      (part) =>
        part.kind === 'group' && part.label?.trim().normalize('NFC').toLowerCase() === label,
    );
    if (groups.length) return choosePart(groups);
    const exact = parts.filter(
      (part) =>
        part.absoluteAddress === address || part.elementId === address || part.url === address,
    );
    return choosePart(exact);
  }
  const label = groupKey(query.label);
  const path = query.chapterPath?.map(groupKey);
  const inPath = (part: Part) => !path || equal(part.chapterPath.map(groupKey), path);
  const byLabel = (part: Part) =>
    (part.kind === 'group' || part.kind === 'provision') &&
    matchesLabel(part, label) &&
    inPath(part);
  let anchors = query.elementId
    ? parts.filter(
        (part) =>
          (part.elementId === query.elementId || part.absoluteAddress === query.elementId) &&
          (query.label === query.elementId || matchesLabel(part, label)) &&
          inPath(part),
      )
    : parts.filter(byLabel);
  if (!anchors.length && query.elementId && query.elementId === query.label) {
    anchors = parts.filter(byLabel);
  }
  if (query.chapterPath && anchors.length > 1) {
    const authoredPath = query.chapterPath.map(normalizePartLabel);
    const samePath = anchors.filter((part) => equal(part.chapterPath, authoredPath));
    if (samePath.length) anchors = samePath;
  }
  const authoredLabel = normalizePartLabel(query.label);
  if (groupNumeral.test(authoredLabel) && anchors.length > 1) {
    const sameLabel = anchors.filter((part) => part.labelKey === authoredLabel);
    if (sameLabel.length) anchors = sameLabel;
  }
  if (!query.tail?.length) return choosePart(anchors);
  const tail = query.tail;
  const descendants = (steps: PartStep[]) => {
    const first = steps[0];
    return anchors.flatMap((anchor) => {
      const nested = parts.filter(
        (part) =>
          part.sourcePath.length > anchor.sourcePath.length &&
          withinPath(part.sourcePath, anchor.sourcePath),
      );
      const exact = nested.filter((part) => sameTail(part.tail, steps));
      if (exact.length || anchor.kind !== 'provision' || first?.kind !== 'ledd') return exact;
      const children = nested.filter((part) => part.parentId === anchor.id);
      if (children.some((part) => part.tail[0]?.kind === 'ledd')) return [];
      const numbered = { kind: 'nr', value: first.value } as const;
      const printed = children.filter(
        (part) => part.numberedLedd && sameTail(part.tail, [numbered]),
      );
      const authoredSteps = [numbered, ...steps.slice(1)];
      return nested.filter(
        (part) =>
          sameTail(part.tail, authoredSteps) &&
          printed.some((paragraph) => withinPath(part.sourcePath, paragraph.sourcePath)),
      );
    });
  };
  const exact = descendants(tail);
  if (exact.length) return choosePart(exact, tail);
  if (tail.at(-1)?.kind === 'setning') {
    const parentTail = tail.slice(0, -1);
    const parent = choosePart(parentTail.length ? descendants(parentTail) : anchors, parentTail);
    if (parent.kind === 'found') return { ...parent, kind: 'unverified_address' };
    if (parent.kind === 'ambiguous') return parent;
  }
  return { kind: 'not_found' };
}

function sameBuild(doc: DocumentRow, build: SourcePartLocator['build']): boolean {
  const active = sourceBuild(doc);
  return (
    active.filename === build.filename &&
    active.lastModified === build.lastModified &&
    active.sizeBytes === build.sizeBytes &&
    active.builtAt === build.builtAt &&
    active.parserVersion === build.parserVersion
  );
}

function choosePart(parts: Part[], requestedTail?: PartStep[]): PartSelection {
  const addressKeys = new Set(
    parts.map((part) =>
      JSON.stringify([part.labelKey, part.chapterPath, requestedTail ?? part.tail]),
    ),
  );
  if (addressKeys.size > 1) return { kind: 'ambiguous', candidates: parts };
  const current = parts.filter((part) => part.state === 'current');
  if (current.length > 1) return { kind: 'ambiguous', candidates: parts };
  const preferred = current[0] ?? (parts.length === 1 ? parts[0] : undefined);
  if (!preferred) {
    return parts.length ? { kind: 'ambiguous', candidates: parts } : { kind: 'not_found' };
  }
  const future = parts.filter(
    (part) =>
      part.id !== preferred.id &&
      part.state === 'future' &&
      groupKey(part.labelKey ?? part.label ?? '') ===
        groupKey(preferred.labelKey ?? preferred.label ?? '') &&
      equal(part.chapterPath.map(groupKey), preferred.chapterPath.map(groupKey)),
  );
  return { kind: 'found', part: preferred, future };
}

/** Address embedded in a resolved document citation, including its spelling for notices. */
export interface EmbeddedPart {
  locator: PartLocator;
  text: string;
  urlAnchor: string | undefined;
}

/** Resolve the embedded restriction once for all range endpoints or provision requests. */
export function partReader(parts: Part[], doc: DocumentRow, embedded?: EmbeddedPart) {
  const implied = embedded && selectPart(parts, doc, embedded.locator, embedded.urlAnchor);
  const roots =
    implied?.kind === 'ambiguous'
      ? implied.candidates
      : implied && 'part' in implied
        ? [implied.part, ...implied.future]
        : [];
  const contains = (node: Part) =>
    roots.some((root) => withinPath(node.sourcePath, root.sourcePath));

  function resolve(selector: ExactSelector): PartSelection {
    if (implied && selector === embedded?.locator) return implied;
    const direct = selectPart(parts, doc, selector);
    if (!embedded || !implied) return direct;
    if (direct.kind === 'found') {
      if (implied.kind === 'found' && !contains(direct.part))
        throw validationError(
          'The supplied part conflicts with the provision embedded in the document citation.',
          { reason: 'conflicting_citation_part' },
        );
      return direct;
    }
    const legal =
      typeof selector === 'string'
        ? parsePartLocator(selector)
        : 'label' in selector
          ? selector
          : undefined;
    if (!legal) return direct;
    if (
      implied.kind === 'found' &&
      implied.part.kind === 'group' &&
      implied.part.labelKey &&
      !legal.chapterPath
    ) {
      return selectPart(parts, doc, {
        ...legal,
        chapterPath: [...implied.part.chapterPath, implied.part.labelKey],
      });
    }
    return groupKey(legal.label) === groupKey(embedded.locator.label)
      ? selectPart(parts, doc, { ...embedded.locator, ...legal })
      : direct;
  }

  // Only returned nodes count. A tentative spelling of a range may resolve differently.
  function notice(selected: Part[]): string | undefined {
    if (!embedded || !implied || implied.kind === 'found' || selected.every(contains))
      return undefined;
    const reason =
      implied.kind === 'ambiguous'
        ? 'ambiguous'
        : implied.kind === 'unverified_address'
          ? 'unverified'
          : 'not found';
    return `The embedded address "${escapeMarkdownInline(embedded.text)}" was ${reason} and was not applied to the explicit selection.`;
  }
  return { resolve, notice };
}

/** Create exact locator and citation metadata without inventing a Lovdata fragment. */
export function citePart(doc: DocumentRow, part: Part, metadata = documentMetadata(doc)) {
  const documentUrl = metadata.url;
  const authored = part.url;
  let url = authored ?? documentUrl;
  if (!authored && part.elementId) {
    const source = new URL(documentUrl);
    source.hash = encodeURIComponent(part.elementId);
    url = source.href;
  }
  const { sourcePath, label, chapterPath, elementId, absoluteAddress, heading, language, state } =
    part;
  return {
    locator: { sourcePath, build: sourceBuild(doc) },
    ...(label !== undefined && { label }),
    chapterPath,
    ...(elementId !== undefined && { elementId }),
    ...(absoluteAddress !== undefined && { absoluteAddress }),
    ...(heading !== undefined && { heading }),
    ...(language !== undefined && { language }),
    url,
    state,
  };
}

/** Read the full Markdown of a selected node without truncation. */
export function readMarkdown(db: SqliteHandle, part: Part): string {
  const row = db
    .prepare<{ markdown: string }>('SELECT markdown FROM parts WHERE id = ?')
    .get(part.id);
  if (!row) throw new Error('Selected source node is missing from its active snapshot.');
  return row.markdown;
}

/** Return complete text and source evidence for a selected exact node. */
export function partText(
  db: SqliteHandle,
  doc: DocumentRow,
  part: Part,
): z.infer<typeof partTextSchema> {
  const metadata = documentMetadata(doc);
  const changeNotes = metadata.amendments.filter(
    (note) =>
      note.type === 'note' &&
      note.sourcePath &&
      (withinPath(note.sourcePath, part.sourcePath) ||
        withinPath(part.sourcePath, note.sourcePath)),
  );
  return {
    ...citePart(doc, part, metadata),
    markdown: readMarkdown(db, part),
    ...(part.repealDate !== undefined && { repealDate: part.repealDate }),
    ...(part.commencement !== undefined && { commencement: part.commencement }),
    links: part.links,
    changeNotes: changeNotes.map(
      ({ commencement, noteClause, modifiesAmendmentRefId, ...note }) => ({
        ...note,
        raw: noteClause ?? note.raw,
        ...(modifiesAmendmentRefId && { modifiesAmendmentRefId }),
        ...(commencement && { effectDates: commencement.dates }),
      }),
    ),
    footnotes: part.footnotes ?? [],
  };
}
