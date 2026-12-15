/** @fileoverview Exact document and citation resolution within one active mirror snapshot. @module lookup/resolve-document */

import { z } from '@cyanheads/mcp-ts-core';
import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import type { DocumentEdition } from '../domain/document.js';
import { languageTag } from '../domain/identity.js';
import type { Freshness } from '../mirror/legislation-mirror.js';
import { MirrorFailure, type PackageFamily, packageScope } from '../mirror/source.js';
import type { DocumentRow } from './document-row.js';
import { type Citation, parseDocumentCitation } from './parse-document-citation.js';

type IdentityResolution =
  | {
      found: true;
      document: DocumentRow;
      alternatives: DocumentRow[];
    }
  | {
      found: false;
      reason: 'not_found' | 'ambiguous' | 'language_unavailable' | 'edition_unavailable';
      candidates: DocumentRow[];
      notice: string;
      match?: 'unparsed' | 'unmatched';
      requiredEdition?: DocumentEdition;
    };

function findRows(
  db: SqliteHandle,
  citation: Exclude<Citation, { type: 'invalid' }>,
): DocumentRow[] {
  const predicates = {
    record: 'record_id = ?',
    dok: '(dok_id = ? OR (ref_id = ? AND dok_id LIKE ?))',
    ref: 'ref_id = ? OR work_key = ?',
    journal: 'journal_number = ?',
    alias: 'id IN (SELECT doc_id FROM aliases WHERE key = ?)',
  };
  const params =
    citation.type === 'ref'
      ? [citation.key, citation.key]
      : citation.type === 'dok'
        ? [citation.key, citation.refId, `${citation.base.toLowerCase()}/%`]
        : [citation.key];
  return db
    .prepare<DocumentRow>(
      `SELECT * FROM active_documents WHERE ${predicates[citation.type]} ORDER BY ref_id, record_id`,
    )
    .all(...params);
}

function isCurrent(row: DocumentRow): boolean {
  return (
    row.edition === 'consolidated' && (row.status === 'in_force' || row.status === 'partly_pending')
  );
}

interface ResolutionOptions {
  crossEdition?: boolean;
  edition?: DocumentEdition | undefined;
  language?: string | undefined;
}

/** Keep the effective part even on a miss so citation filters can still validate it. */
export type DocumentResolution = IdentityResolution & Pick<Citation, 'provision' | 'unparsedPart'>;

/** A qualifying whole alias wins over a split citation, even when it names multiple works. */
export function resolveDocument(
  db: SqliteHandle,
  document: string | Citation,
  options?: ResolutionOptions,
): DocumentResolution {
  const citation = typeof document === 'string' ? parseDocumentCitation(document) : document;
  if (citation.type === 'alias' && citation.wholeKey) {
    const whole = resolveIdentity(db, { type: 'alias', key: citation.wholeKey }, options);
    if (whole.found || whole.reason === 'ambiguous') return whole;
  }
  return {
    ...resolveIdentity(db, citation, options),
    provision: citation.provision,
    unparsedPart: citation.unparsedPart,
  };
}

