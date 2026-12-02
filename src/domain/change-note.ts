/**
 * @fileoverview Binds a consolidated change note's linked acts to their adjacent effect clauses.
 * @module domain/change-note
 */

import { parseCommencement } from './commencement.js';
import type { AmendmentEvidence, SourceLink } from './document.js';
import { type Element, excluded, linkOf, type Node } from './source-html.js';

/** Extracts amendment evidence from the linked acts in one source change note. */
export function changeNote(
  node: Element,
  source: {
    documentUrl: string;
    affectedRefId: string;
    sourcePath: number[];
    section?: string;
    raw: string;
  },
): AmendmentEvidence[] {
  let text = '';
  const links: { start: number; end: number; link: SourceLink }[] = [];
  function visit(child: Node): void {
    if ('value' in child) text += child.value;
    if (!('tagName' in child) || excluded(child)) return;
    if (child.tagName === 'br') text += '\n';
    const start = text.length;
    for (const nested of child.childNodes) visit(nested);
    const link = child.tagName === 'a' ? linkOf(child, source.documentUrl) : undefined;
    if (link?.refId) links.push({ start, end: text.length, link });
  }
  visit(node);
  const results: AmendmentEvidence[] = [];
  const { affectedRefId, sourcePath, section, raw } = source;
  for (const [index, entry] of links.entries()) {
    const amendingRefId = entry.link.refId;
    if (!amendingRefId || amendingRefId === affectedRefId) continue;
    const before = text.slice(links[index - 1]?.end ?? 0, entry.start);
    /** Commencement instruments cited in an explanation do not amend the provision. */
    if (
      /(?:\bi\s+kraft\b|\bikr\.)[^)\n]*$/iu.test(before) ||
      /\b(?:iflg\.|jf\.)\s*(?:res\.\s*)?$/iu.test(before)
    )
      continue;
    const after = text.slice(entry.end, links[index + 1]?.start);
    const effect = /(?:\bi\s+kraft\s+|\bikr\.\s*)([^);\n]+?)(?=\s+(?:iflg\.|jf\.)|[,);\n]|$)/iu
      .exec(after)?.[1]
      ?.trim();
    const commencement = effect ? parseCommencement(effect) : undefined;
    results.push({
      affectedRefId,
      amendingRefId,
      sourcePath,
      type: 'note',
      raw,
      ...(section && { section }),
      ...(commencement && { commencement }),
    });
  }
  return results;
}
