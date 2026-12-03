/** @fileoverview Compile supported Norwegian full-text expressions to bound FTS5 MATCH values. @module search/fts-expression */
import { validationError } from '@cyanheads/mcp-ts-core/errors';

function invalid(at: number, token?: string): never {
  throw validationError(
    token === undefined
      ? `Unexpected end of full-text expression at position ${at + 1}.`
      : `Unexpected token ${JSON.stringify(token)} at position ${at + 1} of the full-text expression.`,
    {
      reason: 'invalid_fts_query',
      recovery: {
        hint: 'Use words, a quoted phrase, prefix*, parentheses, or binary AND, OR and NOT between terms.',
      },
    },
  );
}
/** Quotes every operand and permits only the documented operators. */
export function ftsExpression(query: string): string {
  const token = /[\p{L}\p{N}_-]+|([\s§.,/?]+|:(?=\s))|"(?:[^"]|"")*"|«[^«»]*»|[()*]/uy;
  const parts: string[] = [];
  let depth = 0;
  let expectTerm = true;
  let suffixAllowed = false;
  let at = 0;
  while (at < query.length) {
    token.lastIndex = at;
    const m = token.exec(query);
    if (!m) invalid(at, query.slice(at).match(/^./su)?.[0]);
    const t = m[0];
    const start = at;
    at = token.lastIndex;
    if (m[1]) {
      suffixAllowed = false;
      continue;
    }
    if (t === '*') {
      if (!suffixAllowed) invalid(start, t);
      parts[parts.length - 1] += '*';
      suffixAllowed = false;
      continue;
    }
    suffixAllowed = false;
    if (t === ')') {
      if (!depth || expectTerm) invalid(start, t);
      depth--;
      parts.push(t);
      continue;
    }
    if (t === 'AND' || t === 'OR' || t === 'NOT') {
      if (expectTerm) invalid(start, t);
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
    if (t === '""' || t === '«»') invalid(start, t);
    const operand = t[0] === '«' ? t.slice(1, -1).replaceAll('"', '""') : t;
    parts.push(t[0] === '"' ? t : `"${operand}"`);
    expectTerm = false;
    suffixAllowed = true;
  }
  if (depth || expectTerm) invalid(at);
  return parts.join(' ');
}