function resolveIdentity(
  db: SqliteHandle,
  citation: Citation,
  options?: ResolutionOptions,
): IdentityResolution {
  const notFound = (match: 'unparsed' | 'unmatched'): IdentityResolution => ({
    found: false,
    reason: 'not_found',
    candidates: [],
    match,
    notice: 'Use norlaw_search_documents with the instrument title or verify the Lovdata citation.',
  });
  if (citation.type === 'invalid') return notFound('unparsed');
  const ambiguous = (candidates: DocumentRow[]): IdentityResolution => ({
    found: false,
    reason: 'ambiguous',
    candidates,
    notice:
      'Choose a returned recordId to disambiguate the instrument, edition, and published language.',
  });
  const rows = findRows(db, citation);
  const pinned =
    'edition' in citation
      ? citation.edition
      : citation.type === 'record'
        ? rows[0]?.edition
        : undefined;
  if (pinned && options?.edition && pinned !== options.edition) {
    return {
      found: false,
      reason: 'edition_unavailable',
      candidates: rows,
      requiredEdition: pinned,
      notice: 'Use the edition required by the supplied identity, or choose a counterpart record.',
    };
  }
  const ref =
    citation.type === 'ref' ? citation.key : citation.type === 'dok' ? citation.refId : undefined;
  const edition =
    options?.edition ??
    pinned ??
    (options?.crossEdition && !rows.some((row) => row.edition === 'consolidated')
      ? 'promulgated'
      : 'consolidated');
  if (!rows.some((row) => row.edition === edition) && ref && /\/\d{4}-\d{2}-\d{2}$/.test(ref)) {
    const eitherEdition = options?.crossEdition && !options.edition && !pinned;
    const candidates = db
      .prepare<DocumentRow>(
        'SELECT * FROM active_documents WHERE ref_id LIKE ? AND (? IS NULL OR edition = ?) AND (? IS NULL OR dok_id LIKE ?) ORDER BY edition, ref_id, record_id',
      )
      .all(
        `${ref}-%`,
        eitherEdition ? null : edition,
        edition,
        citation.type === 'dok' ? citation.base : null,
        citation.type === 'dok' ? `${citation.base.toLowerCase()}/%` : null,
      );
    if (candidates.length) return ambiguous(candidates);
  }
  if (!rows.length) {
    if (citation.type === 'dok') {
      const candidates = findRows(db, { type: 'ref', key: citation.refId });
      if (candidates.length) {
        return {
          found: false,
          reason: 'edition_unavailable',
          candidates,
          notice: 'Choose a returned counterpart record or confirm the explicit Lovdata base.',
        };
      }
    }
    return notFound('unmatched');
  }
  let eligible = rows.filter((row) => row.edition === edition);
  if (!eligible.length) {
    return {
      found: false,
      reason: 'edition_unavailable',
      candidates: rows,
      notice: 'Choose a returned recordId for an available edition.',
    };
  }
  const language = languageTag(options?.language)?.toLowerCase();
  if (language) {
    if (citation.type === 'alias') {
      const workKeys = [...new Set(eligible.map((row) => row.work_key))];
      eligible = db
        .prepare<DocumentRow>(
          'SELECT * FROM active_documents WHERE edition = ? AND work_key IN (SELECT value FROM json_each(?)) ORDER BY ref_id, record_id',
        )
        .all(edition, JSON.stringify(workKeys));
    }
    const matching = eligible.filter((row) => row.language?.toLowerCase() === language);
    if (!matching.length) {
      return {
        found: false,
        reason: 'language_unavailable',
        candidates: eligible,
        notice: 'Choose an available published language or a returned recordId.',
      };
    }
    eligible = matching;
  }
  if (citation.type === 'alias') {
    const current = new Set(eligible.filter(isCurrent).map((row) => row.work_key));
    if (current.size === 1) eligible = eligible.filter((row) => current.has(row.work_key));
  }
  if (
    !language &&
    eligible.length > 1 &&
    eligible.every((row) => row.work_key === 'lov/1814-05-17')
  ) {
    const bokmal = eligible.filter((row) => row.language?.toLowerCase() === 'nb');
    if (bokmal.length === 1) eligible = bokmal;
  }
  const row = eligible[0];
  if (!row) return notFound('unmatched');
  if (eligible.length > 1) return ambiguous(eligible);
  const counterparts = db
    .prepare<DocumentRow>(
      'SELECT * FROM active_documents WHERE work_key = ? AND id <> ? ORDER BY edition, ref_id, record_id',
    )
    .all(row.work_key, row.id);
  const alternatives = new Map(counterparts.map((item) => [item.id, item]));
  for (const candidate of rows) {
    if (candidate.id !== row.id) alternatives.set(candidate.id, candidate);
  }
  return {
    found: true,
    document: row,
    alternatives: [...alternatives.values()],
  };
}

/** Select the partition families that can contain the requested document spelling. */
export function citationFamilies(
  citation: Citation,
  edition?: DocumentEdition,
  crossEdition = false,
): PackageFamily[] {
  if (citation.type === 'record') {
    const filename = recordFilename(citation.key);
    if (filename?.startsWith('gjeldende-lover')) return ['laws'];
    if (filename?.startsWith('gjeldende-sentrale-forskrifter')) return ['central'];
    if (filename?.startsWith('lovtidend-avd1')) return ['gazette1'];
    if (filename?.startsWith('lovtidend-avd2')) return ['gazette2'];
  }
  if (citation.type === 'dok') {
    if (citation.base === 'NL') return ['laws'];
    if (citation.base === 'LTI') return ['gazette1'];
    if (citation.base === 'LTII') return ['gazette2'];
    return ['central'];
  }
  if (citation.type === 'journal') return ['gazette1', 'gazette2'];
  const law = citation.type === 'ref' && citation.key.startsWith('lov/');
  const regulation = citation.type === 'ref' && citation.key.startsWith('forskrift/');
  const consolidated: PackageFamily[] = law
    ? ['laws']
    : regulation
      ? ['central']
      : ['laws', 'central'];
  const gazette: PackageFamily[] = law ? ['gazette1'] : ['gazette1', 'gazette2'];
  if (edition === 'promulgated') return gazette;
  if (edition === 'consolidated' || !crossEdition) return consolidated;
  return [...consolidated, ...gazette];
}

const recordIdentityTuple = z.tuple([z.string().min(1), z.string().min(1)]);

function recordFilename(key: string): string | undefined {
  const encoded = key.slice('norlaw:'.length);
  const payload = Buffer.from(encoded, 'base64url').toString('utf8');
  if (Buffer.from(payload, 'utf8').toString('base64url') !== encoded) return undefined;
  try {
    const tuple = recordIdentityTuple.safeParse(JSON.parse(payload));
    return tuple.success && JSON.stringify(tuple.data) === payload ? tuple.data[0] : undefined;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

/** Report an exact record's absent archive only for a supported package identity. */
export function missingRecordArchive(freshness: Freshness, citation: Citation): string | undefined {
  if (citation.type !== 'record') return undefined;
  const filename = recordFilename(citation.key);
  if (!filename || freshness.packages.some((pkg) => pkg.filename === filename)) return undefined;
  try {
    return packageScope(filename) ? filename : undefined;
  } catch (error) {
    if (error instanceof MirrorFailure && error.code === 'invalid_manifest_range') return undefined;
    throw error;
  }
}

/** A known exact record names only its source archive, even if sibling archives are still building. */
export function citationFreshness(freshness: Freshness, citation: Citation): Freshness {
  if (citation.type !== 'record') return freshness;
  const filename = recordFilename(citation.key);
  const source = freshness.packages.find((pkg) => pkg.filename === filename);
  return source ? { ...freshness, packages: [source] } : freshness;
}
