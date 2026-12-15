/** @fileoverview Source-ordered legislation outlines and bounded text views. @module lookup/document-view */
import { z } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import type { PartLocator } from '../domain/document.js';
import type { DocumentRow, documentMetadata } from './document-row.js';
import { parsePartLocator } from './parse-part-locator.js';
import {
  exactSelectorSchema,
  partCitationSchema,
  partLocatorSchema,
  sourcePartLocatorSchema,
} from './part-schema.js';
import {
  citePart,
  type EmbeddedPart,
  type Part,
  type PartSelection,
  partReader,
  readMarkdown,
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
const outlineFields = {
  sizeBytes: z.number().int().nonnegative().describe('Complete Markdown size in UTF-8 bytes.'),
  sectionBounds: z
    .strictObject({
      first: z.string().describe('First observed section label.'),
      last: z.string().describe('Last observed section label.'),
    })
    .optional()
    .describe('Observed section labels at the bounds of this node.'),
};
const fullOutlineNode = partCitationSchema
  .extend({
    ...outlineFields,
    kind: z.enum(['body', 'group', 'provision', 'block']).describe('Kind of source node.'),
    footnotes: z
      .array(z.string())
      .describe('Standalone footnote Markdown associated with this node.'),
  })
  .describe('An exhaustive outline node with a portable build-bound locator.');

const compactOutlineNode = partCitationSchema
  .omit({ locator: true })
  .extend({
    ...outlineFields,
    kind: fullOutlineNode.shape.kind,
    sourcePath: sourcePartLocatorSchema.shape.sourcePath.describe(
      'Path in source order. For an exact read, use document.recordId with a locator containing this sourcePath and document.build.',
    ),
  })
  .describe('A compact navigation or fallback row sharing the returned document build.');

export const unparsedPartNotice =
  'The document resolved, but the embedded part could not be parsed. Retry with the returned recordId and a provision selector.';

export const refreshLocatorNotice =
  'Call norlaw_get_document with outline full and without a part to obtain portable selectors for the current build.';

export const viewFields = {
  view: z
    .enum(['outline', 'text'])
    .optional()
    .describe('Source outline or complete text selected for this call.'),
  part: documentPartSchema
    .optional()
    .describe('Selection supplied by the caller or embedded in the citation.'),
  partReason: z
    .enum(['not_found', 'ambiguous', 'unverified_address', 'source_build_changed', 'unparsed'])
    .optional()
    .describe('Why the part could not be resolved.'),
  partCandidates: z
    .array(partCitationSchema)
    .optional()
    .describe('Exact candidates or enclosing address for an unresolved part.'),
  outline: z
    .array(
      z.union([compactOutlineNode, fullOutlineNode]).describe('One source node in either outline.'),
    )
    .optional()
    .describe(
      'Source-ordered nodes. Compact and groups rows use document.build with sourcePath. Full and automatic overflow rows include the whole locator.',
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
export const outlineModes = ['compact', 'groups', 'full'] as const;
type OutlineMode = (typeof outlineModes)[number];
type Metadata = ReturnType<typeof documentMetadata>;
type View = z.infer<z.ZodObject<typeof viewFields>> & { notice?: string };
const maxTextBytes = 64 * 1024;

function spelledRange(value: string): { from: PartLocator; to: PartLocator } | undefined {
  const match =
    /^(.*?)\s*\btil\b\s*(.+)$/iu.exec(value) ??
    /^(§+\s*.+?)\s*[-–—]\s*(§\s*.+)$/u.exec(value) ??
    /^(.*?)\s*[–—]\s*(.+)$/u.exec(value) ??
    /^(.*?)\s+-\s+(.+)$/u.exec(value) ??
    /^(§§\s*\d+[a-zæøå]?)\s*-\s*(\d+[a-zæøå]?)$/iu.exec(value);
  if (!match?.[1] || !match[2]) return undefined;
  const from = parsePartLocator(match[1].replace(/^§§/, '§'));
  const to = parsePartLocator(match[2]);
  return from && to ? { from, to } : undefined;
}

function outline(
  parts: Part[],
  doc: DocumentRow,
  metadata: Metadata,
  mode: OutlineMode,
  roots: Part[],
): Pick<View, 'view' | 'outline' | 'notice'> {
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
  const rows: NonNullable<View['outline']> = [];
  for (const part of parts) {
    if (mode === 'compact' && part.kind !== 'group' && (part.kind !== 'provision' || !part.label))
      continue;
    if (mode === 'groups' && part.kind !== 'group') continue;
    const sectionBounds = boundsByPath.get(JSON.stringify(part.sourcePath));
    const { locator, ...citation } = citePart(doc, part, metadata);
    const fields = {
      ...citation,
      sizeBytes: part.sizeBytes,
      ...(sectionBounds && { sectionBounds }),
    };
    if (mode === 'full')
      rows.push({ ...fields, kind: part.kind, locator, footnotes: part.footnotes ?? [] });
    else rows.push({ ...fields, kind: part.kind, sourcePath: locator.sourcePath });
  }
  const result = { view: 'outline' as const, outline: rows };
  if (rows.length || mode === 'full') return result;
  if (mode === 'groups')
    return {
      ...result,
      notice:
        'No groups in this outline. Use outline "compact" or "full" to inspect other source nodes.',
    };
  for (const part of roots) {
    const { locator, ...citation } = citePart(doc, part, metadata);
    rows.push({
      ...citation,
      kind: part.kind,
      sizeBytes: part.sizeBytes,
      sourcePath: locator.sourcePath,
    });
  }
  return {
    ...result,
    notice:
      'No groups or labelled provisions in this outline. Use outline "full" to inspect every source node.',
  };
}

/** Build a complete or overflow view without truncation or cross-group slicing. */
export function documentView(
  db: SqliteHandle,
  doc: DocumentRow,
  metadata: Metadata,
  parts: Part[],
  part: DocumentPartInput | undefined,
  embedded?: EmbeddedPart,
  mode?: OutlineMode,
): View {
  const selector = part ?? embedded?.locator;
  if (!selector) return outline(parts, doc, metadata, mode ?? 'compact', parts.slice(0, 1));
  let range =
    typeof selector === 'string'
      ? spelledRange(selector)
      : 'from' in selector
        ? selector
        : undefined;
  const { resolve, notice } = partReader(parts, doc, embedded);
  const exact =
    range && typeof selector === 'string' && /[–—]/u.test(selector) && parsePartLocator(selector)
      ? resolve(selector)
      : undefined;
  if (exact && exact.kind !== 'not_found') range = undefined;
  const unresolved = (endpoint: Exclude<PartSelection, { kind: 'found' }>): View => ({
    part: selector,
    partReason: endpoint.kind,
    partCandidates:
      endpoint.kind === 'ambiguous'
        ? endpoint.candidates.map((node) => citePart(doc, node, metadata))
        : endpoint.kind === 'unverified_address'
          ? [citePart(doc, endpoint.part, metadata)]
          : [],
    notice:
      endpoint.kind === 'source_build_changed'
        ? refreshLocatorNotice
        : 'Call norlaw_get_document without a part to see groups and labelled provisions. Use outline "full" for other source nodes.',
  });
  const first = range
    ? resolve(range.from)
    : (exact ??
      resolve(typeof selector === 'object' && 'from' in selector ? selector.from : selector));
  const last = range ? resolve(range.to) : first;
  if (first.kind !== 'found') return unresolved(first);
  if (last.kind !== 'found') return unresolved(last);
  let selected = [first.part];
  if (range) {
    if (
      first.part.kind !== 'provision' ||
      last.part.kind !== 'provision' ||
      first.part.parentId !== last.part.parentId
    ) {
      throw validationError(
        'A section range must use exact sibling sections within one enclosing group.',
        { reason: 'invalid_section_range' },
      );
    }
    const siblings = parts.filter((node) => node.parentId === first.part.parentId);
    const start = siblings.indexOf(first.part);
    const end = siblings.indexOf(last.part);
    if (start > end)
      throw validationError('Section range bounds appear in reverse source order.', {
        reason: 'reversed_section_range',
      });
    selected = siblings.slice(start, end + 1);
  }
  const selection = selected.map((node) => citePart(doc, node, metadata).locator);
  const separator = '\n\n';
  const sizeBytes =
    selected.reduce((size, node) => size + node.sizeBytes, 0) +
    (selected.length - 1) * Buffer.byteLength(separator);
  const scopedMode = part === undefined ? undefined : mode;
  const warning = notice(selected);
  if (!scopedMode && sizeBytes <= maxTextBytes) {
    return {
      view: 'text',
      ...(warning && { notice: warning }),
      part: selector,
      sizeBytes,
      selection,
      markdown: selected.map((node) => readMarkdown(db, node)).join(separator),
    };
  }
  const nodes: Part[] = [];
  let next = 0;
  let root: Part | undefined;
  // Selected roots are ordered siblings, so one walk can consume each subtree in turn.
  for (const node of parts) {
    if (node === selected[next]) {
      root = node;
      next += 1;
    }
    if (root && withinPath(node.sourcePath, root.sourcePath)) nodes.push(node);
    else if (next === selected.length) break;
    else root = undefined;
  }
  const projection = outline(nodes, doc, metadata, scopedMode ?? 'full', selected);
  const guidance = scopedMode
    ? projection.notice
    : 'Select narrower nodes from the outline, or use norlaw_get_provision with the recordId and whole locator for complete node text.';
  return {
    ...projection,
    part: selector,
    sizeBytes,
    selection,
    ...(guidance || warning ? { notice: [warning, guidance].filter(Boolean).join(' ') } : {}),
  };
}
