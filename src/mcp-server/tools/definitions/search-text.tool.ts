/** @fileoverview Search active legislation with ranked FTS5 provision hits. @module tools/search-text */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import {
  type DocumentRow,
  documentSummary,
  sourceBuildSchema,
  summarySchema,
} from '../../../lookup/document-row.js';

import { parsePartLocator } from '../../../lookup/parse-part-locator.js';
import { groupLabel, parseSectionFilter } from '../../../lookup/parse-section-filter.js';
import { resolveDocument } from '../../../lookup/resolve-document.js';
import { withMirrorSnapshot } from '../../../mirror/legislation-mirror.js';
import {
  baseFilters,
  celexFilter,
  effectiveScope,
  gazetteCelexHint,
  optionalText,
  page,
  pageFields,
  paging,
  readOnly,
  searchFilters,
  where,
} from '../../../search/filters.js';
import { ftsExpression, ftsQueryHint } from '../../../search/fts-expression.js';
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
    snippet: z
      .string()
      .describe('Source excerpt, with text-query matches marked when a query is supplied.'),
    wholeBody: z.boolean().describe('The source passage is the whole document body.'),
  })
  .describe('Ranked passage match with a locator for the source text.');
const groupSchema = z
  .object({
    document: summarySchema.describe('Exact matched record.'),
    hits: z.array(hitSchema).describe('Hits belonging to this record.'),
  })
  .describe('Exact source document and its hits on this page.');
const textRanking =
  'Heading and body matches rank ahead of title-only matches, each ordered by local FTS5 BM25 (title 4, heading 2, body 1). Documents with only title matches return one hit at the earliest source position. Excerpts show matching body or heading text when present, otherwise the matching title, marking hits with ⟦ and ⟧.';
const contentHitSql =
  "(bm25(search_fts,0,1,1)<0 AND NOT (b.heading IS NULL AND b.label IS NULL AND rtrim(b.plain_text,'.')=rtrim(d.title,'.')))";
