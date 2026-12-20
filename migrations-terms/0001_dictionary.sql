CREATE TABLE dictionary_versions (
  version TEXT PRIMARY KEY, sources TEXT NOT NULL, rules TEXT NOT NULL,
  validated INTEGER NOT NULL DEFAULT 0 CHECK(validated IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE dictionary_active (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  version TEXT NOT NULL REFERENCES dictionary_versions(version)
);
CREATE TRIGGER dictionary_guard_insert BEFORE INSERT ON dictionary_active
WHEN NOT EXISTS (SELECT 1 FROM dictionary_versions WHERE version=NEW.version AND validated=1)
BEGIN SELECT RAISE(ABORT,'unvalidated dictionary'); END;
CREATE TRIGGER dictionary_guard_update BEFORE UPDATE ON dictionary_active
WHEN NOT EXISTS (SELECT 1 FROM dictionary_versions WHERE version=NEW.version AND validated=1)
BEGIN SELECT RAISE(ABORT,'unvalidated dictionary'); END;

-- Immutable records retain original names, locale, provenance, crosswalk and hierarchy.
CREATE TABLE concepts (
  version TEXT NOT NULL REFERENCES dictionary_versions(version),
  id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('disease','symptom','bodyPart')),
  detail TEXT NOT NULL CHECK(json_valid(detail)),
  PRIMARY KEY(version,id)
) WITHOUT ROWID;
-- Page the three listing orders without duplicating 36k individual index entries.
CREATE TABLE concept_lists (
  version TEXT NOT NULL REFERENCES dictionary_versions(version),
  kind TEXT NOT NULL, first_id TEXT NOT NULL,
  ids TEXT NOT NULL CHECK(json_valid(ids)),
  PRIMARY KEY(version,kind,first_id)
) WITHOUT ROWID;
-- Each key belongs to one page. Binary first_key order matches SQLite's B-tree.
CREATE TABLE term_pages (
  version TEXT NOT NULL REFERENCES dictionary_versions(version),
  first_key TEXT NOT NULL, hits INTEGER NOT NULL CHECK(hits>0),
  entries TEXT NOT NULL CHECK(json_valid(entries)),
  PRIMARY KEY(version,first_key)
) WITHOUT ROWID;
CREATE TABLE designations (
  version TEXT NOT NULL, number INTEGER NOT NULL, official_name TEXT NOT NULL,
  valid_from TEXT NOT NULL, valid_until TEXT, source TEXT NOT NULL,
  PRIMARY KEY(version,number,valid_from),
  CHECK(valid_until IS NULL OR valid_until>valid_from)
) WITHOUT ROWID;
CREATE TABLE designation_links (
  version TEXT NOT NULL, number INTEGER NOT NULL, valid_from TEXT NOT NULL,
  disease_id TEXT NOT NULL,
  PRIMARY KEY(version,disease_id,number,valid_from),
  FOREIGN KEY(version,number,valid_from) REFERENCES designations(version,number,valid_from),
  FOREIGN KEY(version,disease_id) REFERENCES concepts(version,id)
) WITHOUT ROWID;
CREATE INDEX designation_number ON designation_links(version,number,valid_from);
CREATE VIEW active_designations AS
  SELECT l.version,l.disease_id,d.number,d.official_name,d.valid_from,d.valid_until,d.source
  FROM designation_links l JOIN designations d USING(version,number,valid_from)
  WHERE d.valid_from<=date('now','+9 hours') AND (d.valid_until IS NULL OR d.valid_until>date('now','+9 hours'));
