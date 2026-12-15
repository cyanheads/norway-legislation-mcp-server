/** @fileoverview Follow direct and delegated authority for regulations. @module tools/find-regulations */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  type DocumentRow,
  documentMetadata,
  documentSummary,
  kindSchema,
  ministriesSchema,
  statusBasisFor,
  statusBasisSchema,
  summarySchema,
} from '../../../lookup/document-row.js';
import { parseRelationshipSection, sectionFilter } from '../../../lookup/parse-section-filter.js';
import { resolveDocument } from '../../../lookup/resolve-document.js';
import { withMirrorSnapshot } from '../../../mirror/legislation-mirror.js';
import {
  kindFilter,
  ministryFilter,
  ministryHint,
  optionalText,
  type Predicate,
  page,
  pageFields,
  paging,
  readOnly,
  status,
  statusFilter,
} from '../../../search/filters.js';
import { formatResult, resultContext, resultFields } from '../../../shared/result.js';

const pathSchema = z
  .object({
    type: z
      .enum(['direct', 'via_delegation'])
      .describe(
        'Direct citation of the authority or citation of an Act through a delegation decision.',
      ),
    section: z.string().optional().describe('Section of the authority cited by the legal basis.'),
    delegationRefId: z.string().optional().describe('Intermediate delegation decision.'),
    delegationRecordId: z
      .string()
      .optional()
      .describe('Exact record containing the delegation to this Act.'),
    url: z.string().optional().describe('Source link for the edge reaching the authority.'),
    viaUrl: z.string().optional().describe('Regulation link to its delegation decision.'),
  })
  .describe('One published legal-basis path from a regulation to its authority.');
const itemSchema = z
  .object({
    document: summarySchema.describe('Regulation containing the source legal basis.'),
    ministry: z.string().optional().describe('Issuing ministry.'),
    ministries: ministriesSchema,
    subunit: z.string().optional().describe('Issuing subunit.'),
    appliesTo: z.string().optional().describe('Local applicability as published.'),
    statusBasis: statusBasisSchema,
    paths: z.array(pathSchema).describe('All matching legal-basis paths.'),
  })
  .describe('A regulation and all matching paths to the authority.');
