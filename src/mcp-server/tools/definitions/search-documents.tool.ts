/** @fileoverview Filter legislation by published metadata. @module tools/search-documents */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { internalError, JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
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
  celexFilter,
  currentStatusSql,
  dateRange,
  effectiveScope,
  gazetteCelexHint,
  ministryFilter,
  ministryHint,
  normalizeDateBounds,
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
    'Match every word against the title, short title or abbreviation. Append * to a word to match its prefix.',
  ),
  amendingActs: z
    .enum(['exclude', 'include', 'only'])
    .default('exclude')
    .describe(
      'Exclude amending acts by default, include them along with other acts, or return only amending acts.',
    ),
  ministry: optionalText.describe('Exact ministry name, case-insensitive.'),
  appliesTo: optionalText.describe('Place tokens from the published applicability field.'),
  celex: optionalText.describe(
    'CELEX number of a European Union act linked in metadata or body text. Gazette text can mention an act without an indexed link.',
  ),
  promulgation: dateRange.describe('Promulgation date range.'),
  inForce: dateRange.describe('Range containing a recorded commencement date.'),
  sort: z
    .enum(['date', 'last_change', 'title', 'relevance'])
    .optional()
    .describe(
      'Title queries default to relevance: exact aliases first, then laws, then other records, newest promulgation first in each tier. Without a query the default is date. Explicit date, last_change or title orders by newest promulgation, newest change or alphabetical title.',
    ),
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
    notice: z
      .string()
      .optional()
      .describe(
        'Guidance for an empty search or a count of title matches excluded by current status.',
      ),
  },
  errors: [
    {
      reason: 'invalid_celex',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The CELEX identifier is malformed.',
      recovery: 'Supply a CELEX identifier such as 32016R0679.',
      thrownBy: 'service',
    },
    {
      reason: 'empty_terms',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The query, appliesTo, legalArea or ministry filter has no searchable terms.',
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
    const countExcluded = Boolean(i.query) && scope.status === 'current';
    const p = baseFilters(i, countExcluded ? { ...scope, status: 'any' } : scope);
    if (i.ministry) ministryFilter(p, i.ministry);
    if (i.celex) celexFilter(p, i.celex);
    return withMirrorSnapshot((db, freshness) => {
      const context = resultContext(freshness, scope.families, 'complete');
      if (i.amendingActs !== 'include') where(p, 'd.amending=?', i.amendingActs === 'only' ? 1 : 0);
      for (const [value, table, column] of [
        [i.query, 'title_terms', 'term'],
        [i.appliesTo, 'place_terms', 'value'],
      ] as const) {
        if (value) {
          const terms =
            table === 'title_terms' && value.includes('*')
              ? Array.from(
                  value.normalize('NFC').matchAll(/[\p{L}\p{N}]+(?:\*(?![\p{L}\p{N}*]))?/gu),
                  ([term]) => normalizeAlias(term) + (term.endsWith('*') ? '*' : ''),
                )
              : normalizeAlias(value).split(' ').filter(Boolean);
          if (!terms.length)
            throw ctx.fail('empty_terms', 'Supply at least one letter or digit in search terms.');
          const prefix = terms.some((term) => term.endsWith('*'));
          /** One requested prefix can match several indexed words in the same document. */
          const match = prefix
            ? `terms.${column} BETWEEN rtrim(requested.value,'*') AND replace(requested.value,'*',char(1114111))`
            : `terms.${column}=requested.value`;
          where(
            p,
            `d.id IN (
              WITH requested AS (SELECT value FROM json_each(?))
              SELECT terms.doc_id FROM requested
              CROSS JOIN ${table} terms ON ${match}
              GROUP BY terms.doc_id HAVING COUNT(${prefix ? 'DISTINCT requested.value' : '*'})=(SELECT COUNT(*) FROM requested)
            )`,
            JSON.stringify([...new Set(terms)]),
          );
        }
      }
      normalizeDateBounds(i, ctx.log);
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
      const counts = db
        .prepare<{ n: number; excluded?: number }>(
          `SELECT COUNT(*) AS n${countExcluded ? `, COUNT(*) FILTER (WHERE NOT (${currentStatusSql})) AS excluded` : ''}${from}`,
        )
        .get(...p.params);
      if (!counts) throw internalError('The document search returned no aggregate row.');
      const excluded = counts.excluded ?? 0;
      const total = counts.n - excluded;
      const pagination = page(total, i.limit, i.offset, 500);
      const order =
        i.sort === 'relevance' && !i.query ? 'date' : (i.sort ?? (i.query ? 'relevance' : 'date'));
      const sort = {
        date: 'd.promulgation_date DESC NULLS LAST',
        relevance:
          "CASE WHEN EXISTS (SELECT 1 FROM aliases a WHERE a.doc_id=d.id AND a.key=?) THEN 0 WHEN d.kind='law' THEN 1 ELSE 2 END, d.promulgation_date DESC NULLS LAST",
        last_change: 'd.last_change_date DESC NULLS LAST',
        title: 'd.title_key ASC',
      }[order];
      const rows = db
        .prepare<DocumentRow>(
          `SELECT d.*${from}${countExcluded ? ` AND ${currentStatusSql}` : ''} ORDER BY ${sort}, d.ref_id,d.dok_id,d.record_id LIMIT ? OFFSET ?`,
        )
        .all(
          ...p.params,
          ...(order === 'relevance' && i.query ? [normalizeAlias(i.query)] : []),
          pagination.limit,
          i.offset,
        );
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
        Object.entries({ ...i, edition: scope.edition, status: scope.status, sort: order }).filter(
          ([, v]) => v !== undefined,
        ),
      ) as Record<string, z.core.util.JSONType>;
      const notices: string[] = [];
      if (excluded)
        notices.push(
          `The current status filter excluded ${excluded} matching ${excluded === 1 ? 'record' : 'records'}. Set status to any to include them.`,
        );
      if (total === 0) {
        if (i.ministry) notices.push(ministryHint);
        if (i.celex && scope.edition === 'promulgated') notices.push(gazetteCelexHint);
        const legalAreaHint = i.legalArea
          ? 'Remove the legal-area filter, which is sparse on regulations. '
          : '';
        notices.push(
          `${legalAreaHint}Try a broader status, a title in Bokmål or Nynorsk, or norlaw_search_text for words inside a document.`,
        );
      }
      if (notices.length) ctx.enrich.notice(notices.join(' '));
      return { ...context, ...pagination, items, filters };
    });
  },
  format: formatResult,
});
