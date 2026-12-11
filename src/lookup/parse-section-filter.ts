/** @fileoverview Whole-part keys for legal-basis and amendment filters, including parts embedded in a document citation. @module lookup/parse-section-filter */
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import type { PartLocator } from '../domain/document.js';
import { normalizePartLabel } from '../domain/identity.js';
import { parsePartLocator } from './parse-part-locator.js';

/** Source keys a section filter matches: both spellings of a numbered section, else one label. */
export type SectionKeys = [string, ...string[]];

/** A normalized chapter, part or appendix label: a group of sections, never one section. */
export const groupLabel = /^(?:kap|del|vedlegg)(?:\d+[a-zæøå]?|[ivxlcdm]+)$/iu;

function sectionKeys(label: string): SectionKeys {
  const numeric = /^§?(\d+[a-zæøå]?(?:[-—]\d+[a-zæøå]?)*)$/u.exec(label);
  const bare = numeric?.[1]?.replaceAll('—', '-');
  return bare ? [`§${bare}`, bare] : [label];
}

/** Match both source spellings of a numbered section while rejecting subdivision filters. */
export function parseSectionFilter(value: string): SectionKeys {
  const locator = parsePartLocator(value);
  if (
    locator?.tail?.length ||
    locator?.chapterPath?.length ||
    /[\s/](?:ledd|bokstav|setning|nr\.?|nummer)[\s/]+[^\s/]|[\s/](?:punktum|pkt\.?)(?=$|[\s/])/iu.test(
      value,
    )
  ) {
    throw validationError('The section filter accepts one whole section or authored part label.', {
      reason: 'invalid_section_filter',
      recovery: { hint: 'Supply only the section label, such as § 4 or 14-9.' },
    });
  }
  return sectionKeys(locator?.label ?? normalizePartLabel(value));
}

/** The part `resolveDocument()` found embedded in a document citation. */
export interface EmbeddedPart {
  provision?: PartLocator | undefined;
  unparsedPart?: string | undefined;
}

/** Section keys to filter on, if any, and a disclosure of an embedded part not applied exactly. */
export interface SectionFilter {
  notice?: string;
  sections?: SectionKeys;
}

type Embedded =
  | { kind: 'section'; label: string; keys: SectionKeys; text: string; dropped?: string }
  | { kind: 'unapplied'; text: string; notice: string };

const quote = (text: string) => `"${escapeMarkdownInline(text)}"`;
const overridden = ([section]: SectionKeys, part: string) =>
  `Filtered on section ${quote(section)}, not on ${quote(part)} embedded in document.`;

/** Classify an embedded part from its parsed fields alone; the citation text is never re-read. */
function embedded({ provision, unparsedPart }: EmbeddedPart): Embedded | undefined {
  if (unparsedPart !== undefined) {
    return {
      kind: 'unapplied',
      text: unparsedPart,
      notice: `Not filtered by ${quote(unparsedPart)} embedded in document: it does not read as one whole section. Pass one whole section as section, such as § 14-9, once per section.`,
    };
  }
  if (!provision) return undefined;
  if (provision.elementId !== undefined) {
    return {
      kind: 'unapplied',
      text: provision.elementId,
      notice: `Not filtered by the element anchor ${quote(provision.elementId)} embedded in document: an anchor is not a section label. Pass one whole section as section, such as § 14-9.`,
    };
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

/**
 * Choose the section keys a relationship filter applies. An explicit `section`, already parsed,
 * always wins. Otherwise a whole section or article embedded in `document` applies as the filter,
 * and a subdivision or chapter-qualified section applies its whole section. A chapter, part or
 * appendix label, an element anchor, or an unparsed part is never applied and never rejected.
 * `notice` names whatever embedded part was not applied exactly, and is absent otherwise.
 */
export function sectionFilter(
  part: EmbeddedPart,
  explicit: SectionKeys | undefined,
): SectionFilter {
  const found = embedded(part);
  if (!found) return explicit ? { sections: explicit } : {};
  if (found.kind === 'unapplied') {
    return explicit
      ? { sections: explicit, notice: overridden(explicit, found.text) }
      : { notice: found.notice };
  }
  if (explicit && !explicit.some((key) => found.keys.includes(key))) {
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
