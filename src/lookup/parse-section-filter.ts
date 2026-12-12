/** @fileoverview Whole-part keys for legal-basis and amendment filters, including parts embedded in a document citation. @module lookup/parse-section-filter */
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import type { DocumentPart, PartLocator } from '../domain/document.js';
import { normalizePartLabel } from '../domain/identity.js';
import type { DocumentRow } from './document-row.js';
import { parsePartLocator } from './parse-part-locator.js';
import type { DocumentResolution } from './resolve-document.js';
import { documentParts, selectPart, withinPath } from './select-part.js';

/** The first key also identifies the selected section or group in override notices. */
type SectionKeys = [string, ...string[]];

/** A normalized chapter, part or appendix label: a group of sections, never one section. */
export const groupLabel = /^(?:kap|del|vedlegg)(?:\d+[a-zæøå]?|[ivxlcdm]+)$/iu;

function sectionKeys(label: string): SectionKeys {
  const numeric = /^§?(\d+(?:[a-zæøå]?[-—]\d+)*(?:[a-zæøå]{1,2}|iii)?)$/u.exec(label);
  const bare = numeric?.[1]?.replaceAll('—', '-');
  return bare ? [`§${bare}`, bare] : [label];
}

function invalidSection(message: string): never {
  throw validationError(message, {
    reason: 'invalid_section_filter',
    recovery: { hint: 'Supply only the section label, such as § 4 or 14-9.' },
  });
}

function wholeSection(value: string, locator: PartLocator | undefined): SectionKeys {
  if (
    locator?.tail?.length ||
    locator?.chapterPath?.length ||
    /[\s/](?:ledd|bokstav|setning|nr\.?|nummer)[\s/]+[^\s/]|[\s/](?:punktum|pkt\.?)(?=$|[\s/])/iu.test(
      value,
    )
  ) {
    invalidSection('The section filter accepts one whole section or authored part label.');
  }
  return sectionKeys(locator?.label ?? normalizePartLabel(value));
}

/** Text search validates citation targets separately and never expands groups. */
export function parseSectionFilter(value: string): SectionKeys {
  return wholeSection(value, parsePartLocator(value));
}

/** A historical label can survive only in another active record's reference to this work. */
function evidenced(db: SqliteHandle, work: string, key: string): boolean {
  return !!db
    .prepare(`SELECT 1 FROM basis_edges e JOIN active_documents d ON d.id=e.doc_id
    WHERE e.target_ref_id=? AND e.target_section=?
    UNION ALL SELECT 1 FROM amendment_evidence e JOIN active_documents d ON d.id=e.doc_id
    WHERE e.affected_ref_id=? AND (e.section_key=? OR
      (json_extract(e.data,'$.move.to.refId')=e.affected_ref_id AND json_extract(e.data,'$.move.to.section')=?))
    LIMIT 1`)
    .get(work, key, work, key, key);
}

type ExplicitSection =
  | { kind: 'group'; locator: PartLocator }
  | { kind: 'section'; keys: SectionKeys }
  | { kind: 'authored'; value: string; keys: SectionKeys };

