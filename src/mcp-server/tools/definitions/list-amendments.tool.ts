/** @fileoverview Combine source-linked amendment evidence without inferring changes from legislative prose. @module tools/list-amendments */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { deriveStatus, extractDate, sourceBuildDay } from '../../../domain/commencement.js';
import type { AmendmentEvidence, ParsedDocument } from '../../../domain/document.js';
import {
  documentSummary,
  editionSchema,
  sourceBuild,
  sourceBuildSchema,
  summarySchema,
} from '../../../lookup/document-row.js';
import { parseRelationshipSection, sectionFilter } from '../../../lookup/parse-section-filter.js';
import { sourcePartLocatorSchema } from '../../../lookup/part-schema.js';
import { resolveDocument } from '../../../lookup/resolve-document.js';
import { withMirrorSnapshot } from '../../../mirror/legislation-mirror.js';
import {
  dateRange,
  normalizeDateBounds,
  optionalText,
  page,
  pageFields,
  paging,
  readOnly,
} from '../../../search/filters.js';
import { formatResult, resultContext, resultFields } from '../../../shared/result.js';

const commencement = z.object({
  raw: z.string().optional().describe('Raw commencement wording.'),
  dates: z.array(z.string()).describe('Parsed commencement dates.'),
  flags: z.array(z.string()).describe('Recognized pending flags.'),
  qualifiers: z.array(z.string()).describe('Source qualifiers.'),
  ranges: z
    .array(
      z
        .object({ from: z.string().describe('First date.'), to: z.string().describe('Last date.') })
        .describe('One date range stated in the source.'),
    )
    .describe('Authored date ranges.'),
});
const endpoint = z.object({
  refId: z.string().describe('Instrument targeted by this endpoint.'),
  section: z.string().optional().describe('Target section.'),
  partPath: z.string().optional().describe('Full published target path within the instrument.'),
});
const proof = z
  .object({
    source: z.enum(['note', 'announcement_header', 'structured_target']).describe('Evidence type.'),
    recordId: z.string().describe('Provenance record ID.'),
    edition: editionSchema.describe('Edition that supplies the evidence.'),
    language: z.string().optional().describe('Published language of the evidence record.'),
    build: sourceBuildSchema.describe('Exact archive build supplying the evidence.'),
    url: z.string().describe('URL of the source record or part.'),
    section: z.string().optional().describe('Affected section.'),
    partPath: z.string().optional().describe('Fine-grained target address.'),
    move: z
      .object({
        from: endpoint.describe('Published origin of the move.'),
        to: endpoint.describe('Published destination of the move.'),
      })
      .optional()
      .describe('Paired addresses of one structured move.'),
    action: z.string().optional().describe('Structured source action.'),
    modifiesAmendmentRefId: z
      .string()
      .optional()
      .describe('Earlier amendment modified by the act named in the note.'),
    noteLocator: sourcePartLocatorSchema
      .optional()
      .describe('Exact full-note selector for norlaw_get_provision, used with recordId.'),
    wording: z.string().describe('Text or link carrying the evidence.'),
    commencement: commencement.optional().describe('Source-specific commencement evidence.'),
  })
  .describe('One source-linked item of amendment evidence.');
const version = z
  .object({
    recordId: z.string().describe('Source record ID.'),
    edition: z.string().describe('Source edition.'),
    title: z.string().describe('Published title.'),
    shortTitle: z.string().optional().describe('Published short title.'),
    journalNumber: z.string().optional().describe('Announcement number.'),
    promulgationDate: z.string().optional().describe('Promulgation date.'),
    commencement: commencement.describe('Raw and parsed commencement.'),
    status: z.string().describe('Source-specific commencement status.'),
    withdrawn: z.boolean().describe('Source carries a withdrawal.'),
    gazetteNotes: z
      .array(
        z
          .object({
            subtype: z.string().describe('Note type.'),
            markdown: z.string().describe('Source note.'),
          })
          .describe('One published gazette correction or withdrawal note.'),
      )
      .describe('Corrections and withdrawals.'),
  })
  .describe('A published version of the amending instrument.');
