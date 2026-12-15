/** @fileoverview Shared input filters and stable SQL paging for legislation searches. @module search/filters */
import { type ContextLogger, z } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import type { SqlValue } from '@cyanheads/mcp-ts-core/mirror';
import { createCounter } from '@cyanheads/mcp-ts-core/utils';
import { getServerConfig } from '../config/server-config.js';
import { normalizeAlias } from '../domain/identity.js';
import { editionSchema, kindSchema } from '../lookup/document-row.js';
import type { PackageFamily } from '../mirror/source.js';

export const status = z.enum([
  'current',
  'in_force',
  'partly_pending',
  'not_in_force',
  'unknown',
  'any',
]);
export const optionalText = z.preprocess(
  (value) => (typeof value === 'string' ? value.trim() || undefined : value),
  z.string().optional(),
);
const dateBound = z
  .preprocess(
    (value) =>
      typeof value === 'string' && !value.trim() && getServerConfig().acceptBlankDateBounds
        ? undefined
        : value,
    z.iso.date().optional(),
  )
  .optional();

/** Inclusive ISO dates. Preserve supplied keys until the handler can account for blank bounds. */
export const dateRange = z
  .strictObject({
    from: dateBound.describe('Inclusive first date.'),
    to: dateBound.describe('Inclusive last date.'),
  })
  .refine(
    (d) => !d.from || !d.to || d.from <= d.to,
    'The first date must precede or equal the last date.',
  )
  .optional()
  .overwrite((d) => (d && Object.keys(d).length ? d : undefined));

const blankBounds = createCounter(
  'norlaw.date_bounds.blank',
  'Blank date bounds treated as absent',
);
type DateFilters = Partial<Record<'promulgation' | 'inForce', z.output<typeof dateRange>>>;

/**
 * Remove blank bounds from the parsed filters and their echo. Validation can run more than
 * once during argument repair. Only the accepted parse reaches this point.
 */
export function normalizeDateBounds(input: DateFilters, log: ContextLogger) {
  for (const field of ['promulgation', 'inForce'] as const) {
    const range = input[field];
    if (!range) continue;
    for (const bound of ['from', 'to'] as const) {
      if (!Object.hasOwn(range, bound) || range[bound] !== undefined) continue;
      blankBounds.add(1, { field, bound });
      log.debug('Ignoring blank date bound', { field, bound });
    }
    const { from, to } = range;
    input[field] = from || to ? { ...(from && { from }), ...(to && { to }) } : undefined;
  }
}

