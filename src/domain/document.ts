/**
 * @fileoverview Parsed Lovdata records and source-addressable body parts.
 * @module domain/document
 */

/** Bump when a parser change invalidates persisted body paths or derivations. */
export const PARSER_VERSION = 10;

export const documentBases = ['NL', 'SF', 'DEL', 'INS', 'STV', 'LTI', 'LTII'] as const;
export type DocumentBase = (typeof documentBases)[number];
export type DocumentKind =
  | 'law'
  | 'central_regulation'
  | 'delegation_decision'
  | 'instruction'
  | 'storting_resolution'
  | 'local_regulation';
export type DocumentEdition = 'consolidated' | 'promulgated';
export type DocumentStatus = 'in_force' | 'partly_pending' | 'not_in_force' | 'unknown';
export type PartStep =
  | { kind: 'ledd' | 'nr' | 'setning'; value: number }
  | { kind: 'bokstav'; value: string };

export interface PartLocator {
  chapterPath?: string[];
  elementId?: string;
  label: string;
  tail?: PartStep[];
}

export interface DocumentSource {
  filename: string;
  lastModified: string;
  member: string;
}

export interface Commencement {
  dates: string[];
  flags: string[];
  qualifiers: string[];
  ranges: { from: string; to: string }[];
  raw?: string;
}

export interface SourceLink {
  celex?: string;
  raw: string;
  refId?: string;
  section?: string;
  text: string;
  url: string;
}

export interface DocumentPart {
  absoluteAddress?: string;
  authoredUrl?: string;
  chapterPath: string[];
  commencement?: Commencement;
  elementId?: string;
  footnotes?: string[];
  heading?: string;
  kind: 'body' | 'group' | 'provision' | 'block';
  label?: string;
  labelKey?: string;
  language?: string;
  links: SourceLink[];
  markdown: string;
  numberedLedd?: true;
  rawLanguage?: string;
  repealDate?: string;
  sourcePath: number[];
  state: 'current' | 'future' | 'repealed';
  tail: PartStep[];
  text: string;
  url?: string;
}

export interface AmendmentEndpoint {
  partPath?: string;
  refId: string;
  section?: string;
}

export interface AmendmentEvidence {
  action?: 'change' | 'add' | 'repeal' | 'move';
  affectedRefId: string;
  amendingRefId: string;
  commencement?: Commencement;
  modifiesAmendmentRefId?: string;
  move?: { from: AmendmentEndpoint; to: AmendmentEndpoint };
  noteClause?: string;
  partPath?: string;
  raw: string;
  section?: string;
  sourcePath?: number[];
  type: 'note' | 'announcement_header' | 'structured_target';
}

export interface ParsedDocument {
  abbreviation?: string;
  aliases: { value: string; kind: 'title' | 'short_title' | 'abbreviation' }[];
  amending: boolean;
  amendments: AmendmentEvidence[];
  appliesTo?: string;
  base: DocumentBase;
  basis: SourceLink[];
  celex: string[];
  commencement: Commencement;
  dokId: string;
  edition: DocumentEdition;
  eli?: string;
  gazetteNotes: { subtype: string; markdown: string }[];
  headers: Record<string, string[]>;
  journalNumber?: string;
  kind: DocumentKind;
  language?: string;
  lastChange?: { refId?: string; date?: string; raw: string };
  legacyId?: string;
  legalAreas: { code: string; name?: string }[];
  legislativeHistory: string[];
  ministries?: string[];
  ministry?: string;
  parts: DocumentPart[];
  promulgationDate?: string;
  recordId: string;
  refId: string;
  shortTitle?: string;
  source: DocumentSource;
  status: DocumentStatus;
  subunit?: string;
  title: string;
  url: string;
  withdrawn: boolean;
  workKey: string;
}
