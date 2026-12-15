/** @fileoverview Public summaries and build identity for active SQLite document records. @module lookup/document-row */

import { z } from '@cyanheads/mcp-ts-core';
import type { ParsedDocument } from '../domain/document.js';

export interface DocumentRow {
  built_at: string;
  dok_id: string;
  edition: ParsedDocument['edition'];
  filename: string;
  id: number;
  kind: ParsedDocument['kind'];
  language: string | null;
  last_modified: string;
  metadata: string;
  parser_version: number;
  record_id: string;
  ref_id: string;
  size_bytes: number;
  status: ParsedDocument['status'];
  work_key: string;
}

export const editionSchema = z.enum(['consolidated', 'promulgated']);
export const statusBasisSchema = z
  .enum(['consolidated_commencement', 'announcement_commencement'])
  .describe('Publication context of the commencement evidence.');
export const ministriesSchema = z
  .array(z.string())
  .optional()
  .describe(
    'Individual issuing ministries as published. Omitted until an older build is refreshed.',
  );

/** Describe the commencement evidence for the record's edition. */
export function statusBasisFor(
  edition: ParsedDocument['edition'],
): z.infer<typeof statusBasisSchema> {
  return edition === 'promulgated' ? 'announcement_commencement' : 'consolidated_commencement';
}

export const kindSchema = z.enum([
  'law',
  'central_regulation',
  'delegation_decision',
  'instruction',
  'storting_resolution',
  'local_regulation',
]);
const dateSchema = z.iso.date();

/** Exact source generation identity, including the version of the content parser. */
export const sourceBuildSchema = z
  .strictObject({
    filename: z.string().describe('Lovdata archive filename.'),
    lastModified: z.string().describe('Advertised source build modification instant.'),
    sizeBytes: z.number().int().nonnegative().describe('Compressed archive size in bytes.'),
    builtAt: z.string().describe('Time the build was activated.'),
    parserVersion: z
      .number()
      .int()
      .nonnegative()
      .describe('Content parser version used for this build.'),
  })
  .describe('Archive snapshot and parser revision.');

/** Return the build bound to the row read from the active generation. */
export function sourceBuild(
  row: Pick<
    DocumentRow,
    'filename' | 'last_modified' | 'size_bytes' | 'built_at' | 'parser_version'
  >,
): z.infer<typeof sourceBuildSchema> {
  return {
    filename: row.filename,
    lastModified: row.last_modified,
    sizeBytes: row.size_bytes,
    builtAt: row.built_at,
    parserVersion: row.parser_version,
  };
}

/** Decode metadata previously validated by the single package writer. */
export function documentMetadata(row: DocumentRow): Omit<ParsedDocument, 'parts'> {
  return JSON.parse(row.metadata);
}

/** Document identity, published metadata and provenance shared by all lookup tools. */
export const summarySchema = z
  .strictObject({
    recordId: z.string().describe('Opaque identifier for this archive member.'),
    refId: z.string().describe('Normalized source reference ID.'),
    dokId: z.string().describe('Authored Lovdata document ID, including its base.'),
    kind: kindSchema.describe('Kind of legislation.'),
    edition: editionSchema.describe('Consolidated instrument or gazette publication.'),
    title: z.string().describe('Published title.'),
    language: z.string().optional().describe('Published language, as a BCP 47 tag.'),
    shortTitle: z.string().optional().describe('Published short title.'),
    abbreviation: z.string().optional().describe('Published abbreviation.'),
    status: z
      .enum(['in_force', 'partly_pending', 'not_in_force', 'unknown'])
      .describe('Observed commencement at the source build.'),
    withdrawn: z
      .literal(true)
      .optional()
      .describe(
        'The gazette marks this record as withdrawn. Pass its recordId to norlaw_get_document to read gazetteNotes.',
      ),
    dateInForceRaw: z.string().optional().describe('Authored commencement field.'),
    lastChange: z
      .strictObject({
        refId: z.string().optional().describe('Reference ID of the amending instrument.'),
        date: dateSchema.optional().describe('Observed effective date of the change.'),
        raw: z.string().describe('Authored last-change field.'),
      })
      .optional()
      .describe('Last change reported by the source.'),
    url: z.string().describe('Lovdata source URL for this record.'),
    build: sourceBuildSchema.describe('Source archive and build used for this record.'),
  })
  .describe('Published legislation record and its source build.');

/** Map an active row to its public identity and source citation. */
export function documentSummary(row: DocumentRow): z.infer<typeof summarySchema> {
  const doc = documentMetadata(row);
  return {
    recordId: doc.recordId,
    refId: doc.refId,
    dokId: doc.dokId,
    kind: doc.kind,
    edition: doc.edition,
    title: doc.title,
    ...(doc.language !== undefined && { language: doc.language }),
    ...(doc.shortTitle !== undefined && { shortTitle: doc.shortTitle }),
    ...(doc.abbreviation !== undefined && { abbreviation: doc.abbreviation }),
    status: doc.status,
    ...(doc.withdrawn && { withdrawn: true as const }),
    ...(doc.commencement.raw !== undefined && { dateInForceRaw: doc.commencement.raw }),
    ...(doc.lastChange !== undefined && { lastChange: doc.lastChange }),
    url: doc.url,
    build: sourceBuild(row),
  };
}
