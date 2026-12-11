/**
 * @fileoverview Parses one Lovdata archive member into an atomic mirror document.
 * @module domain/parse-document
 */

import { Buffer } from 'node:buffer';
import { parse } from 'parse5';
import { headerCommencementLinks } from './change-note.js';
import { deriveStatus, extractDate, parseCommencement, sourceBuildDay } from './commencement.js';
import {
  type AmendmentEvidence,
  type DocumentKind,
  type DocumentSource,
  documentBases,
  type ParsedDocument,
  type SourceLink,
} from './document.js';
import { languageTag, normalizeRefId } from './identity.js';
import { readParts, standaloneNotes } from './read-parts.js';
import {
  attr,
  type Element,
  elements,
  hasClass,
  identifyLink,
  linkOf,
  publishedUrl,
  sourceText,
} from './source-html.js';

const kinds = new Map<string, DocumentKind>([
  ['NL', 'law'],
  ['SF', 'central_regulation'],
  ['DEL', 'delegation_decision'],
  ['INS', 'instruction'],
  ['STV', 'storting_resolution'],
  ['LTII', 'local_regulation'],
]);

const amendingTitle =
  /^(?:endrings(?:lov|forskrift|vedtak|instruks)\b|(?:lov|forskrift|vedtak|instruks) om (?:endring(?:er|ar)? (?:i |av (?:lov|forskrift|vedtak|instruks)\b)|opphev(?:else|ing) av ))/iu;
const writtenStandardSuffix = /\s+\((?:bokmål|nynorsk)\)$/iu;

/** Identifies a mandatory source record violation so the importer can retain the previous build. */
export class DocumentParseError extends Error {
  readonly code = 'invalid_document';
  constructor(
    readonly source: DocumentSource,
    reason: string,
  ) {
    super(`${source.filename}/${source.member}: ${reason}`);
    this.name = 'DocumentParseError';
  }
}

/** Encodes the exact package/member pair independently of the legislation's logical work identity. */
export function recordIdentity(source: DocumentSource): string {
  return `norlaw:${Buffer.from(JSON.stringify([source.filename, source.member]), 'utf8').toString('base64url')}`;
}

