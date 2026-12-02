/** @fileoverview Search active legislation with ranked FTS5 provision hits. @module tools/search-text */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  type DocumentRow,
  documentSummary,
  sourceBuildSchema,
  summarySchema,
} from '../../../lookup/document-row.js';
import { resolveDocument } from '../../../lookup/resolve-document.js';
import { withMirrorSnapshot } from '../../../mirror/legislation-mirror.js';
import {
  baseFilters,
  effectiveScope,
  page,
  pageFields,
  paging,
  readOnly,
  searchFilters,
  where,
} from '../../../search/filters.js';
import { ftsExpression } from '../../../search/fts-expression.js';
import { formatResult, resultContext, resultFields } from '../../../shared/result.js';

const hitSchema = z
  .object({
    position: z.number().describe('One-based global hit position.'),
    heading: z.string().optional().describe('Source heading.'),
    label: z.string().optional().describe('Printed provision label.'),
    locator: z
      .object({
        sourcePath: z.array(z.number()).describe('Address inside the source record.'),
        build: sourceBuildSchema.describe('Package/parser identity for this selector.'),
      })
      .describe('Pass to norlaw_get_provision with the document recordId.'),
    snippet: z.string().describe('Source excerpt with matching words marked.'),
    wholeBody: z.boolean().describe('The source passage is the whole document body.'),
  })
  .describe('Ranked passage match with a locator for the source text.');
const groupSchema = z
  .object({
    document: summarySchema.describe('Exact matched record.'),
    hits: z.array(hitSchema).describe('Hits belonging to this record.'),
  })
  .describe('Exact source document and its hits on this page.');
