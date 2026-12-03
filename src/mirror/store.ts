/** @fileoverview SQLite schema and store for package generations. @module mirror/store */

import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { sqliteMirrorStore } from '@cyanheads/mcp-ts-core/mirror';

const name = 'norway-legislation-mcp-server';
const defaultDirectory =
  process.platform === 'darwin'
    ? join(homedir(), 'Library', 'Caches')
    : process.platform === 'win32'
      ? process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
      : process.env.XDG_CACHE_HOME || join(homedir(), '.cache');

/** Writable root shared by the serving process and worker. */
export const mirrorDirectory = resolve(
  process.env.NORLAW_MIRROR_DIR || join(defaultDirectory, name),
);

/** Shared store schema and framework lease. */
export const store = sqliteMirrorStore({
  path: join(mirrorDirectory, 'legislation.sqlite'),
  table: 'package_sync',
  primaryKey: 'filename',
  columns: { filename: 'TEXT', last_modified: 'TEXT', size_bytes: 'INTEGER' },
  version: 3,
  migrations: [
    {
      version: 1,
      up(db) {
        db.exec(`
        CREATE TABLE manifest_state (
          id INTEGER PRIMARY KEY CHECK (id = 1), checked_at TEXT, failure_code TEXT, failure_at TEXT
        );
        INSERT INTO manifest_state(id) VALUES (1);
        CREATE TABLE packages (
          filename TEXT PRIMARY KEY, family TEXT NOT NULL, last_modified TEXT, size_bytes INTEGER,
          active_generation INTEGER, checked_at TEXT, failure_code TEXT, failure_at TEXT,
          status TEXT NOT NULL, writer_token TEXT, superseded INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE generations (
          id INTEGER PRIMARY KEY, filename TEXT NOT NULL REFERENCES packages(filename),
          last_modified TEXT NOT NULL, size_bytes INTEGER NOT NULL, built_at TEXT,
          parser_version INTEGER NOT NULL, UNIQUE(filename,last_modified,size_bytes,parser_version)
        );
        CREATE INDEX packages_generation ON packages(active_generation);
        CREATE TABLE documents (
          id INTEGER PRIMARY KEY, generation_id INTEGER NOT NULL REFERENCES generations(id) ON DELETE CASCADE,
          member TEXT NOT NULL, record_id TEXT NOT NULL, work_key TEXT NOT NULL, ref_id TEXT NOT NULL,
          dok_id TEXT NOT NULL, legacy_id TEXT, eli TEXT, journal_number TEXT, edition TEXT NOT NULL,
          kind TEXT NOT NULL, language TEXT, ministry_key TEXT, subunit_key TEXT, place_key TEXT,
          amending INTEGER NOT NULL, status TEXT NOT NULL, title TEXT NOT NULL, title_key TEXT NOT NULL,
          promulgation_date TEXT, last_change_date TEXT, metadata TEXT NOT NULL,
          UNIQUE(generation_id,member)
        );
        CREATE INDEX document_record ON documents(record_id);
        CREATE INDEX document_work ON documents(work_key);
        CREATE INDEX document_ref ON documents(ref_id);
        CREATE INDEX document_dok ON documents(dok_id);
        CREATE INDEX document_legacy ON documents(legacy_id);
        CREATE INDEX document_eli ON documents(eli);
        CREATE INDEX document_journal ON documents(journal_number);
        CREATE INDEX document_edition ON documents(edition,kind,status);
        CREATE INDEX document_ministry ON documents(ministry_key);
        CREATE INDEX document_title ON documents(title_key);
        CREATE INDEX document_promulgation ON documents(promulgation_date);
        CREATE INDEX document_changed ON documents(last_change_date);
        CREATE VIEW active_documents AS
          SELECT d.*,g.filename,g.last_modified,g.size_bytes,g.built_at,g.parser_version
          FROM packages p JOIN generations g ON g.id = p.active_generation
          JOIN documents d ON d.generation_id = g.id;

        CREATE TABLE aliases (doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
          key TEXT NOT NULL, alias_kind TEXT NOT NULL, PRIMARY KEY(doc_id,key,alias_kind));
        CREATE INDEX aliases_reverse ON aliases(key,doc_id);
        CREATE TABLE title_terms (doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
          term TEXT NOT NULL, PRIMARY KEY(doc_id,term));
        CREATE INDEX title_terms_reverse ON title_terms(term,doc_id);
        ${['legal_areas', 'celex_links', 'in_force_dates', 'place_terms']
          .map(
            (table) => `
          CREATE TABLE ${table} (doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
            value TEXT NOT NULL, PRIMARY KEY(doc_id,value));
          CREATE INDEX ${table}_reverse ON ${table}(value,doc_id);
        `,
          )
          .join('')}

        CREATE TABLE parts (
          id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
          parent_id INTEGER REFERENCES parts(id) ON DELETE CASCADE, position INTEGER NOT NULL,
          source_path TEXT NOT NULL, label TEXT, label_key TEXT, element_id TEXT, typed_path TEXT,
          heading TEXT, size_bytes INTEGER NOT NULL, status TEXT NOT NULL, repeal_date TEXT, language TEXT,
          markdown TEXT NOT NULL, plain_text TEXT NOT NULL, searchable INTEGER NOT NULL, data TEXT NOT NULL,
          UNIQUE(doc_id,source_path)
        );
        CREATE INDEX part_position ON parts(doc_id,position);
        CREATE INDEX part_label ON parts(doc_id,label_key);
        CREATE INDEX part_element ON parts(doc_id,element_id);
        CREATE INDEX part_parent ON parts(parent_id,position);
        CREATE TABLE basis_edges (
          doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE, position INTEGER NOT NULL,
          target_ref_id TEXT NOT NULL, target_section TEXT, target_path TEXT, url TEXT, raw TEXT,
          PRIMARY KEY(doc_id,position)
        );
        CREATE INDEX basis_target ON basis_edges(target_ref_id,target_section,doc_id);
        CREATE TABLE amendment_evidence (
          id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
          part_id INTEGER REFERENCES parts(id) ON DELETE CASCADE, affected_ref_id TEXT NOT NULL,
          amending_ref_id TEXT NOT NULL, section_key TEXT, part_path TEXT, action TEXT,
          evidence_type TEXT NOT NULL, position INTEGER NOT NULL, raw TEXT, effect_dates TEXT NOT NULL, data TEXT NOT NULL
        );
        CREATE INDEX evidence_affected ON amendment_evidence(affected_ref_id,section_key,amending_ref_id);
        CREATE INDEX evidence_amending ON amendment_evidence(amending_ref_id,affected_ref_id);
        CREATE INDEX evidence_document ON amendment_evidence(doc_id);
        CREATE INDEX evidence_part ON amendment_evidence(part_id);
        CREATE TABLE gazette_notes (
          doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE, position INTEGER NOT NULL,
          subtype TEXT NOT NULL, markdown TEXT NOT NULL, PRIMARY KEY(doc_id,position)
        );
        CREATE TABLE search_units (
          id INTEGER PRIMARY KEY REFERENCES parts(id) ON DELETE CASCADE,
          doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
          title TEXT NOT NULL, heading TEXT NOT NULL, body TEXT NOT NULL
        );
        CREATE INDEX search_units_document ON search_units(doc_id);
        CREATE VIRTUAL TABLE search_fts USING fts5(title,heading,body,content='search_units',content_rowid='id',
          tokenize='unicode61 remove_diacritics 0');
        CREATE TRIGGER search_units_insert AFTER INSERT ON search_units BEGIN
          INSERT INTO search_fts(rowid,title,heading,body) VALUES (new.id,new.title,new.heading,new.body);
        END;
        CREATE TRIGGER search_units_delete AFTER DELETE ON search_units BEGIN
          INSERT INTO search_fts(search_fts,rowid,title,heading,body)
            VALUES ('delete',old.id,old.title,old.heading,old.body);
        END;
      `);
      },
    },
    {
      version: 2,
      up(db) {
        db.exec(`
          CREATE TABLE document_ministries (
            doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
            key TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY(doc_id,key)
          );
          CREATE INDEX document_ministries_reverse ON document_ministries(key,doc_id);
        `);
      },
    },
    {
      version: 3,
      up(db) {
        db.exec(`
          CREATE TABLE part_links (
            part_id INTEGER NOT NULL REFERENCES parts(id) ON DELETE CASCADE,
            target_ref_id TEXT NOT NULL, section_key TEXT NOT NULL,
            PRIMARY KEY(part_id,target_ref_id,section_key)
          ) WITHOUT ROWID;
          INSERT OR IGNORE INTO part_links(part_id,target_ref_id,section_key)
          SELECT p.id, link.value ->> '$.refId', COALESCE(link.value ->> '$.section','')
          FROM parts p CROSS JOIN json_each(p.data,'$.links') link
          WHERE p.searchable=1 AND p.plain_text<>'' AND link.value ->> '$.refId' IS NOT NULL;
          CREATE INDEX part_links_target ON part_links(target_ref_id,section_key,part_id);
        `);
      },
    },
  ],
});
