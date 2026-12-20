CREATE INDEX studies_public_page ON studies(publication_year DESC,public_id DESC)
  WHERE record_kind='published' AND fixture_notice IS NULL;