/** Reject subdivisions before the document lookup when the tool validates its filter first. */
export function parseRelationshipSection(value: string | undefined): ExplicitSection | undefined {
  if (value === undefined) return undefined;
  const text = value.endsWith('.') ? value.slice(0, -1) : value;
  /** Keep printed spacing and article aliases without collapsing adjacent numbers. */
  const address = /^\d/u.test(text) ? `§${text}` : text.replace(/^art(?:icle)?\s*(?=\d)/iu, 'a');
  const locator = parsePartLocator(address);
  if (locator && groupLabel.test(locator.label)) {
    // A comma between chapters joins peers. A part can still qualify a chapter.
    if (locator.chapterPath && /[,;]/u.test(text.replace(/[,;]$/u, ''))) {
      const labels = [...locator.chapterPath, locator.label];
      const kinds = new Set(labels.map((label) => label.match(/^(?:kap|del|vedlegg)/u)?.[0]));
      if (kinds.size !== labels.length)
        invalidSection('The section filter accepts one whole section or authored part label.');
    }
    return { kind: 'group', locator };
  }
  const keys = wholeSection(value, locator);
  // Lovdata also prints §8aa, §8iii and a1ab. A historical section can have no evidence.
  if (
    locator ||
    /^(?:§\s*|art(?:ikkel|\.)\s*|a)\d+(?:\s*[-‐‑–]\s*\d+)*\s*(?!(?:og|nr|jf|av)$)(?:[a-zæøå]{2}|iii)$/iu.test(
      address,
    )
  )
    return { kind: 'section', keys };
  if (text.includes(',') && parsePartLocator(text.slice(0, text.indexOf(',')))) {
    invalidSection('The section filter accepts one whole section or authored part label.');
  }
  return { kind: 'authored', value, keys };
}

function explicitSection(db: SqliteHandle, doc: DocumentRow, filter: ExplicitSection): SectionKeys {
  if (filter.kind === 'section') return filter.keys;

  // Opaque labels need exact source evidence. Never let an ID, URL or a guessed key stand in.
  if (filter.kind === 'authored') {
    const { keys, value } = filter;
    const label = value.normalize('NFC').toLowerCase();
    const authored = db
      .prepare<{ label: string; kind: DocumentPart['kind'] }>(
        "SELECT label,json_extract(data,'$.kind') AS kind FROM parts WHERE doc_id=? AND label_key=?",
      )
      .all(doc.id, keys[0])
      .filter((row) => row.label.trim().normalize('NFC').toLowerCase() === label);
    if (!authored.some((row) => row.kind === 'group')) {
      if (
        authored.some((row) => row.kind === 'provision') ||
        (label === keys[0] && evidenced(db, doc.work_key, keys[0]))
      )
        return keys;
      invalidSection('The section filter does not identify one whole section or authored label.');
    }
  }
  const parts = documentParts(db, doc, 'labelled');
  const groups = parts.filter((part) => part.kind === 'group');
  const selection = selectPart(
    groups,
    doc,
    filter.kind === 'group' ? filter.locator : filter.value,
  );
  if (selection.kind === 'ambiguous')
    invalidSection('The group occurs more than once in this record.');
  if (selection.kind !== 'found' || !selection.part.labelKey)
    invalidSection('The group is missing from this record.');
  const { labelKey, sourcePath } = selection.part;
  const keys = new Set<string>();
  for (const part of parts) {
    if (part.kind === 'provision' && part.labelKey && withinPath(part.sourcePath, sourcePath)) {
      for (const key of sectionKeys(part.labelKey)) keys.add(key);
    }
  }
  keys.delete(labelKey);
  return [labelKey, ...keys];
}

/** The part `resolveDocument()` found embedded in a document citation. */
type EmbeddedPart = Pick<
  Extract<DocumentResolution, { found: true }>,
  'document' | 'provision' | 'unparsedPart'
>;

/** Section keys to filter on, if any, and a disclosure of an embedded part not applied exactly. */
interface SectionFilter {
  notice?: string;
  sections?: SectionKeys;
}

type Embedded =
  | { kind: 'section'; label: string; keys: SectionKeys; text: string; dropped?: string }
  | { kind: 'unapplied'; text: string; notice: string };

const quote = (text: string) => `"${escapeMarkdownInline(text)}"`;
const overridden = ([section]: SectionKeys, part: string) =>
  `Filtered on section ${quote(section)}, not on ${quote(part)} embedded in document.`;

