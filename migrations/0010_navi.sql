-- A screening decision alone never creates a public card. The revision guards
-- against concurrent edits, duplicate confirmations and stale re-approvals.
ALTER TABLE study_candidates ADD COLUMN navi_revision INTEGER NOT NULL DEFAULT 0;

CREATE TABLE navi_events (
  id INTEGER PRIMARY KEY,
  candidate_id INTEGER NOT NULL REFERENCES study_candidates(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK(action IN ('approve','revoke','invalidate')),
  reviewer TEXT NOT NULL,
  confirmed_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  card TEXT NOT NULL CHECK(json_valid(card)),
  terms TEXT NOT NULL
);
CREATE INDEX idx_navi_history ON navi_events(candidate_id,id DESC);

CREATE TABLE navi_publications (
  candidate_id INTEGER PRIMARY KEY REFERENCES study_candidates(id),
  public_id TEXT NOT NULL UNIQUE,
  publication_year INTEGER NOT NULL,
  card TEXT NOT NULL CHECK(json_valid(card)),
  event_id INTEGER NOT NULL REFERENCES navi_events(id)
);
CREATE INDEX idx_navi_year ON navi_publications(publication_year DESC,public_id DESC);
CREATE VIRTUAL TABLE navi_search USING fts5(terms);

CREATE TRIGGER navi_approved AFTER INSERT ON navi_events WHEN NEW.action = 'approve'
BEGIN
  INSERT INTO navi_publications(candidate_id,public_id,publication_year,card,event_id)
    VALUES(NEW.candidate_id,json_extract(NEW.card,'$.publicId'),json_extract(NEW.card,'$.publicationYear'),NEW.card,NEW.id);
  INSERT INTO navi_search(rowid,terms) VALUES(NEW.candidate_id,NEW.terms);
  UPDATE study_candidates SET navi_revision=navi_revision+1 WHERE id=NEW.candidate_id;
END;

CREATE TRIGGER navi_removed AFTER INSERT ON navi_events WHEN NEW.action <> 'approve'
BEGIN
  DELETE FROM navi_search WHERE rowid=NEW.candidate_id;
  DELETE FROM navi_publications WHERE candidate_id=NEW.candidate_id;
  UPDATE study_candidates SET navi_revision=navi_revision+1 WHERE id=NEW.candidate_id;
END;

CREATE TRIGGER navi_changed AFTER UPDATE OF review_status,title,publication_year,doi,pmid,journal,authors_json,source_url,candidate_key
ON study_candidates
WHEN NEW.review_status IS NOT OLD.review_status OR NEW.title IS NOT OLD.title
  OR NEW.publication_year IS NOT OLD.publication_year OR NEW.doi IS NOT OLD.doi
  OR NEW.pmid IS NOT OLD.pmid OR NEW.journal IS NOT OLD.journal
  OR NEW.authors_json IS NOT OLD.authors_json OR NEW.source_url IS NOT OLD.source_url
  OR NEW.candidate_key IS NOT OLD.candidate_key
BEGIN
  UPDATE study_candidates SET navi_revision=navi_revision+1 WHERE id=NEW.id;
  INSERT INTO navi_events(candidate_id,action,reviewer,confirmed_hash,card,terms)
    SELECT NEW.id,'invalidate','system',e.confirmed_hash,p.card,''
    FROM navi_publications p JOIN navi_events e ON p.event_id=e.id WHERE p.candidate_id=NEW.id;
END;
