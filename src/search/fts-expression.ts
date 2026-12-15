/** @fileoverview Compile supported Norwegian full-text expressions to bound FTS5 MATCH values. @module search/fts-expression */
import { serviceUnavailable, validationError } from '@cyanheads/mcp-ts-core/errors';
import { openSqliteHandle } from '@cyanheads/mcp-ts-core/mirror';

/**
 * JavaScript uses newer Unicode categories than the mirror's unicode61 tokenizer.
 * On a one-token row, the concatenated phrase x + "operand" matches only when
 * the operand contributes zero tokens. Keep the probe independent of mirror readiness.
 */
async function prepareTokenCheck() {
  const probe = await openSqliteHandle(':memory:');
  probe.exec(`CREATE VIRTUAL TABLE sample USING fts5(word,tokenize='unicode61 remove_diacritics 0');
    INSERT INTO sample VALUES ('x');`);
  return probe.prepare('SELECT 1 FROM sample WHERE sample MATCH ?');
}

// A missing SQLite driver must not prevent tool discovery or mirror diagnostics.
let tokenCheck: ReturnType<typeof prepareTokenCheck> | undefined;
function getTokenCheck() {
  tokenCheck ??= prepareTokenCheck().catch((cause: unknown) => {
    tokenCheck = undefined;
    throw serviceUnavailable(
      'The full-text tokenizer could not open. Inspect norlaw_list_reference with topic "freshness".',
      { reason: 'mirror_not_ready', retryable: true },
      { cause },
    );
  });
  return tokenCheck;
}

/** Recovery guidance shared by the tool declaration and expression errors. */
export const ftsQueryHint =
  'Use words, a quoted phrase, prefix*, parentheses, or binary AND, OR and NOT between terms. Each operand needs an indexable term.';

function invalid(at: number, token?: string): never {
  throw validationError(
    token === undefined
      ? `Unexpected end of full-text expression at position ${at + 1}.`
      : `Unexpected token ${JSON.stringify(token)} at position ${at + 1} of the full-text expression.`,
    {
      reason: 'invalid_fts_query',
      recovery: { hint: ftsQueryHint },
    },
  );
}
/** Quotes every operand and permits only the documented operators. */
export async function ftsExpression(query: string): Promise<string> {
  let tokenless: Awaited<typeof tokenCheck>;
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
    const operand = t[0] === '«' ? t.slice(1, -1).replaceAll('"', '""') : t;
    const phrase = t[0] === '"' ? t : `"${operand}"`;
    if (t.includes('\0')) invalid(start, t);
    if (!/[a-zA-Z0-9]/.test(t)) {
      tokenless ??= await getTokenCheck();
      if (tokenless.get(`x + ${phrase}`)) invalid(start, t);
    }
    parts.push(phrase);
    expectTerm = false;
    suffixAllowed = true;
  }
  if (depth || expectTerm) invalid(at);
  return parts.join(' ');
}