export const searchText = tool('norlaw_search_text', {
  title: 'Search Norwegian legislation text',
  annotations: readOnly,
  description:
    'Search document titles, provision headings and text for words, quoted phrases, prefixes with *, and parenthesized expressions using uppercase AND, OR or binary NOT. Read the source passage with norlaw_get_provision using the returned recordId and locator.',
  input: z.strictObject({
    ...searchFilters,
    ...paging,
    limit: paging.limit.describe('Ranked passage hits per page, capped at 200. Defaults to 25.'),
    offset: paging.offset.describe('Ranked passage hits to skip before grouping by document.'),
    query: z
      .string()
      .trim()
      .min(1)
      .describe(
        'Words, quoted phrases, prefixes with *, or expressions such as oppsigelse AND (frist OR varsel). An unquoted § separates terms.',
      ),
    documents: z
      .array(z.string().trim().min(1))
      .min(1)
      .optional()
      .describe('Restrict to these document citations or record IDs.'),
  }),
  output: z.object({
    ...resultFields,
    ...pageFields,
    groups: z.array(groupSchema).describe('Hits grouped after ranking and pagination.'),
    ranking: z.string().describe('Ranking and snippet conventions.'),
    edition: z.string().describe('Edition searched.'),
    status: z.string().describe('Status filter applied.'),
    unresolved: z
      .array(
        z
          .object({
            input: z.string().describe('Input citation.'),
            reason: z.string().describe('Reason it could not be uniquely resolved.'),
            candidates: z.array(summarySchema).describe('Possible matching records.'),
          })
          .describe('A requested document that could not be resolved to one record.'),
      )
      .describe('Requested document filters unavailable to this search.'),
  }),
  enrichment: {
    notice: z.string().optional().describe('Guidance when there are no hits.'),
  },
  errors: [
    {
      reason: 'invalid_fts_query',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The expression uses unsupported full-text syntax.',
      recovery:
        'Use words, a quoted phrase, prefix*, parentheses, or binary AND, OR and NOT between terms.',
      thrownBy: 'service',
    },
    {
      reason: 'incompatible_filters',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The selected kinds, edition or status cannot be combined.',
      recovery: 'Check norlaw_list_reference for compatible kinds, editions and status values.',
      thrownBy: 'service',
    },
    {
      reason: 'mirror_not_ready',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The local mirror cannot be opened or a required package has no readable build.',
      recovery: 'Call norlaw_list_reference with topic freshness to check package progress.',
      thrownBy: 'service',
      retryable: true,
    },
  ],
  handler(i, ctx) {
    const expression = ftsExpression(i.query);
    const scope = effectiveScope(i);
    return withMirrorSnapshot((db, freshness) => {
      const context = resultContext(freshness, scope.families, 'complete');
      const p = baseFilters(i, scope);
      where(p, 'search_fts MATCH ?', expression);
      const ids: number[] = [];
      const unresolved: {
        input: string;
        reason: string;
        candidates: ReturnType<typeof documentSummary>[];
      }[] = [];
      for (const doc of i.documents ?? []) {
        const r = resolveDocument(db, doc, { edition: scope.edition });
        if (r.found) ids.push(r.document.id);
        else
          unresolved.push({
            input: doc,
            reason: r.reason,
            candidates: r.candidates.map(documentSummary),
          });
      }
      if (i.documents) where(p, 'd.id IN (SELECT value FROM json_each(?))', JSON.stringify(ids));
      const from = ` FROM search_fts JOIN parts b ON b.id=search_fts.rowid JOIN active_documents d ON d.id=b.doc_id WHERE ${p.clauses.join(' AND ')}`;
      const total =
        db.prepare<{ n: number }>(`SELECT COUNT(*) AS n${from}`).get(...p.params)?.n ?? 0;
      const pagination = page(total, i.limit, i.offset, 200);
      type Row = DocumentRow & {
        heading: string | null;
        label: string | null;
        source_path: string;
        excerpt: string;
      };
      const rows =
        i.offset >= total
          ? []
          : db
              .prepare<Row>(`WITH ranked AS MATERIALIZED (
                SELECT b.id AS part_id, d.id AS doc_id, bm25(search_fts,4,2,1) AS score,
                  d.ref_id, d.dok_id, d.record_id, b.position${from}
                ORDER BY score, d.ref_id, d.dok_id, d.record_id, b.position LIMIT ? OFFSET ?
              )
              SELECT d.*, b.heading, b.label, b.source_path,
                (SELECT snippet(search_fts,-1,'⟦','⟧',' … ',24) FROM search_fts
                 WHERE search_fts.rowid=ranked.part_id AND search_fts MATCH ?) AS excerpt
              FROM ranked JOIN parts b ON b.id=ranked.part_id
              JOIN active_documents d ON d.id=ranked.doc_id
              ORDER BY ranked.score, ranked.ref_id, ranked.dok_id, ranked.record_id, ranked.position`)
              .all(...p.params, pagination.limit, i.offset, expression);
      const groups = new Map<number, z.infer<typeof groupSchema>>();
      for (const [idx, row] of rows.entries()) {
        let group = groups.get(row.id);
        if (!group) {
          group = { document: documentSummary(row), hits: [] };
          groups.set(row.id, group);
        }
        const sourcePath: number[] = JSON.parse(row.source_path);
        group.hits.push({
          position: i.offset + idx + 1,
          heading: row.heading ?? undefined,
          label: row.label ?? undefined,
          locator: { sourcePath, build: group.document.build },
          snippet: row.excerpt,
          wholeBody: sourcePath.length === 0,
        });
      }
      if (total === 0) {
        ctx.enrich.notice(
          'Try Bokmål or Nynorsk spelling, a word prefix with *, or a wider status filter.',
        );
      }
      return {
        ...context,
        ...pagination,
        groups: [...groups.values()],
        unresolved,
        edition: scope.edition,
        status: scope.status,
        ranking:
          'Local FTS5 BM25 weights title 4, heading 2 and body 1. Excerpts come from a matching title, heading or body and mark matches with ⟦ and ⟧.',
      };
    });
  },
  format: formatResult,
});
