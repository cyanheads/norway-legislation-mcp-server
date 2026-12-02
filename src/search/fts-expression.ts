/** @fileoverview Compile supported Norwegian full-text expressions to bound FTS5 MATCH values. @module search/fts-expression */
import { validationError } from '@cyanheads/mcp-ts-core/errors';

function invalid(): never {
  throw validationError('Invalid full-text expression.', {
    reason: 'invalid_fts_query',
    recovery: {
      hint: 'Use words, a quoted phrase, prefix*, parentheses, or binary AND, OR and NOT between terms.',
    },
  });
}
/** Quotes every operand and permits only the documented operators. */
export function ftsExpression(query: string): string {
  const token = /(?<separator>[\s§]+)|"(?:[^"]|"")*"|\(|\)|[\p{L}\p{N}_-]+|\*/guy;
  const parts: string[] = [];
  let depth = 0;
  let expectTerm = true;
  let suffixAllowed = false;
  let at = 0;
  while (at < query.length) {
    token.lastIndex = at;
    const m = token.exec(query);
    if (!m) invalid();
    const t = m[0];
    at = token.lastIndex;
    if (m.groups?.separator) {
      suffixAllowed = false;
      continue;
    }
    if (t === '*') {
      if (!suffixAllowed) invalid();
      parts[parts.length - 1] += '*';
      suffixAllowed = false;
      continue;
    }
    suffixAllowed = false;
    if (t === ')') {
      if (!depth || expectTerm) invalid();
      depth--;
      parts.push(t);
      continue;
    }
    if (t === 'AND' || t === 'OR' || t === 'NOT') {
      if (expectTerm) invalid();
      parts.push(t);
      expectTerm = true;
      continue;
    }
    if (!expectTerm) parts.push('AND');
    if (t === '(') {
      depth++;
      parts.push(t);
      expectTerm = true;
      continue;
    }
    if (t === '""') invalid();
    parts.push(t.startsWith('"') ? t : `"${t}"`);
    expectTerm = false;
    suffixAllowed = true;
  }
  if (depth || expectTerm) invalid();
  return parts.join(' ');
}
