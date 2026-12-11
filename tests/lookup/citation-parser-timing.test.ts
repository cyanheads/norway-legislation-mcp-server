/** @fileoverview Linear-time bounds for the citation and part parsers on caller-sized input. @module tests/lookup/citation-parser-timing.test */

import { describe, expect, it } from 'vitest';
import { parseDocumentCitation } from '@/lookup/parse-document-citation.js';
import { parsePartLocator } from '@/lookup/parse-part-locator.js';

const base = 5_000;
/** Thread CPU per input character; linear runs use a small fraction of it on either runtime. */
const microsPerChar = 0.25;
const fill = (unit: string, length: number) =>
  unit.repeat(Math.ceil(length / unit.length)).slice(0, length);

/** Least thread-CPU µs per call over a batch, so one collection pause cannot read as growth. */
function cpuPerCall(run: () => unknown, length: number): number {
  const calls = Math.max(1, Math.round((40 * base) / length));
  const start = process.threadCpuUsage();
  for (let call = 0; call < calls; call++) run();
  const used = process.threadCpuUsage(start);
  return (used.user + used.system) / calls;
}

/**
 * Doubles the input from 10k and checks each size before the next, so a quadratic regression fails at
 * once instead of running the largest step. Each size is paired with a fresh baseline measurement and
 * the least of several pairs is kept: growth stays under 4× the length ratio, below 256 over the full
 * 64× span, and the larger input stays under its absolute CPU bound.
 */
function expectLinear(
  parse: (input: string) => unknown,
  make: (length: number) => string,
  max: number,
) {
  const small = make(base);
  for (let length = 2 * base; length <= max; length *= 2) {
    const input = make(length);
    let growth = Number.POSITIVE_INFINITY;
    let least = Number.POSITIVE_INFINITY;
    for (let attempt = 0; attempt < 5; attempt++) {
      const baseline = cpuPerCall(() => parse(small), base);
      const measured = cpuPerCall(() => parse(input), length);
      least = Math.min(least, measured);
      growth = Math.min(growth, measured / Math.max(baseline, 1));
    }
    expect(least, `${length} characters`).toBeLessThan(length * microsPerChar);
    expect(growth, `${length} characters`).toBeLessThan((4 * length) / base);
  }
}

const fullSpan = 64 * base;
/** Bun's regex engine changes mode on this shape between 40k and 60k characters, on linear work. */
const belowBunRegexSwitch = 8 * base;

describe('parsePartLocator stays linear', () => {
  for (const [name, make, max] of [
    [
      'repeated dash groups before a failing boundary',
      (n) => `§ 1${fill('-1', n)}x`,
      belowBunRegexSwitch,
    ],
    ['a run of comma separators', (n) => `§ 1${fill(', ', n)}`, fullSpan],
    ['repeated steps without commas', (n) => `§ 1${fill(' annet ledd', n)}`, fullSpan],
    ['a printed ledd before a long space run', (n) => `§ 1 (2)${fill(' ', n)}ab`, fullSpan],
    ['an ordinal before a long space run', (n) => `§ 1 annet${fill(' ', n)}x`, fullSpan],
    ['nr before a long space run', (n) => `§ 1 nr.${fill(' ', n)}x`, fullSpan],
    ['one long line ending in a break', (n) => `${fill('§1 x', n)}\ny`, fullSpan],
    ['breaks throughout', (n) => `§ 1${fill('  \r\n', n)}x`, fullSpan],
  ] satisfies [string, (n: number) => string, number][]) {
    it(name, { timeout: 0 }, () => expectLinear(parsePartLocator, make, max));
  }
});

describe('parseDocumentCitation stays linear', () => {
  for (const [name, make] of [
    ['an instrument word before a long space run', (n) => `lov ${fill(' ', n)}x`],
    ['res. before a long space run', (n) => `res.${fill(' ', n)}x`],
    ['kgl. before a long space run', (n) => `kgl.${fill(' ', n)}x`],
    ['kongelig before a long space run', (n) => `kongelig${fill(' ', n)}x`],
    ['a month-like letter run without a year', (n) => `res. 1 ${fill('a', n)}`],
    ['a month-like letter run before a year', (n) => `lov 1 ${fill('a', n)} 2020`],
    ['repeated av', (n) => `lov av${fill(' av', n)} 1 juni 2020`],
    ['nr before a long space run', (n) => `lov 1 des 2020 nr${fill(' ', n)}x`],
    ['a long number', (n) => `lov 17. juni 2005 nr. ${fill('1', n)}`],
    ['a comma before a long space run', (n) => `lov 17. juni 2005 nr. 62,${fill(' ', n)}x`],
    ['one long line ending in a break', (n) => `lov ${fill('§1 x', n)}\ny`],
    ['breaks throughout', (n) => `lov${fill('  \r\n', n)}x`],
  ] satisfies [string, (n: number) => string][]) {
    it(name, { timeout: 0 }, () => expectLinear(parseDocumentCitation, make, fullSpan));
  }
});
