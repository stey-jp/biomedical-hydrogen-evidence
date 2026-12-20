-- Staging pilot. No backfill and no writes to the study corpus or approval history.
CREATE TABLE navi_art_references (
  name TEXT NOT NULL CHECK(name IN ('guide','style','example')),
  offset INTEGER NOT NULL, chunk BLOB NOT NULL, PRIMARY KEY(name,offset)
) WITHOUT ROWID;

CREATE TABLE navi_explanations (
  public_id TEXT PRIMARY KEY REFERENCES navi_publications(public_id) ON DELETE CASCADE,
  event_id INTEGER NOT NULL UNIQUE REFERENCES navi_events(id),
  attempt INTEGER NOT NULL DEFAULT 1,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','failed','blocked','review','approved')),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  body TEXT CHECK (body IS NULL OR json_valid(body)), illustration BLOB, report TEXT CHECK (report IS NULL OR json_valid(report)),
  revision TEXT UNIQUE, reviewer TEXT, approved_at TEXT,
  CHECK(state NOT IN ('review','approved') OR (body IS NOT NULL AND illustration IS NOT NULL AND revision IS NOT NULL)),
  CHECK(state!='approved' OR (reviewer IS NOT NULL AND approved_at IS NOT NULL))
);
CREATE INDEX navi_work ON navi_explanations(state,updated_at);
CREATE TRIGGER navi_pilot_after_approval AFTER INSERT ON navi_publications
WHEN json_extract(NEW.card,'$.source')='https://pubmed.ncbi.nlm.nih.gov/22520831/'
BEGIN
  INSERT INTO navi_explanations(public_id,event_id) VALUES (NEW.public_id, NEW.event_id);
END;