const commencementQualifier = '(?:(?:delt|delvis|utsatt|utsett|ny)\\s+)?';
const commencementNoun = 'ikraft(?:t?setting|setjing|t?red(?:else|ing|en)|settelse|setning)';
const commencementTitle = new RegExp(
  `^(?:${commencementQualifier}${commencementNoun}\\b|(?:meddelelse|melding|vedtak|beslutning|forskrift)\\s+om\\s+${commencementQualifier}ikraft|vedtak\\s+om\\s+(?:endring(?:er|ar)?\\s+(?:av|i)|opphev(?:else|ing)\\s+av)\\s+(?:vedtak\\s+om\\s+)?${commencementQualifier}ikraft|endring(?:er|ar)?\\s+(?:av|i)\\s+${commencementQualifier}ikraft|(?:frem|fram)skynd(?:ing|else)\\s+av\\s+ikraft|utsett(?:else|ing)\\s+av\\s+ikraft)`,
  'iu',
);

const row = z
  .object({
    amendingRefId: z.string().describe('Amending instrument reference.'),
    kind: z
      .enum(['amendment', 'commencement'])
      .describe(
        'Whether this row represents an amending instrument or an announcement-header-only commencement resolution.',
      ),
    title: z
      .string()
      .optional()
      .describe('Title of the preferred announcement or consolidated record.'),
    promulgationDate: z.string().optional().describe('Promulgation date when known.'),
    status: z
      .enum(['in_force', 'pending', 'partly_pending', 'withdrawn', 'unknown'])
      .describe('Status derived from the available commencement and withdrawal evidence.'),
    statusBasis: z
      .enum(['target_commencement', 'amending_record_commencement', 'withdrawal', 'unavailable'])
      .describe('Evidence used to derive this amendment row status.'),
    effectiveDates: z.array(z.string()).describe('Distinct dates found in commencement evidence.'),
    sources: z.array(z.string()).describe('Evidence channels.'),
    records: z.array(version).describe('Distinct amending record identities and source fields.'),
    evidence: z
      .array(proof)
      .describe('Notes, header links, and structured changes with provenance.'),
  })
  .describe('One amending instrument with its published records and linked evidence.');
