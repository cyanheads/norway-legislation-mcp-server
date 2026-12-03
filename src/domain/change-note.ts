/**
 * @fileoverview Binds a consolidated change note's linked acts to their adjacent effect clauses.
 * @module domain/change-note
 */

import { parseCommencement } from './commencement.js';
import type { AmendmentEvidence } from './document.js';
import { type Element, excluded, linkOf, type Node } from './source-html.js';

const amendmentModifierCue = /\bendring\s+endret\s+ved\s*(?:lov|forskrift)?\s*$/iu;
const modifierCue = /\bsom\s+endr(?:et|a)\s+ved\s*(?:lov|forskrift|res\.)?\s*$/iu;
const supportCue = /\b(?:iflg\.|ifølge|jf\.)\s*(?:res\.\s*)?$/iu;
const introduction =
  /(?:^|[.;\n])\s*((?:endr(?:et|a)|tilføyd|tilføya|opphevet|oppheva)\s+ved\s*(?:lov(?:er)?|forskrift(?:er)?)?\s*)$/iu;
const effectPattern =
  /(?:\bi\s+kraft\s+|\bikr\.\s*)([^);\n]+?)(?=\s+(?:iflg\.|ifølge|jf\.|endring\s+endret\s+ved)|[,);\n]|$)/iu;

function linkedText(node: Element, documentUrl: string) {
  let text = '';
  type Link = { start: number; end: number; refId: string };
  const links: Link[] = [];
  const ranges = new WeakMap<Node, { start: number; end: number }>();
  function visit(child: Node): void {
    const start = text.length;
    if ('value' in child) text += child.value;
    if ('tagName' in child && !excluded(child)) {
      if (child.tagName === 'br') text += '\n';
      for (const nested of child.childNodes) visit(nested);
      const link = child.tagName === 'a' ? linkOf(child, documentUrl) : undefined;
      if (link?.refId) links.push({ start, end: text.length, refId: link.refId });
    }
    ranges.set(child, { start, end: text.length });
  }
  visit(node);
  return { text, links, ranges };
}

/** Reads roles explicitly stated for commencement instruments in a consolidated source header. */
export function headerCommencementLinks(nodes: Element[], documentUrl: string): Set<string> {
  return new Set(
    nodes.flatMap((node) => {
      const { text, links } = linkedText(node, documentUrl);
      return links.flatMap(({ start, refId }, index) =>
        /\b(?:satt|sett)\s+i\s+kraft\s*(?:ved\s*)?(?:lov|forskrift|res\.)?\s*$/iu.test(
          text.slice(links[index - 1]?.end ?? 0, start),
        )
          ? [refId]
          : [],
      );
    }),
  );
}

/** Extracts amendment evidence from the linked acts in one source change note. */
export function changeNote(
  node: Element,
  source: {
    documentUrl: string;
    affectedRefId: string;
    sourcePath: number[];
    section?: string;
    raw: string;
    render: (nodes: Node[]) => string;
  },
): AmendmentEvidence[] {
  const { text, links, ranges } = linkedText(node, source.documentUrl);
  type Link = (typeof links)[number];
  function clip(child: Node, start: number, end: number): Node[] {
    const range = ranges.get(child);
    if (!range || range.end < start || range.start >= end) return [];
    if (range.start >= start && range.end <= end) return [child];
    if (range.end === start) return [];
    if ('value' in child)
      return [
        { ...child, value: child.value.slice(Math.max(0, start - range.start), end - range.start) },
      ];
    if ('tagName' in child)
      return [
        { ...child, childNodes: child.childNodes.flatMap((nested) => clip(nested, start, end)) },
      ];
    return [];
  }
  const results: AmendmentEvidence[] = [];
  const { affectedRefId, sourcePath, section, raw } = source;
  const clauses: { act: Link; start: number; modifiers: Link[]; after: number }[] = [];
  let supporting = false;
  for (const [index, entry] of links.entries()) {
    if (entry.refId === affectedRefId) continue;
    const before = text.slice(links[index - 1]?.end ?? 0, entry.start);
    const enclosing = clauses.at(-1);
    if (enclosing && amendmentModifierCue.test(before)) {
      supporting = false;
      enclosing.modifiers.push(entry);
      continue;
    }
    if (enclosing && modifierCue.test(before)) {
      if (!supporting || before.includes(')')) {
        supporting = false;
        enclosing.modifiers.push(entry);
      }
      continue;
    }
    /** Commencement instruments cited in an explanation do not amend the provision. */
    supporting = /(?:\bi\s+kraft\b|\bikr\.)[^)\n]*$/iu.test(before) || supportCue.test(before);
    if (supporting) continue;
    const lead = introduction.exec(before)?.[1];
    clauses.push({
      act: entry,
      start: clauses.length ? entry.start - (lead?.length ?? 0) : 0,
      modifiers: [],
      after: links[index + 1]?.start ?? text.length,
    });
  }
  for (const [index, { act, start, modifiers, after }] of clauses.entries()) {
    const end = clauses[index + 1]?.start ?? text.length;
    let noteClause: string | undefined;
    if (clauses.length > 1) {
      const clauseEnd = start + text.slice(start, end).replace(/[,;\s]+$/u, '').length;
      noteClause = source.render(clip(node, start, clauseEnd));
    }
    const citedEnd = modifiers.at(-1)?.end ?? act.end;
    const restart = text.slice(citedEnd, end);
    const beforeLink = text.slice(act.end, Math.min(after, end));
    const effect = (
      effectPattern.exec(beforeLink)?.[1] ?? effectPattern.exec(restart)?.[1]
    )?.trim();
    const commencement = effect ? parseCommencement(effect) : undefined;
    const evidence: AmendmentEvidence = {
      affectedRefId,
      amendingRefId: act.refId,
      sourcePath,
      type: 'note',
      raw,
      ...(noteClause !== undefined && { noteClause }),
      ...(section && { section }),
      ...(commencement && { commencement }),
    };
    results.push(evidence);
    for (const modifier of modifiers)
      results.push({
        ...evidence,
        amendingRefId: modifier.refId,
        modifiesAmendmentRefId: act.refId,
      });
  }
  return results;
}
