/** @fileoverview Decode printed Norwegian provision and subdivision addresses. @module lookup/parse-part-locator */

import type { PartLocator, PartStep } from '../domain/document.js';
import { normalizePartLabel } from '../domain/identity.js';

const ordinal = new Map([
  ['første', 1],
  ['fyrste', 1],
  ['annet', 2],
  ['andre', 2],
  ['anna', 2],
  ['tredje', 3],
  ['fjerde', 4],
  ['femte', 5],
  ['sjette', 6],
  ['sjuende', 7],
  ['syvende', 7],
  ['sjuande', 7],
  ['åttende', 8],
  ['åttande', 8],
  ['niende', 9],
  ['niande', 9],
  ['tiende', 10],
  ['tiande', 10],
]);

const stepKinds = new Map<string, 'ledd' | 'nr' | 'setning'>([
  ['ledd', 'ledd'],
  ['nr', 'nr'],
  ['nummer', 'nr'],
  ['setning', 'setning'],
  ['punktum', 'setning'],
  ['pkt', 'setning'],
  ['pkt.', 'setning'],
]);

const groupPattern =
  /^(kapittel|kap\.?|del|vedlegg)\s*([ivxlcdm]+|\d+(?:\s*[a-zæøå])?)(?=$|[\s,;/:.])/iu;
/** Prefix of a source-authored article address, optionally within a numbered protocol. */
export const incorporatedArticleAddress = /[\p{L}\p{N}]+\/(?:p\d+\/)?a\d+/iu;
const markedIncorporatedArticle = new RegExp(
  `^§\\s*(?=${incorporatedArticleAddress.source})`,
  'iu',
);
const labelPattern =
  /^(?:§\s*\d+(?:\s*[a-zæøå](?![\p{L}\p{N}]))?(?:\s*[-–]\s*\d+(?:\s*[a-zæøå](?![\p{L}\p{N}]))?)*|(?:[\p{L}\p{N}]+\/(?:p\d+\/)?)?(?:artikkel\s*|art\.\s*|a)\d+(?:[a-z](?![\p{L}\p{N}]))?|§?\d+[a-zæøå]?(?:[-–]\d+[a-zæøå]?)*)(?=$|[\s,_/])/iu;
/** Printed ledd number with an optional list letter: `(2)`, `(2) a`, `(2) a)`. */
const printedStep = /^\((\d+)\)(?:\s+([a-zæøå])\)?(?=$|[\s,]))?(?=$|[\s,])/iu;
const slashStep = /^\/(?:(bokstav)\/([a-zæøå])|(ledd|setning|nr|nummer)\/(\d+))(?=$|[\s_/])/iu;
const wordStep =
  /^(nr\.?\s*(\d+)|bokstav\s+([a-zæøå])\)?|([\p{L}]+|\d+\.?)\s+(ledd|setning|punktum|pkt\.?)|_(l|n|b|s)(\d+|[a-zæøå]))(?=$|[\s,_/])/iu;

/** Read the subdivision step at the start of `rest`; a printed `(2) a` yields its ledd and letter. */
function readStep(rest: string): { steps: PartStep[]; length: number } | undefined {
  const printed = printedStep.exec(rest);
  if (printed) {
    const value = Number(printed[1]);
    if (!Number.isSafeInteger(value) || value < 1) return undefined;
    const letter = printed[2]?.toLowerCase();
    return {
      steps: [
        { kind: 'ledd', value },
        ...(letter ? [{ kind: 'bokstav' as const, value: letter }] : []),
      ],
      length: printed[0].length,
    };
  }
  const slash = slashStep.exec(rest);
  if (slash) {
    const length = slash[0].length;
    if (slash[1] && slash[2]) {
      return { steps: [{ kind: 'bokstav', value: slash[2].toLowerCase() }], length };
    }
    const value = Number(slash[4]);
    const stepKind = slash[3] ? stepKinds.get(slash[3].toLowerCase()) : undefined;
    if (!stepKind || !Number.isSafeInteger(value) || value < 1) return undefined;
    return { steps: [{ kind: stepKind, value }], length };
  }
  const step = wordStep.exec(rest);
  if (!step) return undefined;
  const length = step[0].length;
  const [, , number, letter, count, kind, shortKind, shortValue] = step;
  const short = shortKind?.toLowerCase();
  if (letter || short === 'b') {
    const value = (letter ?? shortValue)?.toLowerCase();
    if (!value || !/^[a-zæøå]$/.test(value)) return undefined;
    return { steps: [{ kind: 'bokstav', value }], length };
  }
  const value = count
    ? (ordinal.get(count.toLowerCase()) ?? Number.parseInt(count, 10))
    : Number(number ?? shortValue);
  if (!Number.isSafeInteger(value) || value < 1) return undefined;
  const stepKind = kind
    ? stepKinds.get(kind.toLowerCase())
    : short === 'l'
      ? 'ledd'
      : short === 's'
        ? 'setning'
        : 'nr';
  return stepKind ? { steps: [{ kind: stepKind, value }], length } : undefined;
}

/** Convert an exact section, chapter, article, or source-anchor spelling to a locator. */
export function parsePartLocator(source: string): PartLocator | undefined {
  let rest = source.trim().normalize('NFC').replace(/^#/, '').replace(/[‐‑—]/gu, '-');
  if (rest.startsWith('§') && rest.includes('/'))
    rest = rest.replace(markedIncorporatedArticle, '');
  const chapterPath: string[] = [];
  let group = groupPattern.exec(rest);
  while (group?.[0]) {
    chapterPath.push(normalizePartLabel(group[0]));
    rest = rest.slice(group[0].length).replace(/^[\s,;/:.]+/, '');
    group = groupPattern.exec(rest);
  }
  if (!rest) {
    const label = chapterPath.pop();
    return label ? { label, ...(chapterPath.length && { chapterPath }) } : undefined;
  }
  const match = labelPattern.exec(rest);
  if (!match) return undefined;
  const label = normalizePartLabel(match[0]);
  rest = rest.slice(match[0].length);
  const tail: PartStep[] = [];
  const kinds = new Set<PartStep['kind']>();
  for (;;) {
    // Steps are separated by whitespace and at most one comma (`§ 14-9, annet ledd, bokstav a`).
    rest = rest.trimStart();
    const comma = rest.startsWith(',');
    if (comma) rest = rest.slice(1).trimStart();
    if (!rest) break;
    const step = readStep(rest);
    if (!step) return undefined;
    // A comma can return to any earlier level in a list, including either level of `(2) a`.
    for (const part of step.steps) {
      if (comma && kinds.has(part.kind)) return undefined;
      kinds.add(part.kind);
      tail.push(part);
    }
    rest = rest.slice(step.length);
  }
  return { label, ...(chapterPath.length && { chapterPath }), ...(tail.length && { tail }) };
}