export const listAmendments = tool('norlaw_list_amendments', {
  title: 'Trace legislative amendments',
  annotations: readOnly,
  description:
    'Trace amendments to a law, regulation or section using linked change notes, gazette announcement headers and structured change targets. Each amending instrument retains its evidence and any withdrawal or correction.',
  input: z.strictObject({
    ...paging,
    limit: paging.limit.describe('Amending instruments per page, capped at 500. Defaults to 25.'),
    document: z
      .string()
      .trim()
      .min(1)
      .describe(
        'Document citation or exact record ID. A cited section, subdivision or unique element ID within a provision filters on the whole provision. Groups and unresolved parts in the citation stay unapplied. A notice reports any part dropped or overridden by section.',
      ),
    section: optionalText.describe(
      'Match one whole section such as § 4 or 14-9, an exact authored label, or one group such as kapittel 14. A group matches its own label and descendant provisions in the selected outline. Historical membership may differ.',
    ),
    kind: row.shape.kind
      .optional()
      .describe(
        'Filter by amendment row kind before paging. Omit to include amendments and commencement decisions. Search tools use kinds for document types.',
      ),
    promulgation: dateRange.describe('Promulgation date range.'),
    inForce: dateRange.describe('Effective date range.'),
    includePending: z.boolean().default(true).describe('Include pending-only amendments.'),
    includeWithdrawn: z.boolean().default(false).describe('Include fully withdrawn amendments.'),
  }),
  output: z.object({
    ...resultFields,
    ...pageFields,
    document: summarySchema.optional().describe('Affected source document.'),
    candidates: z.array(summarySchema).describe('Candidates for an unresolved document.'),
    items: z.array(row).describe('Amendments in descending date order.'),
    scope: z.string().describe('History and part-level coverage.'),
  }),
  enrichment: {
    notice: z
      .string()
      .optional()
      .describe(
        'Guidance on an unresolved document, an embedded part the section filter did not apply exactly, or an empty history in the loaded packages.',
      ),
  },
  errors: [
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
    const sectionInput = parseRelationshipSection(i.section);
    return withMirrorSnapshot((db, freshness) => {
      const context = resultContext(freshness);
      const scope =
        'Gazette announcement headers begin in 2001. Section filtering uses linked notes, explicit targets and announcement-header entries that name a section. Structured part-level targets occur in some recent laws, particularly from 2023 onward.';
      const r = resolveDocument(db, i.document, { crossEdition: true });
      if (!r.found) {
        normalizeDateBounds(i, ctx.log);
        ctx.enrich.notice(r.notice);
        return {
          ...context,
          ...page(0, i.limit, i.offset, 500),
          items: [],
          scope,
          candidates: r.candidates.map(documentSummary),
        };
      }
      const filter = sectionFilter(db, r, sectionInput);
      normalizeDateBounds(i, ctx.log);
      const section = filter.sections && JSON.stringify(filter.sections);
      type EvidenceRow = Parameters<typeof sourceBuild>[0] & {
        data: string;
        record_id: string;
        url: string;
        edition: ParsedDocument['edition'];
        language: string | null;
      };
      const sectionClause =
        section === undefined
          ? ''
          : " AND (e.section_key IN (SELECT value FROM json_each(?)) OR (json_extract(e.data,'$.move.to.refId')=e.affected_ref_id AND json_extract(e.data,'$.move.to.section') IN (SELECT value FROM json_each(?))))";
      const entries = db
        .prepare<EvidenceRow>(
          `SELECT e.data,d.record_id,d.last_modified,d.filename,d.size_bytes,d.built_at,d.parser_version,d.edition,d.language,coalesce(json_extract(p.data,'$.url'),json_extract(d.metadata,'$.url')) AS url FROM amendment_evidence e JOIN active_documents d ON d.id=e.doc_id LEFT JOIN parts p ON p.id=e.part_id WHERE e.affected_ref_id=?${sectionClause} ORDER BY d.record_id,e.position,e.id`,
        )
        .all(r.document.work_key, ...(section === undefined ? [] : [section, section]));
      type Item = z.infer<typeof row>;
      const grouped = new Map<string, Item>();
      for (const e of entries) {
        const v: AmendmentEvidence = JSON.parse(e.data);
        const id = v.amendingRefId;
        let group = grouped.get(id);
        if (!group) {
          group = {
            amendingRefId: id,
            kind: 'amendment',
            status: 'unknown',
            statusBasis: 'unavailable',
            effectiveDates: [],
            sources: [],
            records: [],
            evidence: [],
          };
          grouped.set(id, group);
        }
        const build = sourceBuild(e);
        group.evidence.push({
          source: v.type,
          recordId: e.record_id,
          edition: e.edition,
          ...(e.language && { language: e.language }),
          build,
          url: e.url,
          section: v.section,
          partPath: v.partPath,
          move: v.move,
          action: v.action,
          wording: v.noteClause ?? v.raw,
          commencement: v.commencement,
          ...(v.modifiesAmendmentRefId && { modifiesAmendmentRefId: v.modifiesAmendmentRefId }),
          ...(v.type === 'note' &&
            v.sourcePath && {
              noteLocator: { sourcePath: v.sourcePath, build },
            }),
        });
      }
      type Header = Pick<
        ParsedDocument,
        | 'recordId'
        | 'edition'
        | 'title'
        | 'shortTitle'
        | 'journalNumber'
        | 'promulgationDate'
        | 'commencement'
        | 'status'
        | 'withdrawn'
        | 'gazetteNotes'
      >;
      const records = db
        .prepare<{ work_key: string; metadata: string }>(
          'SELECT work_key,metadata FROM active_documents WHERE work_key IN (SELECT value FROM json_each(?)) ORDER BY edition DESC,record_id',
        )
        .all(JSON.stringify([...grouped.keys()]));
      for (const rec of records) {
        const m: Header = JSON.parse(rec.metadata);
        const g = grouped.get(rec.work_key);
        if (g)
          g.records.push({
            recordId: m.recordId,
            edition: m.edition,
            title: m.title,
            shortTitle: m.shortTitle,
            journalNumber: m.journalNumber,
            promulgationDate: m.promulgationDate,
            commencement: m.commencement,
            status: m.status,
            withdrawn: m.withdrawn,
            gazetteNotes: m.gazetteNotes,
          });
      }
      const inRange = (v: string | undefined, range: NonNullable<z.infer<typeof dateRange>>) =>
        v !== undefined && (!range.from || v >= range.from) && (!range.to || v <= range.to);
      const items: Item[] = [];
      let excludedWithdrawals = 0;
      for (const g of grouped.values()) {
        /** Some consolidated notes misidentify a Gazette commencement decision as a modifier. */
        const modifierLinks = g.evidence.some((entry) => entry.modifiesAmendmentRefId);
        if (modifierLinks) {
          const commencing = new Set(
            g.records.flatMap((record) => {
              if (record.edition !== 'promulgated' || record.withdrawn) return [];
              const match =
                /^ikrafttredelse\s+av\s+(lov|forskrift)\s+(?:av\s+)?(.+?)\s+nr\.\s*(\d+)\b/iu.exec(
                  record.title,
                );
              const day = match?.[2] && extractDate(match[2]);
              return day && match ? [`${match[1]?.toLowerCase()}/${day}-${Number(match[3])}`] : [];
            }),
          );
          g.evidence = g.evidence.filter(
            (entry) =>
              !entry.modifiesAmendmentRefId || !commencing.has(entry.modifiesAmendmentRefId),
          );
          if (!g.evidence.length) continue;
        }
        g.sources = [...new Set(g.evidence.map((entry) => entry.source))];
        const pref = g.records.find((v) => !v.withdrawn) ?? g.records[0];
        g.kind =
          g.sources.length === 1 &&
          g.sources[0] === 'announcement_header' &&
          pref?.title !== undefined &&
          commencementTitle.test(pref.title.trim())
            ? 'commencement'
            : 'amendment';
        if (i.kind && g.kind !== i.kind) continue;
        g.title = pref?.title;
        g.promulgationDate = pref?.promulgationDate;
        const operative = g.records.filter((v) => !v.withdrawn);
        const targets = g.evidence.flatMap((v) =>
          v.source !== 'announcement_header' &&
          v.commencement &&
          (v.commencement.dates.length || v.commencement.flags.length)
            ? [{ evidence: v.commencement, build: v.build }]
            : [],
        );
        const dates = targets.length
          ? targets.flatMap(({ evidence }) => evidence.dates)
          : operative.flatMap((v) => v.commencement.dates);
        g.effectiveDates = [...new Set(dates)].sort();
        if (g.records.length && !operative.length) {
          g.status = 'withdrawn';
          g.statusBasis = 'withdrawal';
        } else {
          const states = targets.length
            ? targets.map(({ evidence, build }) =>
                deriveStatus(evidence, sourceBuildDay(build.lastModified), false),
              )
            : operative.map((v) => v.status);
          const past = states.includes('in_force') || states.includes('partly_pending');
          const pending = states.includes('not_in_force') || states.includes('partly_pending');
          g.status = past
            ? pending
              ? 'partly_pending'
              : 'in_force'
            : pending
              ? 'pending'
              : 'unknown';
          if (targets.length) g.statusBasis = 'target_commencement';
          else if (g.status !== 'unknown' || operative.some((v) => v.commencement.raw))
            g.statusBasis = 'amending_record_commencement';
        }
        if (g.status === 'pending' && !i.includePending) continue;
        if (i.promulgation && !inRange(g.promulgationDate, i.promulgation)) continue;
        const range = i.inForce;
        if (range && !g.effectiveDates.some((v) => inRange(v, range))) continue;
        if (g.status === 'withdrawn' && !i.includeWithdrawn) {
          excludedWithdrawals++;
          continue;
        }
        items.push(g);
      }
      const sortDate = (g: Item) =>
        g.promulgationDate ?? g.amendingRefId.split('/')[1]?.slice(0, 10) ?? '';
      items.sort(
        (a, b) =>
          sortDate(b).localeCompare(sortDate(a)) || a.amendingRefId.localeCompare(b.amendingRefId),
      );
      const p = page(items.length, i.limit, i.offset, 500);
      const notices = filter.notice ? [filter.notice] : [];
      if (!items.length) {
        const filters = [
          filter.sections && 'section',
          i.kind && `kind: ${i.kind}`,
          i.promulgation && 'promulgation',
          i.inForce && 'inForce',
          !i.includePending && 'includePending: false',
        ].filter(Boolean);
        if (excludedWithdrawals) {
          notices.push(
            `With includeWithdrawn: false, the search excluded ${excludedWithdrawals} otherwise matching withdrawn instrument${excludedWithdrawals === 1 ? '' : 's'}. Try includeWithdrawn: true.`,
          );
        }
        if (filters.length) {
          notices.push(
            `No rows match all filters in the loaded packages. Try widening or removing ${filters.join(', ')}.`,
          );
        } else if (!excludedWithdrawals) {
          notices.push(
            'No linked amendment evidence was found in the loaded packages. See scope for the sources and dates covered.',
          );
        }
        if (context.coverage.incomplete.length) {
          notices.push('Coverage is incomplete. Check coverage.incomplete for missing packages.');
        }
      }
      if (notices.length) ctx.enrich.notice(notices.join(' '));
      return {
        ...context,
        ...p,
        scope,
        document: documentSummary(r.document),
        candidates: [],
        items: items.slice(i.offset, i.offset + p.limit),
      };
    });
  },
  format: formatResult,
});