/** Parses header and body, rejecting missing or contradictory mandatory source identity. */
export function parseDocument(html: string, source: DocumentSource): ParsedDocument {
  const dom = parse(html);
  const htmlElement = dom.childNodes.find(
    (node): node is Element => 'tagName' in node && node.tagName === 'html',
  );
  const body = htmlElement?.childNodes.find(
    (node): node is Element => 'tagName' in node && node.tagName === 'body',
  );
  if (!body) throw new DocumentParseError(source, 'HTML body is missing');
  let header: Element | undefined;
  let main: Element | undefined;
  for (const node of elements(body)) {
    if (node.tagName === 'header' && hasClass(node, 'documentHeader')) header = node;
    if (node.tagName === 'main' && hasClass(node, 'documentBody')) main = node;
    if (header && main) break;
  }
  if (!header || !main)
    throw new DocumentParseError(source, 'Lovdata header or legislation body is missing');
  const rawHeaders = new Map<string, Element[]>();
  const headers: ParsedDocument['headers'] = Object.create(null);
  for (const node of elements(header)) {
    if (node.tagName !== 'dd') continue;
    const key = attr(node, 'class')?.trim();
    if (!key || key === 'table-of-contents') continue;
    const nodes = rawHeaders.get(key) ?? [];
    nodes.push(node);
    rawHeaders.set(key, nodes);
    headers[key] ??= [];
    headers[key].push(sourceText(node));
  }
  const value = (key: string) => headers[key]?.find(Boolean);
  const rawRefId = value('refid');
  const refId = rawRefId && normalizeRefId(rawRefId);
  const dokId = value('dokid');
  const title = value('title');
  if (!refId || !dokId || !title)
    throw new DocumentParseError(source, 'Valid refID, dokID and title are required');
  const dok = /^(NL|SF|DEL|INS|STV|LTI|LTII)\/(.+)$/iu.exec(dokId);
  const prefix = dok?.[1]?.toUpperCase();
  const base = documentBases.find((name) => name === prefix);
  if (!base || !dok?.[2] || normalizeRefId(dok[2]) !== refId) {
    throw new DocumentParseError(source, 'refID and dokID disagree');
  }
  const law = refId.startsWith('lov/');
  if (base !== 'LTI' && (base === 'NL') !== law)
    throw new DocumentParseError(source, 'dokID base and refID type disagree');
  const kind = base === 'LTI' ? (law ? 'law' : 'central_regulation') : kinds.get(base);
  if (!kind) throw new DocumentParseError(source, 'Unrecognized document base');
  const edition = base === 'LTI' || base === 'LTII' ? 'promulgated' : 'consolidated';
  const authoredUrl = attr(main, 'data-lovdata-url');
  const url = publishedUrl(authoredUrl ?? dokId) ?? `https://lovdata.no/dokument/${dokId}`;
  const rawLanguage = htmlElement && attr(htmlElement, 'lang');
  const language = languageTag(rawLanguage);
  if (rawLanguage && !language) headers.htmlLanguage = [rawLanguage];
  const { parts, amendments, gazetteNotes } = readParts(
    main,
    standaloneNotes(body, main),
    url,
    refId,
    language,
  );
  if (!parts[0]?.markdown) throw new DocumentParseError(source, 'Legislation body is empty');
  const headerLinks = (key: string): SourceLink[] =>
    (rawHeaders.get(key) ?? []).flatMap((node) =>
      [...elements(node)].flatMap((child) => {
        if (child.tagName !== 'a') return [];
        const link = linkOf(child, url);
        return link ? [link] : [];
      }),
    );
  /** Each list item's linked legislation, else the refIDs written in its text with their part paths. */
  const headerEntries = (key: string): SourceLink[] =>
    (rawHeaders.get(key) ?? []).flatMap((element) => {
      const items = [...elements(element)].filter((node) => node.tagName === 'li');
      return (items.length ? items : [element]).flatMap((item) => {
        const links = [...elements(item)].flatMap((node) => {
          const link = node.tagName === 'a' ? linkOf(node, url) : undefined;
          return link?.refId ? [link] : [];
        });
        if (links.length) return links;
        const text = sourceText(item);
        return [
          ...text.matchAll(
            /(?:lov|forskrift)\/\d{4}-\d{2}-\d{2}(?:-\d+)?(?:-[\p{L}][\p{L}\d-]*)?(?:\/[^\s,;]+)?/giu,
          ),
        ].flatMap(([raw]) => {
          const targetUrl = publishedUrl(raw);
          const target = targetUrl && identifyLink(targetUrl);
          return target && targetUrl
            ? [
                {
                  raw,
                  text,
                  url: targetUrl,
                  refId: target.refId,
                  ...(target.section && { section: target.section }),
                },
              ]
            : [];
        });
      });
    });
  const basis = headerEntries('basedOn');
  // Lovdata area codes are dotted numbers whose segments may end in a letter, such as 33a.03.
  const legalAreas = headerLinks('legalArea').flatMap((link) => {
    const code = /(?:^|\/)legal-areas\/(\d+[a-z]?(?:\.\d+[a-z]?)*)(?:[/?#]|$)/iu.exec(
      link.raw,
    )?.[1];
    return code ? [{ code, ...(link.text && { name: link.text }) }] : [];
  });
  const changes: AmendmentEvidence[] = [];
  const commencementLinks =
    edition === 'consolidated'
      ? headerCommencementLinks(rawHeaders.get('miscInformation') ?? [], url)
      : new Set<string>();
  // One evidence row per named target address; a section-less row only for a whole-document entry.
  const headerTargets = new Map<string, AmendmentEvidence>();
  for (const entry of headerEntries('changesToDocuments')) {
    const target = identifyLink(entry.url);
    if (!target || target.refId === refId) continue;
    const { refId: affectedRefId, ...address } = target;
    const key = JSON.stringify([affectedRefId, address.partPath]);
    if (!headerTargets.has(key))
      headerTargets.set(key, {
        affectedRefId,
        amendingRefId: refId,
        ...address,
        type: 'announcement_header',
        raw: entry.raw,
      });
  }
  changes.push(...headerTargets.values());
  const rawShortTitle = value('titleShort');
  const shortParts = rawShortTitle?.split(/\s+[–—]\s+/u);
  const inferredAbbreviation =
    shortParts?.length === 2 && /^(?:[\p{L}\d.]+\s*){1,4}$/u.test(shortParts[1] ?? '')
      ? shortParts[1]
      : undefined;
  const abbreviation = value('abbreviation') ?? inferredAbbreviation;
  const shortTitle = inferredAbbreviation ? shortParts?.[0] : rawShortTitle;
  const aliases: ParsedDocument['aliases'] = [{ value: title, kind: 'title' }];
  if (shortTitle) aliases.push({ value: shortTitle, kind: 'short_title' });
  if (rawShortTitle && rawShortTitle !== shortTitle)
    aliases.push({ value: rawShortTitle, kind: 'short_title' });
  for (const alias of [...aliases]) {
    const unqualified = alias.value.replace(writtenStandardSuffix, '');
    if (unqualified !== alias.value) aliases.push({ ...alias, value: unqualified });
  }
  if (abbreviation) aliases.push({ value: abbreviation, kind: 'abbreviation' });
  const celex = [
    ...new Set(
      [
        ...headerLinks('eeaReferences'),
        ...headerLinks('miscInformation'),
        ...parts[0].links,
      ].flatMap((link) => (link.celex ? [link.celex] : [])),
    ),
  ];
  const legislativeHistory = [
    ...new Set(
      (headers.miscInformation ?? []).flatMap((raw) =>
        [
          ...raw.matchAll(
            /\b(?:Prop\.|Innst\.|Lovvedtak)\s*\d+[\p{L}\d ().–-]*?(?:\(\d{4}\s*[–-]\s*\d{4}\)|(?=[,;.]|$))/giu,
          ),
        ].map((match) => match[0].trim()),
      ),
    ),
  ];
  const commencement = parseCommencement(value('dateInForce'));
  const day = sourceBuildDay(source.lastModified);
  // Gazette replacement markup describes the affected instrument, not the announcement.
  const hasFuture = parts.some((part) =>
    edition === 'consolidated'
      ? part.state === 'future'
      : part.commencement?.dates.some((date) => date > day),
  );
  const status = deriveStatus(commencement, day, hasFuture);
  const legacyId = value('legacyID');
  const eli = value('eli');
  const journalNumber = value('journalNumber');
  const ministry = value('ministry');
  const ministries = [
    ...new Set(
      (rawHeaders.get('ministry') ?? []).flatMap((element) => {
        const items = [...elements(element)].filter((node) => node.tagName === 'li');
        // A comma or "og" inside a department name is part of its published spelling.
        return (items.length ? items : [element])
          .flatMap((item) =>
            sourceText(item).split(/(?<=departementet)(?:,\s+|\s+og\s+)(?=\p{Lu})/u),
          )
          .filter(Boolean);
      }),
    ),
  ];
  const subunit = value('subunit');
  const appliesTo = value('appliesTo');
  const promulgationDate = extractDate(value('dateOfPublication') ?? '');
  const rawChange = value('lastChangedBy') ?? value('lastChangeInForce');
  const changeLink = headerLinks('lastChangedBy').find((link) => link.refId)?.refId;
  const effectiveDate = extractDate(value('lastChangeInForce') ?? '');
  const lastChange = rawChange
    ? {
        raw: rawChange,
        ...(changeLink && { refId: changeLink }),
        ...(effectiveDate && { date: effectiveDate }),
      }
    : undefined;
  const authoredWork = authoredUrl && identifyLink(url)?.refId;
  const languageVariant =
    /^(nl\/nl-18140517-000)-nn\.xml$/iu.test(source.member) && refId === 'lov/1814-05-17'
      ? 'lov/1814-05-17-nn'
      : undefined;
  return {
    source,
    recordId: recordIdentity(source),
    refId: languageVariant ?? refId,
    workKey: authoredWork === refId ? authoredWork : refId,
    dokId,
    base,
    kind,
    edition,
    title,
    url,
    status,
    commencement,
    headers,
    aliases,
    legalAreas,
    celex,
    legislativeHistory,
    parts,
    basis,
    amendments: [
      ...changes,
      ...amendments.filter(
        (note) => !note.modifiesAmendmentRefId || !commencementLinks.has(note.amendingRefId),
      ),
    ],
    gazetteNotes,
    amending: amendingTitle.test(title),
    withdrawn: gazetteNotes.some((note) => note.subtype.toLowerCase() === 'utgått'),
    ...(language && { language }),
    ...(shortTitle && { shortTitle }),
    ...(abbreviation && { abbreviation }),
    ...(legacyId && { legacyId }),
    ...(eli && { eli }),
    ...(journalNumber && { journalNumber }),
    ...(ministry && { ministry }),
    ministries,
    ...(subunit && { subunit }),
    ...(appliesTo && { appliesTo }),
    ...(promulgationDate && { promulgationDate }),
    ...(lastChange && { lastChange }),
  };
}