const conjunction = new Intl.ListFormat('en', { type: 'conjunction' });
const linkedPassage = `b.searchable=1 AND b.plain_text<>'' AND EXISTS (
  SELECT 1 FROM json_each(b.data,'$.links') link WHERE link.value ->> '$.celex'=?
)`;
export const searchText = tool('norlaw_search_text', {
  title: 'Search Norwegian legislation text',
  annotations: readOnly,
  description:
    'Search titles, headings and provision text, or find passages with authored links. Supply query, cites, or celex in any combination. All criteria must match the same passage. Read it with norlaw_get_provision using the returned recordId and locator.',
  input: z.strictObject({
    ...searchFilters,
    ...paging,
    limit: paging.limit.describe('Ranked passage hits per page, capped at 200. Defaults to 25.'),
    offset: paging.offset.describe('Ranked passage hits to skip before grouping by document.'),
    query: optionalText.describe(
      'Search words, phrases in double quotes or «guillemets», prefixes with *, and groups using uppercase AND, OR and binary NOT. Each operand needs an indexable term. Outside phrases, §, periods, commas, slashes, question marks and colons followed by whitespace separate terms. Supply query, cites, or celex in any combination.',
    ),
    celex: optionalText.describe(
      'Require an authored passage link to a European Union act by CELEX number, such as 32016R0679. Gazette text can mention an act without an indexed link.',
    ),
    cites: z
      .strictObject({
        document: z
          .string()
          .trim()
          .min(1)
          .describe(
            'Cited instrument name, record ID, or citation with an optional whole section, such as arbeidsmiljøloven § 14-9.',
          ),
        section: optionalText.describe(
          'Whole target section, such as § 14-9. If document already names a section, both must identify the same section.',
        ),
      })
      .optional()
      .describe(
        'Require an authored source link to this instrument or a whole section. Supply only an instrument name or ID to match any link to it.',
      ),
    documents: z
      .array(z.string().trim().min(1))
      .min(1)
      .optional()
      .describe(
        'Restrict to these document citations or record IDs. Each document is searched whole: a part in a citation, such as § 14-9, is not applied, and a notice reports it.',
      ),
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
          .describe('A source document or citation target that could not be resolved.'),
      )
      .describe('Source document filters and citation targets unavailable to the search.'),
  }),
  enrichment: {
    notice: z
      .string()
      .optional()
      .describe(
        'Guidance when there are no hits, and on parts in documents entries, which are searched whole.',
      ),
  },
  errors: [
    {
      reason: 'missing_search_criteria',
      code: JsonRpcErrorCode.ValidationError,
      when: 'No query, cites, or celex criterion was provided.',
      recovery: 'Provide query, cites, or celex in any combination.',
    },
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
      when: 'The legalArea filter has no searchable terms.',
      recovery:
        'Omit legalArea or choose a value from norlaw_list_reference with topic legal_areas.',
      thrownBy: 'service',
    },
    {
      reason: 'invalid_section_filter',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The cited section includes a subdivision or chapter path.',
      recovery: 'Supply only the section label, such as § 4 or 14-9.',
      thrownBy: 'service',
    },
    {
      reason: 'invalid_citation_target',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A citation target includes a chapter, subdivision, element anchor, or unrecognized section.',
      recovery: 'Supply an instrument or one whole section, such as arbeidsmiljøloven § 14-9.',
    },
    {
      reason: 'conflicting_cited_sections',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The document citation and the section field name different sections.',
      recovery: 'Use the same whole section in both fields or specify it in one field.',
    },
    {
      reason: 'invalid_fts_query',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The expression uses unsupported syntax or an operand has no indexable term.',
      recovery: ftsQueryHint,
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
  async handler(i, ctx) {
    if (!i.query && !i.cites && !i.celex)
      throw ctx.fail('missing_search_criteria', 'Supply at least one of query, cites, or celex.');
    const expression = i.query && (await ftsExpression(i.query));
    const section = i.cites?.section && parseSectionFilter(i.cites.section);
    const explicit = i.cites?.section && parsePartLocator(i.cites.section);
    const scope = effectiveScope(i);
    const documents = baseFilters(i, scope);
    const celex = i.celex && celexFilter(documents, i.celex);
    return withMirrorSnapshot((db, freshness) => {
      const cited = i.cites && resolveDocument(db, i.cites.document, { crossEdition: true });
      const embedded = cited?.provision;
      if (
        cited?.unparsedPart ||
        (embedded &&
          (embedded.tail ||
            embedded.chapterPath ||
            embedded.elementId ||
            groupLabel.test(embedded.label))) ||
        (i.cites?.section && (!explicit || groupLabel.test(explicit.label)))
      ) {
        throw ctx.fail(
          'invalid_citation_target',
          'The citation target must identify an instrument or one whole section.',
        );
      }
      const embeddedSections = embedded && parseSectionFilter(embedded.label);
      if (section && embeddedSections && !section.some((key) => embeddedSections.includes(key))) {
        throw ctx.fail('conflicting_cited_sections', 'The two citation target sections differ.');
      }
      const sections = section ?? embeddedSections;
      const context = resultContext(freshness, scope.families, 'complete');
      const ids: number[] = [];
      const wholeParts: string[] = [];
      const unresolved: {
        input: string;
        reason: string;
        candidates: ReturnType<typeof documentSummary>[];
      }[] = [];
      for (const doc of i.documents ?? []) {
        const r = resolveDocument(db, doc, { edition: scope.edition });
        if (r.found) {
          ids.push(r.document.id);
          if (r.provision !== undefined || r.unparsedPart !== undefined) wholeParts.push(doc);
        } else
          unresolved.push({
            input: doc,
            reason: r.reason,
            candidates: r.candidates.map(documentSummary),
          });
      }
      if (i.documents)
        where(documents, 'd.id IN (SELECT value FROM json_each(?))', JSON.stringify(ids));
      const p = celex
        ? { clauses: [...documents.clauses], params: [...documents.params] }
        : documents;
      if (celex) where(p, linkedPassage, celex);
      if (expression) where(p, 'search_fts MATCH ?', expression);
      let targetNotice: string | undefined;
      if (i.cites && cited) {
        if (cited.found) {
          const target = 'SELECT part_id FROM part_links WHERE target_ref_id=?';
          if (sections) {
            where(
              p,
              `b.id IN (${target} AND section_key IN (SELECT value FROM json_each(?)))`,
              cited.document.work_key,
              JSON.stringify(sections),
            );
          } else {
            where(p, `b.id IN (${target})`, cited.document.work_key);
          }
        } else {
          unresolved.push({
            input: i.cites.document,
            reason: cited.reason,
            candidates: cited.candidates.map(documentSummary),
          });
          targetNotice = cited.notice;
          where(p, '0');
        }
      }
      const source = expression ? 'search_fts JOIN parts b ON b.id=search_fts.rowid' : 'parts b';
      const from = ` FROM ${source} JOIN active_documents d ON d.id=b.doc_id WHERE ${p.clauses.join(' AND ')}`;
      const countSql = expression
        ? `WITH matched AS MATERIALIZED (
              SELECT d.id AS doc_id, ${contentHitSql} AS content_hit${from}
            )
            SELECT COALESCE(SUM(CASE WHEN content_hits>0 THEN content_hits ELSE 1 END),0) AS n
            FROM (SELECT SUM(content_hit) AS content_hits FROM matched GROUP BY doc_id)`
        : `SELECT COUNT(*) AS n${from}`;
      const total = db.prepare<{ n: number }>(countSql).get(...p.params)?.n ?? 0;
      const pagination = page(total, i.limit, i.offset, 200);
      type Row = DocumentRow & {
        heading: string | null;
        label: string | null;
        source_path: string;
        excerpt: string;
      };
      let rows: Row[] = [];
      if (i.offset < total) {
        const sql = expression
          ? `WITH matched AS MATERIALIZED (
                SELECT b.id AS part_id, d.id AS doc_id, bm25(search_fts,4,2,1) AS score,
                  ${contentHitSql} AS content_hit, d.ref_id, d.dok_id, d.record_id, b.position${from}
              ),
              collapsed AS (
                SELECT part_id, doc_id, score, content_hit, ref_id, dok_id, record_id, position,
                  ROW_NUMBER() OVER (PARTITION BY doc_id ORDER BY content_hit DESC, position ASC) AS doc_rn
                FROM matched
              ),
              ranked AS MATERIALIZED (
                SELECT part_id, doc_id, score, content_hit, ref_id, dok_id, record_id, position
                FROM collapsed
                WHERE content_hit=1 OR doc_rn=1
                ORDER BY content_hit DESC, score, ref_id, dok_id, record_id, position LIMIT ? OFFSET ?
              )
              SELECT d.*, b.heading, b.label, b.source_path,
                (SELECT CASE
                  WHEN ranked.content_hit=0 THEN snippet(search_fts,0,'⟦','⟧',' … ',24)
                  WHEN bm25(search_fts,0,0,1)<0 THEN snippet(search_fts,2,'⟦','⟧',' … ',24)
                  ELSE snippet(search_fts,1,'⟦','⟧',' … ',24)
                END FROM search_fts
                 WHERE search_fts.rowid=ranked.part_id AND search_fts MATCH ?) AS excerpt
              FROM ranked JOIN parts b ON b.id=ranked.part_id
              JOIN active_documents d ON d.id=ranked.doc_id
              ORDER BY ranked.content_hit DESC, ranked.score, ranked.ref_id, ranked.dok_id, ranked.record_id, ranked.position`
          : `SELECT d.*, b.heading, b.label, b.source_path,
                  CASE WHEN substr(b.plain_text,241,1)<>'' THEN substr(b.plain_text,1,240)||' …'
                  ELSE b.plain_text END AS excerpt${from}
                  ORDER BY d.ref_id, d.dok_id, d.record_id, b.position LIMIT ? OFFSET ?`;
        const params = [...p.params, pagination.limit, i.offset];
        if (expression) params.push(expression);
        rows = db.prepare<Row>(sql).all(...params);
      }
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
      const listed = conjunction.format(wholeParts.map((doc) => `"${escapeMarkdownInline(doc)}"`));
      const partNotice = wholeParts.length
        ? `Searched each document whole: documents does not filter by part, so ${wholeParts.length === 1 ? `the part in ${listed} was` : `the parts in ${listed} were`} not applied. Read a part with norlaw_get_provision.`
        : undefined;
      let empty: string | undefined;
      if (total === 0) {
        if (targetNotice) empty = targetNotice;
        else if (i.documents && ids.length === 0) {
          empty = 'Resolve the source documents in unresolved or remove the documents filter.';
        } else if (celex) {
          const scoped = `FROM active_documents d WHERE ${documents.clauses.join(' AND ')}`;
          if (!db.prepare(`SELECT 1 ${scoped} LIMIT 1`).get(...documents.params)) {
            empty =
              'No indexed CELEX link matches the document filters. Check the number or widen the document scope.';
          } else if (
            (expression || i.cites) &&
            db
              .prepare(
                `SELECT 1 ${scoped} AND EXISTS (SELECT 1 FROM parts b WHERE b.doc_id=d.id AND ${linkedPassage}) LIMIT 1`,
              )
              .get(...documents.params, celex)
          ) {
            empty =
              'There are linked passages in this scope. Broaden or remove the other passage criteria.';
          } else {
            empty =
              'Matching records have no searchable passage linked to this EU act. Use norlaw_search_documents with the same celex and amendingActs set to include.';
          }
        } else if (i.cites) {
          const linkNotice = sections
            ? 'Check the source scope and filters, or supply only the instrument name or ID to find any link to it.'
            : 'Check the source scope and filters for passages linking to the cited instrument.';
          empty = expression ? `Try a broader text query. ${linkNotice}` : linkNotice;
        } else {
          empty = 'Try Bokmål or Nynorsk spelling, a word prefix with *, or a wider status filter.';
        }
      }
      const gazetteNotice =
        total === 0 && celex && scope.edition === 'promulgated' ? gazetteCelexHint : undefined;
      const notice = [partNotice, empty, gazetteNotice]
        .filter((text) => text !== undefined)
        .join(' ');
      if (notice) ctx.enrich.notice(notice);
      return {
        ...context,
        ...pagination,
        groups: [...groups.values()],
        unresolved,
        edition: scope.edition,
        status: scope.status,
        ranking: expression
          ? textRanking
          : 'Document identity and source position. Excerpts show the start of the citing passage without match marks.',
      };
    });
  },
  format: formatResult,
});
