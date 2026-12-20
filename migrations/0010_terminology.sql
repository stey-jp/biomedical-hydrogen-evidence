-- A permission is specific to the reviewed study revision. No implicit grants.
CREATE TABLE publication_grants (
  study_id INTEGER PRIMARY KEY REFERENCES studies(id) ON DELETE CASCADE,
  revision TEXT NOT NULL,
  rights_reference TEXT NOT NULL CHECK(length(trim(rights_reference)) > 0)
);
CREATE VIEW public_studies AS
  SELECT s.id, s.public_id, s.title, s.doi, s.pmid, s.pmcid, s.journal,
    s.publication_year, s.publication_date, s.language, s.publisher, s.source_url,
    s.doi_url, s.pubmed_url, s.pmc_url, s.record_kind, s.fixture_notice,
    s.verification_status, s.created_at, s.updated_at
  FROM studies s JOIN publication_grants g ON g.study_id=s.id AND g.revision=s.updated_at
  JOIN classifications c ON c.study_id=s.id AND c.biomedical_relevance=1
  WHERE s.record_kind='published' AND s.fixture_notice IS NULL;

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

CREATE TABLE study_terms (
  version TEXT NOT NULL, study_id INTEGER NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
  revision TEXT NOT NULL, disease_id TEXT, symptom_id TEXT, body_part_id TEXT,
  side TEXT CHECK(side IN ('left','right','bilateral')),
  basis TEXT NOT NULL CHECK(basis IN ('population','outcome','review','index')),
  locator TEXT NOT NULL CHECK(length(locator)>0),
  status TEXT NOT NULL CHECK(status IN ('confirmed','pending','rejected')),
  FOREIGN KEY(version,disease_id) REFERENCES concepts(version,id),
  FOREIGN KEY(version,symptom_id) REFERENCES concepts(version,id),
  FOREIGN KEY(version,body_part_id) REFERENCES concepts(version,id),
  CHECK((disease_id IS NOT NULL AND symptom_id IS NULL AND body_part_id IS NULL AND side IS NULL)
     OR (disease_id IS NULL AND (symptom_id IS NOT NULL OR body_part_id IS NOT NULL))),
  CHECK(basis!='index' OR (disease_id IS NULL AND (symptom_id IS NULL OR body_part_id IS NULL) AND side IS NULL))
);
CREATE UNIQUE INDEX study_terms_identity ON study_terms(version,study_id,revision,coalesce(disease_id,''),coalesce(symptom_id,''),coalesce(body_part_id,''),coalesce(side,''),basis,locator);
CREATE INDEX terms_study ON study_terms(version,study_id,status,disease_id,symptom_id,body_part_id,side);
CREATE INDEX terms_disease ON study_terms(version,disease_id,status,study_id);
CREATE INDEX terms_symptom ON study_terms(version,symptom_id,body_part_id,side,status,study_id);
CREATE INDEX terms_part ON study_terms(version,body_part_id,status,study_id);
-- Explicit review of both positive and negative cases, independent of finding a hit.
CREATE TABLE terminology_assessments (
  version TEXT NOT NULL REFERENCES dictionary_versions(version),
  study_id INTEGER NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
  revision TEXT NOT NULL, scope TEXT NOT NULL CHECK(scope IN ('disease','symptom','bodyPart','pair','side','rare')),
  PRIMARY KEY(version,study_id,scope)
) WITHOUT ROWID;