export const paging = {
  limit: z
    .number()
    .int()
    .positive()
    .default(25)
    .describe('Requested results per page. The response identifies the applied limit.'),
  offset: z.number().int().nonnegative().default(0).describe('Results to skip in this ordering.'),
};
export const pageFields = {
  total: z.number().describe('Total matches before paging.'),
  limit: z.number().describe('Applied page size.'),
  offset: z.number().describe('Number of skipped matches.'),
  requestedLimit: z.number().describe('Page size requested.'),
  nextOffset: z.number().optional().describe('Offset of the next page when more matches exist.'),
};
export function page(total: number, requestedLimit: number, offset: number, cap: number) {
  const limit = Math.min(requestedLimit, cap);
  return {
    total,
    requestedLimit,
    limit,
    offset,
    ...(offset + limit < total ? { nextOffset: offset + limit } : {}),
  };
}
export const searchFilters = {
  kinds: z
    .array(kindSchema)
    .min(1)
    .optional()
    .describe(
      'Document kinds to include. Use norlaw_list_reference with topic kinds to check edition compatibility.',
    ),
  edition: editionSchema
    .optional()
    .describe(
      'Consolidated text by default. A search restricted to local_regulation defaults to promulgated announcements.',
    ),
  status: status
    .optional()
    .describe(
      'Commencement status. Defaults to current (in_force, partly_pending, or unknown) for consolidations and any for announcements.',
    ),
  legalArea: optionalText.describe('Legal area code or full label, chiefly available for laws.'),
};
type SearchInput = Partial<{
  [K in keyof typeof searchFilters]: z.output<(typeof searchFilters)[K]>;
}>;
export function effectiveScope(i: SearchInput) {
  const edition =
    i.edition ?? (i.kinds?.every((k) => k === 'local_regulation') ? 'promulgated' : 'consolidated');
  const status = i.status ?? (edition === 'consolidated' ? 'current' : 'any');
  if (edition === 'promulgated' && status === 'current')
    throw validationError(
      'An announcement records commencement but cannot establish current applicability.',
      {
        reason: 'incompatible_filters',
        recovery: {
          hint: 'Use status any for announcements or edition consolidated for current legislation.',
        },
      },
    );
  if (
    i.kinds?.some((k) =>
      edition === 'consolidated'
        ? k === 'local_regulation'
        : !['law', 'central_regulation', 'local_regulation'].includes(k),
    )
  )
    throw validationError('The selected edition does not contain one or more requested kinds.', {
      reason: 'incompatible_filters',
      recovery: {
        hint: 'Use norlaw_list_reference with topic kinds, then choose kinds that share an edition.',
      },
    });
  const families: PackageFamily[] =
    edition === 'consolidated'
      ? [
          ...(!i.kinds || i.kinds.includes('law') ? ['laws' as const] : []),
          ...(!i.kinds || i.kinds.some((k) => k !== 'law') ? ['central' as const] : []),
        ]
      : [
          ...(!i.kinds || i.kinds.some((k) => k !== 'local_regulation')
            ? ['gazette1' as const]
            : []),
          ...(!i.kinds || i.kinds.includes('local_regulation') ? ['gazette2' as const] : []),
        ];
  return { edition, status, families };
}
export interface Predicate {
  clauses: string[];
  params: SqlValue[];
}
export function where(p: Predicate, clause: string, ...params: SqlValue[]) {
  p.clauses.push(clause);
  p.params.push(...params);
}
/** SQLite predicate shared by current-status filtering and excluded-match counts. */
export const currentStatusSql = "d.status IN ('in_force','partly_pending','unknown')";
export function statusFilter(p: Predicate, state: z.infer<typeof status>, includeLocal = false) {
  if (state === 'current') {
    where(
      p,
      includeLocal ? `(${currentStatusSql} OR d.kind='local_regulation')` : currentStatusSql,
    );
  } else if (state !== 'any') where(p, 'd.status=?', state);
}
function referenceKey(field: 'legalArea' | 'ministry', value: string) {
  const key = normalizeAlias(value);
  if (!key)
    throw validationError(`The ${field} filter has no searchable terms.`, {
      reason: 'empty_terms',
      recovery: {
        hint: `Omit ${field} or choose a value from norlaw_list_reference with topic ${field === 'legalArea' ? 'legal_areas' : 'ministries'}.`,
      },
    });
  return key;
}

export const ministryHint =
  'Remove the ministry filter or choose an issuer from norlaw_list_reference with topic ministries.';
export const gazetteCelexHint =
  'Gazette text can mention an EU act without an indexed link. Try norlaw_search_text with a text query without celex or search the consolidated edition.';

/** Restrict both searches to records indexed for this EU act. */
export function celexFilter(p: Predicate, value: string) {
  if (!/^[0-9][0-9]{4}[A-Z]{1,2}[0-9]{4}(?:[A-Z0-9()_-]+)?$/i.test(value))
    throw validationError('Use a CELEX identifier such as 32016R0679.', {
      reason: 'invalid_celex',
    });
  const key = value.toUpperCase();
  where(p, 'd.id IN (SELECT doc_id FROM celex_links WHERE value=?)', key);
  return key;
}

/** Match an indexed issuer or the previously published whole-header value. */
export function ministryFilter(p: Predicate, name: string) {
  const key = referenceKey('ministry', name);
  where(
    p,
    '(d.id IN (SELECT doc_id FROM document_ministries WHERE key=?) OR d.ministry_key=?)',
    key,
    key,
  );
}
export function kindFilter(p: Predicate, kinds: z.infer<typeof kindSchema>[] | undefined) {
  if (kinds) where(p, 'd.kind IN (SELECT value FROM json_each(?))', JSON.stringify(kinds));
}
export function baseFilters(i: SearchInput, scope: ReturnType<typeof effectiveScope>) {
  const p: Predicate = { clauses: ['d.edition=?'], params: [scope.edition] };
  statusFilter(p, scope.status);
  kindFilter(p, i.kinds);
  if (i.legalArea) {
    where(
      p,
      'd.id IN (SELECT doc_id FROM legal_areas WHERE value IN (?,?))',
      i.legalArea.toLowerCase(),
      referenceKey('legalArea', i.legalArea),
    );
  }
  return p;
}
export const readOnly = {
  readOnlyHint: true,
  idempotentHint: true,
  openWorldHint: false,
};
