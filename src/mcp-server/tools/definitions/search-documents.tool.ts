/** @fileoverview Filter legislation by published metadata. @module tools/search-documents */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { normalizeAlias } from '../../../domain/identity.js';
import {
  type DocumentRow,
  documentMetadata,
  documentSummary,
  ministriesSchema,
  statusBasisFor,
  statusBasisSchema,
  summarySchema,
} from '../../../lookup/document-row.js';
import { withMirrorSnapshot } from '../../../mirror/legislation-mirror.js';
import {
  baseFilters,
  dateRange,
  effectiveScope,
  ministryFilter,
  optionalText,
  page,
  pageFields,
  paging,
  readOnly,
  searchFilters,
  where,
} from '../../../search/filters.js';
import { formatResult, resultContext, resultFields } from '../../../shared/result.js';

const input = z.strictObject({
  ...searchFilters,
  ...paging,
  limit: paging.limit.describe('Document records per page, capped at 500. Defaults to 25.'),
  query: optionalText.describe(
    'Match every query word against the title, short title or abbreviation.',
  ),
  amendingActs: z
    .enum(['exclude', 'include', 'only'])
    .default('exclude')
    .describe(
      'Exclude amending acts by default, include them along with other acts, or return only amending acts.',
    ),
  ministry: optionalText.describe('Exact ministry name, case-insensitive.'),
  appliesTo: optionalText.describe('Place tokens from the published applicability field.'),
  celex: optionalText.describe('CELEX number of a cited European Union act.'),
  promulgation: dateRange.optional().describe('Promulgation date range.'),
  inForce: dateRange.optional().describe('Range containing a recorded commencement date.'),
  sort: z
    .enum(['date', 'last_change', 'title'])
    .default('date')
    .describe('Sort by newest promulgation date, newest last change, or title alphabetically.'),
});
const item = summarySchema
  .extend({
    ministry: z.string().optional().describe('Issuing ministry.'),
    ministries: ministriesSchema,
    subunit: z.string().optional().describe('Issuing subunit.'),
    appliesTo: z.string().optional().describe('Published geographical applicability.'),
    promulgationDate: z.string().optional().describe('Promulgation date.'),
    journalNumber: z.string().optional().describe('Gazette journal number.'),
    legalAreas: z
      .array(
        z
          .object({
            code: z.string().describe('Area code.'),
            name: z.string().optional().describe('Area name.'),
          })
          .describe('A published legal area code and its label when present.'),
      )
      .describe('Assigned legal areas.'),
    statusBasis: statusBasisSchema,
  })
  .describe('Matching document summary and published metadata.');
export const searchDocuments = tool('norlaw_search_documents', {
  title: 'Search Norwegian legislation by metadata',
  annotations: readOnly,
  description:
    'Find Norwegian legislation by title, abbreviation, kind, legal area, ministry, place, commencement or European Union citation. Use norlaw_search_text for words inside provisions.',
  input,
  output: z.object({
    ...resultFields,
    ...pageFields,
    items: z.array(item).describe('Matching legislation records.'),
    filters: z.record(z.string(), z.json()).describe('Effective search filters and ordering.'),
  }),
  enrichment: {
    notice: z.string().optional().describe('Guidance for a zero-result search.'),
  },
  errors: [
    {
      reason: 'invalid_celex',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The CELEX identifier is malformed.',
      recovery: 'Supply a CELEX identifier such as 32016R0679.',
    },
    {
      reason: 'empty_terms',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The query or place filter has no searchable terms.',
      recovery: 'Include at least one letter or digit in the filter.',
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
    const scope = effectiveScope(i);
    return withMirrorSnapshot((db, freshness) => {
      const context = resultContext(freshness, scope.families, 'complete');
      const p = baseFilters(i, scope);
      if (i.amendingActs !== 'include') where(p, 'd.amending=?', i.amendingActs === 'only' ? 1 : 0);
      if (i.ministry) ministryFilter(p, i.ministry);
      if (i.celex) {
        if (!/^[0-9][0-9]{4}[A-Z]{1,2}[0-9]{4}(?:[A-Z0-9()_-]+)?$/i.test(i.celex))
          throw ctx.fail('invalid_celex', 'Use a CELEX identifier such as 32016R0679.');
        where(p, 'd.id IN (SELECT doc_id FROM celex_links WHERE value=?)', i.celex.toUpperCase());
      }
      for (const [value, table, column] of [
        [i.query, 'title_terms', 'term'],
        [i.appliesTo, 'place_terms', 'value'],
      ] as const) {
        if (value) {
          const normalized = normalizeAlias(value);
          if (!normalized)
            throw ctx.fail('empty_terms', 'Supply at least one letter or digit in search terms.');
          // Each document has at most one indexed row per token.
          where(
            p,
            `d.id IN (
              WITH requested AS (SELECT value FROM json_each(?))
              SELECT terms.doc_id FROM requested
              CROSS JOIN ${table} terms ON terms.${column}=requested.value
              GROUP BY terms.doc_id HAVING COUNT(*)=(SELECT COUNT(*) FROM requested)
            )`,
            JSON.stringify([...new Set(normalized.split(' '))]),
          );
        }
      }
      if (i.promulgation?.from) where(p, 'd.promulgation_date>=?', i.promulgation.from);
      if (i.promulgation?.to) where(p, 'd.promulgation_date<=?', i.promulgation.to);
      if (i.inForce?.from || i.inForce?.to)
        where(
          p,
          'EXISTS (SELECT 1 FROM in_force_dates f WHERE f.doc_id=d.id AND f.value BETWEEN ? AND ?)',
          i.inForce.from ?? '0000-01-01',
          i.inForce.to ?? '9999-12-31',
        );
      const from = ` FROM active_documents d WHERE ${p.clauses.join(' AND ')}`;
      const total =
        db.prepare<{ n: number }>(`SELECT COUNT(*) AS n${from}`).get(...p.params)?.n ?? 0;
      const pagination = page(total, i.limit, i.offset, 500);
      const sort = {
        date: 'd.promulgation_date DESC NULLS LAST',
        last_change: 'd.last_change_date DESC NULLS LAST',
        title: 'd.title_key ASC',
      }[i.sort];
      const rows = db
        .prepare<DocumentRow>(
          `SELECT d.*${from} ORDER BY ${sort}, d.ref_id,d.dok_id,d.record_id LIMIT ? OFFSET ?`,
        )
        .all(...p.params, pagination.limit, i.offset);
      const items = rows.map((row) => {
        const m = documentMetadata(row);
        return {
          ...documentSummary(row),
          ministry: m.ministry,
          ministries: m.ministries,
          subunit: m.subunit,
          legalAreas: m.legalAreas,
          promulgationDate: m.promulgationDate,
          journalNumber: m.journalNumber,
          appliesTo: m.appliesTo,
          statusBasis: statusBasisFor(m.edition),
        };
      });
      const filters = Object.fromEntries(
        Object.entries({ ...i, edition: scope.edition, status: scope.status }).filter(
          ([, v]) => v !== undefined,
        ),
      ) as Record<string, z.core.util.JSONType>;
      if (total === 0) {
        const legalAreaHint = i.legalArea
          ? 'Remove the legal-area filter, which is sparse on regulations. '
          : '';
        ctx.enrich.notice(
          `${legalAreaHint}Try a broader status, a title in Bokmål or Nynorsk, or norlaw_search_text for words inside a document.`,
        );
      }
      return { ...context, ...pagination, items, filters };
    });
  },
  format: formatResult,
});
