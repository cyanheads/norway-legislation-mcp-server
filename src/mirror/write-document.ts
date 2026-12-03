/** @fileoverview Persist the parsed document envelope and its indexed relations. @module mirror/write-document */
import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import type { ParsedDocument } from '../domain/document.js';
import { normalizeAlias } from '../domain/identity.js';

/** Prepare one set of statements per worker run. The caller owns transactions and fencing. */
export function documentWriter(
  db: SqliteHandle,
): (generation: number, document: ParsedDocument) => void {
  const putDocument = db.prepare(`
    INSERT INTO documents(generation_id,member,record_id,work_key,ref_id,dok_id,legacy_id,eli,
      journal_number,edition,kind,language,ministry_key,subunit_key,place_key,amending,status,
      title,title_key,promulgation_date,last_change_date,metadata)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const putPart = db.prepare(`
    INSERT INTO parts(doc_id,parent_id,position,source_path,label,label_key,element_id,typed_path,
      heading,size_bytes,status,repeal_date,language,markdown,plain_text,searchable,data)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const putLink = db.prepare(
    'INSERT OR IGNORE INTO part_links(part_id,target_ref_id,section_key) VALUES (?,?,?)',
  );
  const putAlias = db.prepare(
    'INSERT OR IGNORE INTO aliases(doc_id,key,alias_kind) VALUES (?,?,?)',
  );
  const putTerm = db.prepare('INSERT OR IGNORE INTO title_terms(doc_id,term) VALUES (?,?)');
  const putMinistry = db.prepare(
    'INSERT OR IGNORE INTO document_ministries(doc_id,key,name) VALUES (?,?,?)',
  );
  const putArea = db.prepare('INSERT OR IGNORE INTO legal_areas(doc_id,value) VALUES (?,?)');
  const putCelex = db.prepare('INSERT OR IGNORE INTO celex_links(doc_id,value) VALUES (?,?)');
  const putInForce = db.prepare('INSERT OR IGNORE INTO in_force_dates(doc_id,value) VALUES (?,?)');
  const putPlace = db.prepare('INSERT OR IGNORE INTO place_terms(doc_id,value) VALUES (?,?)');
  const putBasis = db.prepare(
    'INSERT INTO basis_edges(doc_id,position,target_ref_id,target_section,url,raw) VALUES (?,?,?,?,?,?)',
  );
  const putEvidence = db.prepare(`
    INSERT INTO amendment_evidence(doc_id,part_id,affected_ref_id,amending_ref_id,section_key,
      part_path,action,evidence_type,position,raw,effect_dates,data) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  const putNote = db.prepare(
    'INSERT INTO gazette_notes(doc_id,position,subtype,markdown) VALUES (?,?,?,?)',
  );

  return (generation, document) => {
    const { parts, ...metadata } = document;
    const id = Number(
      putDocument.run(
        generation,
        document.source.member,
        document.recordId,
        document.workKey,
        document.refId,
        document.dokId.toLowerCase(),
        document.legacyId?.toLowerCase() ?? null,
        document.eli ?? null,
        document.journalNumber ?? null,
        document.edition,
        document.kind,
        document.language ?? null,
        document.ministry ? normalizeAlias(document.ministry) : null,
        document.subunit ? normalizeAlias(document.subunit) : null,
        document.appliesTo ? normalizeAlias(document.appliesTo) : null,
        Number(document.amending),
        document.status,
        document.title,
        normalizeAlias(document.title),
        document.promulgationDate ?? null,
        document.lastChange?.date ?? null,
        JSON.stringify(metadata),
      ).lastInsertRowid,
    );
    for (const ministry of document.ministries ?? []) {
      const key = normalizeAlias(ministry);
      if (key) putMinistry.run(id, key, ministry);
    }
    for (const alias of document.aliases) {
      const key = normalizeAlias(alias.value);
      if (!key) continue;
      putAlias.run(id, key, alias.kind);
      for (const term of key.split(' ')) putTerm.run(id, term);
    }
    for (const area of document.legalAreas) {
      putArea.run(id, area.code.toLowerCase());
      if (area.name) putArea.run(id, normalizeAlias(area.name));
    }
    for (const value of document.celex) putCelex.run(id, value.toUpperCase());
    for (const value of document.commencement.dates) putInForce.run(id, value);
    if (document.appliesTo) {
      for (const value of normalizeAlias(document.appliesTo).split(' ').filter(Boolean))
        putPlace.run(id, value);
    }
    const partIds = new Map<string, number>();
    const provisionAncestors = new Set<string>();
    const covered = new Set<string>();
    for (const part of parts) {
      if (part.kind !== 'provision') continue;
      for (let depth = 0; depth < part.sourcePath.length; depth++) {
        provisionAncestors.add(JSON.stringify(part.sourcePath.slice(0, depth)));
      }
    }
    const hasProvisions = provisionAncestors.has('[]');
    for (const [position, part] of parts.entries()) {
      const { markdown, text, ...data } = part;
      const path = JSON.stringify(part.sourcePath);
      const parentPath = part.sourcePath.length
        ? JSON.stringify(part.sourcePath.slice(0, -1))
        : null;
      const parent = parentPath === null ? null : partIds.get(parentPath);
      if (parent === undefined) throw new Error('Missing parsed source-path parent');
      const coveredByParent = parentPath !== null && covered.has(parentPath);
      const searchable =
        !coveredByParent &&
        (hasProvisions
          ? part.kind === 'provision' || (part.kind === 'block' && !provisionAncestors.has(path))
          : part.kind === 'body');
      if (searchable || coveredByParent) covered.add(path);
      const partId = Number(
        putPart.run(
          id,
          parent,
          position,
          path,
          part.label ?? null,
          part.labelKey ?? null,
          part.elementId ?? null,
          JSON.stringify(part.tail),
          part.heading ?? null,
          Buffer.byteLength(markdown),
          part.state,
          part.repealDate ?? null,
          part.language ?? null,
          markdown,
          text,
          Number(searchable),
          JSON.stringify(data),
        ).lastInsertRowid,
      );
      partIds.set(path, partId);
      if (searchable && text) {
        for (const { refId, section } of part.links) {
          if (refId) putLink.run(partId, refId, section ?? '');
        }
      }
    }
    for (const [position, edge] of document.basis.entries()) {
      if (edge.refId)
        putBasis.run(id, position, edge.refId, edge.section ?? null, edge.url, edge.raw);
    }
    for (const [position, evidence] of document.amendments.entries()) {
      const partId = evidence.sourcePath
        ? partIds.get(JSON.stringify(evidence.sourcePath))
        : undefined;
      putEvidence.run(
        id,
        partId ?? null,
        evidence.affectedRefId,
        evidence.amendingRefId,
        evidence.section ?? null,
        evidence.partPath ?? null,
        evidence.action ?? null,
        evidence.type,
        position,
        evidence.raw,
        JSON.stringify(evidence.commencement?.dates ?? []),
        JSON.stringify(evidence),
      );
    }
    for (const [position, note] of document.gazetteNotes.entries()) {
      putNote.run(id, position, note.subtype, note.markdown);
    }
  };
}
