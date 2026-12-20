-- A second, independently revocable permission for the approved bibliography.
CREATE TABLE navi_grants (
  study_id INTEGER PRIMARY KEY REFERENCES publication_grants(study_id) ON DELETE CASCADE,
  revision TEXT NOT NULL,
  public_id TEXT NOT NULL UNIQUE CHECK(length(public_id)=28 AND substr(public_id,1,4)='NAV-'
    AND substr(public_id,5) NOT GLOB '*[^0-9a-f]*'),
  rights TEXT NOT NULL CHECK(rights IN ('cc0','cc_by','public_domain')),
  credit TEXT NOT NULL CHECK(length(trim(credit)) BETWEEN 1 AND 1000),
  free_full_text INTEGER NOT NULL CHECK(free_full_text IN (0,1)),
  has_abstract INTEGER NOT NULL CHECK(has_abstract IN (0,1))
);
CREATE VIEW navi_studies AS
  SELECT s.id,n.public_id,s.title,s.publication_year,s.updated_at,s.verification_status,
    s.journal,s.doi,s.pmid,n.rights,n.credit,n.free_full_text,n.has_abstract
  FROM navi_grants n JOIN public_studies s ON s.id=n.study_id AND n.revision=s.updated_at
  WHERE s.verification_status='unverified' AND (s.pmid IS NOT NULL OR s.doi IS NOT NULL);