export const findRegulations = tool('norlaw_find_regulations', {
  title: 'Find regulations under an authority',
  annotations: readOnly,
  description:
    'Find regulations, delegation decisions, instructions and Storting resolutions whose published legal basis cites an Act, another consolidated instrument, or a section thereof. Act searches also follow one delegation hop. Local gazette announcements are optional.',
  input: z.strictObject({
    ...paging,
    limit: paging.limit.describe('Regulation records per page, capped at 500. Defaults to 25.'),
    document: z
      .string()
      .trim()
      .min(1)
      .describe(
        'Citation, title or exact record ID of an Act or another consolidated authority. A cited section, subdivision or unique element ID within a provision filters on the whole provision. Groups and unresolved parts in the citation stay unapplied. A notice reports any part dropped or overridden by section.',
      ),
    section: optionalText.describe(
      'Match one whole section cited by the legal basis, such as § 4, or one group such as kapittel 14. A group matches its own label and descendant provisions in the selected outline. Historical membership may differ.',
    ),
    kinds: z.array(kindSchema).min(1).optional().describe('Regulation kinds to return.'),
    includeLocal: z
      .boolean()
      .default(false)
      .describe('Include local announcements from gazette department II.'),
    status: status
      .default('current')
      .describe(
        'Consolidated commencement filter. With current, opted-in local announcements are included without a currentness claim.',
      ),
    ministry: optionalText.describe('Exact ministry name.'),
  }),
  output: z.object({
    ...resultFields,
    ...pageFields,
    act: summarySchema.optional().describe('Resolved authority, including a non-Act instrument.'),
    candidates: z.array(summarySchema).describe('Candidates for an unresolved authority.'),
    items: z.array(itemSchema).describe('Distinct source records with all authority paths.'),
    status: z.string().describe('Effective status filter.'),
    scope: z.string().describe('Legal-basis and local coverage.'),
  }),
  enrichment: {
    notice: z
      .string()
      .optional()
      .describe(
        'Resolution or empty-result guidance, and any part in document the filter did not apply exactly.',
      ),
  },
  errors: [
    {
      reason: 'empty_terms',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The ministry filter has no searchable terms.',
      recovery: 'Omit ministry or choose a value from norlaw_list_reference with topic ministries.',
      thrownBy: 'service',
    },
    {
      reason: 'incompatible_filters',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The result kind is a law or local regulations were requested without local coverage.',
      recovery: 'Choose regulation kinds and enable includeLocal for local regulations.',
    },
    {
      reason: 'invalid_section_filter',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The section filter names a subdivision, list, unreadable label or missing or ambiguous group.',
      recovery: 'Pass one whole section, such as § 4 or 14-9.',
      thrownBy: 'service',
    },
    {
      reason: 'mirror_not_ready',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The local mirror cannot be opened or no relevant package has a readable build.',
      recovery: 'Call norlaw_list_reference with topic freshness to check package progress.',
      thrownBy: 'service',
      retryable: true,
    },
  ],
  handler(i, ctx) {
    if (i.kinds?.includes('law') || (!i.includeLocal && i.kinds?.includes('local_regulation')))
      throw ctx.fail(
        'incompatible_filters',
        'Choose regulation kinds and enable includeLocal for local regulations.',
      );
    const predicate: Predicate = {
      clauses: [
        'd.id IN (SELECT doc_id FROM authority)',
        i.includeLocal
          ? "(d.edition='consolidated' OR d.kind='local_regulation')"
          : "d.edition='consolidated'",
      ],
      params: [],
    };
    kindFilter(predicate, i.kinds);
    statusFilter(predicate, i.status, i.includeLocal);
    if (i.ministry) ministryFilter(predicate, i.ministry);
    return withMirrorSnapshot((db, freshness) => {
      const context = resultContext(
        freshness,
        i.includeLocal ? ['laws', 'central', 'gazette2'] : ['laws', 'central'],
      );
      const r = resolveDocument(db, i.document);
      const isAct = r.found && r.document.kind === 'law';
      const scope =
        r.found && !isAct
          ? 'Direct Lovdata legal-basis references. Local records are promulgated announcements without consolidated status.'
          : 'Lovdata legal-basis references, direct and via one delegation decision. Local records are promulgated announcements without consolidated status.';
      const zero = {
        ...context,
        ...page(0, i.limit, i.offset, 500),
        scope,
        status: i.status,
        items: [],
        candidates: [],
      };
      if (!r.found) {
        ctx.enrich.notice(r.notice);
        return { ...zero, candidates: r.candidates.map(documentSummary) };
      }
      if (!isAct && r.document.edition !== 'consolidated') {
        ctx.enrich.notice('Choose a consolidated record for a non-Act authority.');
        return { ...zero, candidates: [documentSummary(r.document)] };
      }
      const act = documentSummary(r.document);
      const ref = r.document.work_key;
      const filter = sectionFilter(db, r, parseRelationshipSection(i.section));
      const { sections } = filter;
      const direct = sections
        ? 'e.target_ref_id=? AND e.target_section IN (SELECT value FROM json_each(?))'
        : 'e.target_ref_id=?';
      const edgeArgs = sections ? [ref, JSON.stringify(sections)] : [ref];
      const delegated = isAct
        ? `UNION ALL SELECT v.doc_id,'via_delegation',e.target_section,g.ref_id,g.record_id,e.url,v.url FROM basis_edges e JOIN active_documents g ON g.id=e.doc_id AND g.kind='delegation_decision' JOIN basis_edges v ON v.target_ref_id=g.work_key AND v.doc_id<>g.id WHERE ${direct}`
        : '';
      const authorityArgs = isAct ? [...edgeArgs, ...edgeArgs] : edgeArgs;
      const cte = `WITH authority AS (
 SELECT e.doc_id,'direct' AS type,e.target_section AS section,NULL AS delegationRefId,NULL AS delegationRecordId,e.url AS url,NULL AS viaUrl FROM basis_edges e WHERE ${direct}
 ${delegated})`;
      const { clauses } = predicate;
      const params = [...authorityArgs, ...predicate.params];
      const from = ` FROM active_documents d WHERE ${clauses.join(' AND ')}`;
      const total =
        db.prepare<{ n: number }>(`${cte} SELECT count(*) AS n${from}`).get(...params)?.n ?? 0;
      const p = page(total, i.limit, i.offset, 500);
      const rows = db
        .prepare<DocumentRow>(
          `${cte} SELECT d.*${from} ORDER BY d.promulgation_date DESC,d.ref_id,d.record_id LIMIT ? OFFSET ?`,
        )
        .all(...params, p.limit, i.offset);
      type Edge = {
        doc_id: number;
        type: 'direct' | 'via_delegation';
        section: string | null;
        delegationRefId: string | null;
        delegationRecordId: string | null;
        url: string | null;
        viaUrl: string | null;
      };
      const edges = db
        .prepare<Edge>(
          `${cte} SELECT DISTINCT * FROM authority WHERE doc_id IN (SELECT value FROM json_each(?)) ORDER BY doc_id,type,delegationRecordId,section,url,viaUrl`,
        )
        .all(...authorityArgs, JSON.stringify(rows.map((d) => d.id)));
      const paths = new Map<number, z.infer<typeof pathSchema>[]>();
      for (const e of edges) {
        let list = paths.get(e.doc_id);
        if (!list) {
          list = [];
          paths.set(e.doc_id, list);
        }
        list.push({
          type: e.type,
          section: e.section ?? undefined,
          delegationRefId: e.delegationRefId ?? undefined,
          delegationRecordId: e.delegationRecordId ?? undefined,
          url: e.url ?? undefined,
          viaUrl: e.viaUrl ?? undefined,
        });
      }
      const items = rows.map((d) => {
        const m = documentMetadata(d);
        return {
          document: documentSummary(d),
          ministry: m.ministry,
          ministries: m.ministries,
          subunit: m.subunit,
          appliesTo: m.appliesTo,
          statusBasis: statusBasisFor(m.edition),
          paths: paths.get(d.id) ?? [],
        };
      });
      const empty =
        total > 0
          ? undefined
          : isAct
            ? 'Try the Act without a section, a wider status, or includeLocal for local announcements.'
            : 'Try the authority without a section, a wider status, or includeLocal for local announcements.';
      const notice = [filter.notice, empty, total === 0 && i.ministry ? ministryHint : undefined]
        .filter((text) => text !== undefined)
        .join(' ');
      if (notice) ctx.enrich.notice(notice);
      return {
        ...context,
        ...p,
        act,
        items,
        candidates: [],
        status: i.status,
        scope,
      };
    });
  },
  format: formatResult,
});
