/** @fileoverview Follow direct and delegated authority for regulations. @module tools/find-regulations */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import type { SqlValue } from '@cyanheads/mcp-ts-core/mirror';
import { normalizeAlias, normalizePartLabel } from '../../../domain/identity.js';
import {
  type DocumentRow,
  documentMetadata,
  documentSummary,
  summarySchema,
} from '../../../lookup/document-row.js';
import { resolveDocument } from '../../../lookup/resolve-document.js';
import { withMirrorSnapshot } from '../../../mirror/legislation-mirror.js';
import {
  kind,
  optionalText,
  page,
  pageFields,
  paging,
  readOnly,
  status,
} from '../../../search/filters.js';
import { formatResult, resultContext, resultFields } from '../../../shared/result.js';

const pathSchema = z
  .object({
    type: z
      .enum(['direct', 'via_delegation'])
      .describe('Direct citation of the Act or citation through a delegation decision.'),
    section: z.string().optional().describe('Section of the Act cited by the legal basis.'),
    delegationRefId: z.string().optional().describe('Intermediate delegation decision.'),
    delegationRecordId: z
      .string()
      .optional()
      .describe('Exact record containing the delegation to this Act.'),
    url: z.string().optional().describe('Source link for the edge reaching the Act.'),
    viaUrl: z.string().optional().describe('Regulation link to its delegation decision.'),
  })
  .describe('One published legal-basis path from a regulation to the Act.');
const itemSchema = z
  .object({
    document: summarySchema.describe('Regulation containing the source legal basis.'),
    ministry: z.string().optional().describe('Issuing ministry.'),
    subunit: z.string().optional().describe('Issuing subunit.'),
    appliesTo: z.string().optional().describe('Local applicability as published.'),
    statusBasis: z.string().describe('Evidence behind the commencement status.'),
    paths: z.array(pathSchema).describe('All matching legal-basis paths.'),
  })
  .describe('A regulation and all matching paths to the Act.');
export const findRegulations = tool('norlaw_find_regulations', {
  title: 'Find regulations under an Act',
  annotations: readOnly,
  description:
    'Find regulations, delegation decisions, instructions and Storting resolutions whose published legal basis cites an Act or section. Also follows one delegation hop and optionally includes local gazette announcements.',
  input: z.strictObject({
    ...paging,
    limit: paging.limit.describe('Regulation records per page, capped at 500. Defaults to 25.'),
    document: z
      .string()
      .trim()
      .min(1)
      .describe('Norwegian Act citation, title or exact record ID.'),
    section: optionalText.describe(
      'Restrict to a section cited by the legal-basis edge, such as § 4.',
    ),
    kinds: z.array(kind).min(1).optional().describe('Regulation kinds to return.'),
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
    act: summarySchema.optional().describe('Resolved Act.'),
    candidates: z.array(summarySchema).describe('Candidates for an unresolved Act.'),
    items: z.array(itemSchema).describe('Distinct source records with all authority paths.'),
    status: z.string().describe('Effective status filter.'),
    scope: z.string().describe('Legal-basis and local coverage.'),
  }),
  enrichment: {
    notice: z.string().optional().describe('Resolution or empty-result guidance.'),
  },
  handler(i, ctx) {
    if (i.kinds?.includes('law') || (!i.includeLocal && i.kinds?.includes('local_regulation')))
      throw validationError(
        'Choose regulation kinds and enable includeLocal for local regulations.',
        { reason: 'incompatible_filters' },
      );
    return withMirrorSnapshot((db, freshness) => {
      const context = resultContext(
        freshness,
        i.includeLocal ? ['laws', 'central', 'gazette2'] : ['laws', 'central'],
      );
      const r = resolveDocument(db, i.document);
      const scope =
        'Lovdata legal-basis references, direct and via one delegation decision. Local records are promulgated announcements without consolidated status.';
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
      if (r.document.kind !== 'law') {
        ctx.enrich.notice('Choose an Act as the source of authority.');
        return { ...zero, candidates: [documentSummary(r.document)] };
      }
      const act = documentSummary(r.document);
      const ref = r.document.work_key;
      const section = i.section ? normalizePartLabel(i.section) : undefined;
      const direct = 'e.target_ref_id=?' + (section ? ' AND e.target_section=?' : '');
      const edgeArgs = section ? [ref, section] : [ref];
      const cte = `WITH authority AS (
 SELECT e.doc_id,'direct' AS type,e.target_section AS section,NULL AS delegationRefId,NULL AS delegationRecordId,e.url AS url,NULL AS viaUrl FROM basis_edges e WHERE ${direct}
 UNION ALL
 SELECT v.doc_id,'via_delegation',e.target_section,g.ref_id,g.record_id,e.url,v.url FROM basis_edges e JOIN active_documents g ON g.id=e.doc_id AND g.kind='delegation_decision' JOIN basis_edges v ON v.target_ref_id=g.work_key AND v.doc_id<>g.id WHERE ${direct})`;
      const params: SqlValue[] = [...edgeArgs, ...edgeArgs];
      const clauses = [
        i.includeLocal
          ? "(d.edition='consolidated' OR d.kind='local_regulation')"
          : "d.edition='consolidated'",
      ];
      if (i.kinds) {
        clauses.push('d.kind IN (SELECT value FROM json_each(?))');
        params.push(JSON.stringify(i.kinds));
      }
      if (i.status === 'current')
        clauses.push("(d.status IN ('in_force','partly_pending') OR d.kind='local_regulation')");
      else if (i.status !== 'any') {
        clauses.push('d.status=?');
        params.push(i.status);
      }
      if (i.ministry) {
        clauses.push('d.ministry_key=?');
        params.push(normalizeAlias(i.ministry));
      }
      const from =
        ' FROM active_documents d WHERE d.id IN (SELECT doc_id FROM authority) AND ' +
        clauses.join(' AND ');
      const total =
        db.prepare<{ n: number }>(cte + ' SELECT count(*) AS n' + from).get(...params)?.n ?? 0;
      const p = page(total, i.limit, i.offset, 500);
      const rows = db
        .prepare<DocumentRow>(
          cte +
            ' SELECT d.*' +
            from +
            ' ORDER BY d.promulgation_date DESC,d.ref_id,d.record_id LIMIT ? OFFSET ?',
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
          cte +
            ' SELECT DISTINCT * FROM authority WHERE doc_id IN (SELECT value FROM json_each(?)) ORDER BY doc_id,type,delegationRecordId,section,url,viaUrl',
        )
        .all(...edgeArgs, ...edgeArgs, JSON.stringify(rows.map((d) => d.id)));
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
          subunit: m.subunit,
          appliesTo: m.appliesTo,
          statusBasis: m.edition === 'promulgated' ? 'announcement_commencement' : 'consolidation',
          paths: paths.get(d.id) ?? [],
        };
      });
      if (total === 0) {
        ctx.enrich.notice(
          'Try the Act without a section, a wider status, or includeLocal for local announcements.',
        );
      }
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