/** Only exact, unique IDs in this record qualify. Stop at the nearest provision, even if unlabelled. */
function anchoredSection(db: SqliteHandle, doc: DocumentRow, id: string): Embedded | undefined {
  type Node = {
    parent_id: number | null;
    label: string | null;
    label_key: string | null;
    kind: DocumentPart['kind'];
  };
  const query =
    "SELECT parent_id,label,label_key,json_extract(data,'$.kind') AS kind FROM parts WHERE doc_id=?";
  const [anchor, duplicate] = db.prepare<Node>(`${query} AND element_id=? LIMIT 2`).all(doc.id, id);
  if (!anchor || duplicate || anchor.kind === 'group') return undefined;
  const subdivision = anchor.kind !== 'provision';
  let node: Node | undefined = anchor;
  if (subdivision) {
    const parent = db.prepare<Node>(`${query} AND id=?`);
    do {
      if (node.parent_id === null) return undefined;
      node = parent.get(doc.id, node.parent_id);
      if (!node) return undefined;
    } while (node.kind !== 'provision');
  }
  const label = node.label_key;
  if (!label) return undefined;
  return {
    kind: 'section',
    label: node.label ?? label,
    keys: sectionKeys(label),
    text: id,
    ...(subdivision && { dropped: `the subdivision at anchor ${quote(id)}` }),
  };
}

/** Classify an embedded part without re-parsing the citation text. */
function embedded(
  db: SqliteHandle,
  { document, provision, unparsedPart }: EmbeddedPart,
): Embedded | undefined {
  if (unparsedPart !== undefined) {
    return {
      kind: 'unapplied',
      text: unparsedPart,
      notice: `Not filtered by ${quote(unparsedPart)} embedded in document: it does not read as one whole section. Pass one whole section as section, such as § 14-9, once per section.`,
    };
  }
  if (!provision) return undefined;
  if (provision.elementId !== undefined) {
    return (
      anchoredSection(db, document, provision.elementId) ?? {
        kind: 'unapplied',
        text: provision.elementId,
        notice: `Not filtered by the element anchor ${quote(provision.elementId)} embedded in document: it does not identify a unique element within a labelled provision in this record. Pass one whole section as section, such as § 14-9.`,
      }
    );
  }
  const { label, chapterPath = [], tail = [] } = provision;
  if (groupLabel.test(label)) {
    const group = [...chapterPath, label].join(' ');
    return {
      kind: 'unapplied',
      text: group,
      notice: `Not filtered by ${quote(group)} embedded in document: a chapter, part or appendix in document is not applied. List its sections with norlaw_get_document using the returned recordId, part ${quote(group)} and outline compact, then pass one as section.`,
    };
  }
  const subdivision = tail.map((step) => `${step.kind} ${step.value}`).join(' ');
  const dropped = [
    ...(chapterPath.length ? [`the chapter path ${quote(chapterPath.join(' '))}`] : []),
    ...(subdivision ? [`the subdivision ${quote(subdivision)}`] : []),
  ];
  return {
    kind: 'section',
    label,
    keys: sectionKeys(label),
    text: [...chapterPath, label, ...(subdivision ? [subdivision] : [])].join(' '),
    ...(dropped.length && { dropped: dropped.join(' and ') }),
  };
}

/** Resolve relationship keys in the selected snapshot. An explicit section or group wins. */
export function sectionFilter(
  db: SqliteHandle,
  part: EmbeddedPart,
  value: ExplicitSection | undefined,
): SectionFilter {
  const explicit = value === undefined ? undefined : explicitSection(db, part.document, value);
  const found = embedded(db, part);
  if (!found) return explicit ? { sections: explicit } : {};
  if (found.kind === 'unapplied') {
    return explicit
      ? { sections: explicit, notice: overridden(explicit, found.text) }
      : { notice: found.notice };
  }
  if (explicit && !found.keys.includes(explicit[0])) {
    return {
      sections: explicit,
      notice: `${overridden(explicit, found.text)} Pass ${quote(found.label)} as section to filter on it instead.`,
    };
  }
  return {
    sections: explicit ?? found.keys,
    ...(found.dropped && {
      notice: `Filtered on the whole section ${quote(found.label)}, without ${found.dropped} embedded in document: a section filter matches whole sections only.`,
    }),
  };
}
