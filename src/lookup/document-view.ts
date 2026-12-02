/** @fileoverview Source-ordered legislation outlines and bounded text views. @module lookup/document-view */
import { z } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import type { PartLocator } from '../domain/document.js';
import { type DocumentRow, documentMetadata } from './document-row.js';
import { parsePartLocator } from './parse-part-locator.js';
import {
  exactSelectorSchema,
  partCitationSchema,
  partLocatorSchema,
  sourcePartLocatorSchema,
} from './part-schema.js';
import {
  checkCitationPart,
  citePart,
  type ExactSelector,
  type Part,
  readMarkdown,
  selectPart,
  withinPath,
} from './select-part.js';

export const partRangeSchema = z.strictObject({
  from: partLocatorSchema.describe('First exact sibling section to include.'),
  to: partLocatorSchema.describe('Last exact sibling section to include.'),
});
export const documentPartSchema = z.union([
  ...exactSelectorSchema.options,
  partRangeSchema.describe('Inclusive range between sibling sections.'),
]);
export const outlineNodeSchema = partCitationSchema
  .extend({
    kind: z.enum(['body', 'group', 'provision', 'block']).describe('Kind of source node.'),
    sizeBytes: z.number().int().nonnegative().describe('Complete Markdown size in UTF-8 bytes.'),
    sectionBounds: z
      .strictObject({
        first: z.string().describe('First observed section label.'),
        last: z.string().describe('Last observed section label.'),
      })
      .optional()
      .describe('Observed section labels at the bounds of this node.'),
    footnotes: z
      .array(z.string())
      .describe('Standalone footnote Markdown associated with this node.'),
  })
  .describe('One source-addressable node in the outline.');

export const viewFields = {
  view: z
    .enum(['outline', 'text'])
    .optional()
    .describe('Source outline or complete text selected for this call.'),
  part: documentPartSchema
    .optional()
    .describe('Selection supplied by the caller or embedded in the citation.'),
  partReason: z
    .enum(['not_found', 'ambiguous', 'unverified_address', 'source_build_changed'])
    .optional()
    .describe('Why the part could not be resolved.'),
  partCandidates: z
    .array(partCitationSchema)
    .optional()
    .describe('Exact candidates or enclosing address for an unresolved part.'),
  outline: z
    .array(outlineNodeSchema)
    .optional()
    .describe(
      'Source-ordered nodes with exact paths and byte sizes. A path prefix identifies an ancestor.',
    ),
  markdown: z
    .string()
    .optional()
    .describe('Complete Markdown for the selected subtree or sibling range.'),
  sizeBytes: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe('Selected Markdown size in UTF-8 bytes.'),
  selection: z
    .array(sourcePartLocatorSchema)
    .optional()
    .describe('Ordered exact selectors for the selection.'),
};

export type DocumentPartInput = z.infer<typeof documentPartSchema>;
type View = z.infer<z.ZodObject<typeof viewFields>> & { notice?: string };
const maxTextBytes = 64 * 1024;

function spelledRange(value: string): { from: PartLocator; to: PartLocator } | undefined {
  const match =
    /^(.*?)\s*(?:\btil\b|[–—])\s*(.+)$/iu.exec(value) ??
    /^(.*?)\s+-\s+(.+)$/u.exec(value) ??
    /^(§+\s*\S+?)\s*-\s*(§\s*.+)$/u.exec(value) ??
    /^(§§\s*\d+[a-zæøå]?)\s*-\s*(\d+[a-zæøå]?)$/iu.exec(value);
  if (!match?.[1] || !match[2]) return undefined;
  const from = parsePartLocator(match[1].replace(/^§§/, '§'));
  const to = parsePartLocator(match[2]);
  return from && to ? { from, to } : undefined;
}

function outline(parts: Part[], doc: DocumentRow) {
  const boundsByPath = new Map<string, { first: string; last: string }>();
  for (const part of parts) {
    if (part.kind !== 'provision' || !part.label) continue;
    for (let depth = 0; depth <= part.sourcePath.length; depth++) {
      const path = JSON.stringify(part.sourcePath.slice(0, depth));
      const bounds = boundsByPath.get(path);
      if (bounds) bounds.last = part.label;
      else boundsByPath.set(path, { first: part.label, last: part.label });
    }
  }
  const metadata = documentMetadata(doc);
  return parts.map((part) => {
    const sectionBounds = boundsByPath.get(JSON.stringify(part.sourcePath));
    return {
      ...citePart(doc, part, metadata),
      sizeBytes: part.sizeBytes,
      kind: part.kind,
      footnotes: part.footnotes ?? [],
      ...(sectionBounds && { sectionBounds }),
    };
  });
}

/** Build a complete or overflow view without truncation or cross-group slicing. */
export function documentView(
  db: SqliteHandle,
  doc: DocumentRow,
  parts: Part[],
  part: DocumentPartInput | undefined,
  embedded?: PartLocator,
): View {
  const selector = part ?? embedded;
  if (!selector) return { view: 'outline', outline: outline(parts, doc) };
  const range =
    typeof selector === 'string'
      ? spelledRange(selector)
      : 'from' in selector
        ? selector
        : undefined;
  const resolve = (input: ExactSelector) =>
    selectPart(parts, doc, checkCitationPart(parts, doc, embedded, input));
  const first = resolve(
    range?.from ?? (typeof selector === 'object' && 'from' in selector ? selector.from : selector),
  );
  const last = range ? resolve(range.to) : first;
  for (const endpoint of [first, last]) {
    if (endpoint.kind === 'found') continue;
    return {
      part: selector,
      partReason: endpoint.kind,
      partCandidates:
        endpoint.kind === 'ambiguous'
          ? endpoint.candidates.map((node) => citePart(doc, node))
          : endpoint.kind === 'unverified_address'
            ? [citePart(doc, endpoint.part)]
            : [],
      notice:
        endpoint.kind === 'source_build_changed'
          ? 'Call norlaw_get_document without a part to obtain selectors for the current build.'
          : 'Call norlaw_get_document without a part to see exact addresses in this document.',
    };
  }
  if (first.kind !== 'found' || last.kind !== 'found')
    throw new Error('Unreachable document selection state.');
  let selected = [first.part];
  if (range) {
    if (
      first.part.kind !== 'provision' ||
      last.part.kind !== 'provision' ||
      first.part.parentId !== last.part.parentId
    ) {
      throw validationError(
        'A section range must use exact sibling sections within one enclosing group.',
      );
    }
    const siblings = parts.filter((node) => node.parentId === first.part.parentId);
    const start = siblings.indexOf(first.part);
    const end = siblings.indexOf(last.part);
    if (start > end) throw validationError('Section range bounds appear in reverse source order.');
    selected = siblings.slice(start, end + 1);
  }
  const selection = selected.map((node) => citePart(doc, node).locator);
  const separator = '\n\n';
  const sizeBytes =
    selected.reduce((size, node) => size + node.sizeBytes, 0) +
    (selected.length - 1) * Buffer.byteLength(separator);
  if (sizeBytes <= maxTextBytes) {
    return {
      view: 'text',
      part: selector,
      sizeBytes,
      selection,
      markdown: selected.map((node) => readMarkdown(db, node)).join(separator),
    };
  }
  const nodes = parts.filter((node) =>
    selected.some((root) => withinPath(node.sourcePath, root.sourcePath)),
  );
  return {
    view: 'outline',
    part: selector,
    sizeBytes,
    selection,
    outline: outline(nodes, doc),
    notice:
      'Select narrower nodes from the outline, or use norlaw_get_provision with the recordId and whole locator for complete node text.',
  };
}
