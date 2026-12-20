-- Run after migrations and fixtures. Review for SEARCH/SCAN using the named indexes.
EXPLAIN QUERY PLAN SELECT a.public_id, a.display_name,
    (SELECT COUNT(*) FROM study_authors sa WHERE sa.author_id = a.id) AS study_count
  FROM authors a WHERE a.public_id IS NOT NULL
  ORDER BY a.display_name COLLATE NOCASE, a.id LIMIT 100;
EXPLAIN QUERY PLAN SELECT id FROM studies WHERE public_id = 'BHE-FIXTURE-0001';
EXPLAIN QUERY PLAN SELECT id FROM studies WHERE pmid = 'example';
EXPLAIN QUERY PLAN SELECT id FROM studies WHERE doi = 'example';
EXPLAIN QUERY PLAN SELECT study_id FROM classifications WHERE species_type = 'human' AND study_design = 'randomized_controlled_trial';
EXPLAIN QUERY PLAN SELECT study_id FROM interventions WHERE administration_route = 'inhalation';
EXPLAIN QUERY PLAN SELECT id FROM studies WHERE publication_year BETWEEN 2020 AND 2026 ORDER BY publication_year DESC, id DESC LIMIT 11;
EXPLAIN QUERY PLAN SELECT id FROM studies WHERE verification_status = 'human_verified' ORDER BY publication_year DESC, id DESC LIMIT 11;
EXPLAIN QUERY PLAN SELECT study_id FROM populations WHERE condition_canonical = 'dementia';
EXPLAIN QUERY PLAN SELECT s.id
  FROM study_search
  JOIN studies s ON s.id = study_search.rowid
  WHERE study_search MATCH '"molecular_hydrogen"'
  ORDER BY s.publication_year DESC, s.id DESC
  LIMIT 11;
EXPLAIN QUERY PLAN SELECT id FROM study_candidates WHERE candidate_key = 'doi:10.1000/example';
EXPLAIN QUERY PLAN SELECT id FROM study_candidates WHERE doi = '10.1000/example';
EXPLAIN QUERY PLAN SELECT id FROM study_candidates WHERE review_status = 'pending' ORDER BY publication_year DESC, id DESC LIMIT 50;
EXPLAIN QUERY PLAN SELECT id FROM study_candidates WHERE screening_hint = 'likely_biomedical' AND review_status = 'pending' ORDER BY id LIMIT 20;
EXPLAIN QUERY PLAN SELECT review_status, COUNT(*) FROM study_candidates WHERE screening_hint = 'likely_biomedical' GROUP BY review_status;
EXPLAIN QUERY PLAN SELECT id FROM study_candidates WHERE title_normalized = 'molecular hydrogen candidate' AND candidate_key <> 'doi:10.1000/example' ORDER BY id LIMIT 10;
EXPLAIN QUERY PLAN SELECT candidate_id FROM discovery_run_candidates WHERE run_id = 1;
EXPLAIN QUERY PLAN SELECT id FROM extraction_runs WHERE public_id = 'EXT-FIXTURE-0001';
EXPLAIN QUERY PLAN SELECT id FROM extraction_provider_calls WHERE extraction_run_id = 1 AND status = 'completed';
EXPLAIN QUERY PLAN SELECT id FROM evidence_checks WHERE study_id = 1 AND status = 'needs_human_review';
EXPLAIN QUERY PLAN SELECT id FROM human_review_batches WHERE public_id = 'REV-FIXTURE-0001';
EXPLAIN QUERY PLAN SELECT id FROM candidate_review_events WHERE candidate_id = 1 ORDER BY reviewed_at DESC, id DESC;
EXPLAIN QUERY PLAN SELECT id FROM field_verification_events WHERE study_id = 1 ORDER BY reviewed_at DESC, id DESC;
EXPLAIN QUERY PLAN SELECT translated_text FROM candidate_translations WHERE candidate_id = 1 AND field_name = 'title' AND target_language = 'ja';
EXPLAIN QUERY PLAN SELECT setting_value FROM translation_settings WHERE setting_key = 'deepl-glossary:biomedical-hydrogen-en-ja-v1';
EXPLAIN QUERY PLAN SELECT candidate_id FROM candidate_review_bookmarks WHERE reviewer = 'reviewer-1' ORDER BY created_at DESC, candidate_id DESC LIMIT 500;

EXPLAIN QUERY PLAN SELECT card FROM navi_publications
 WHERE (publication_year,public_id) < (2026,'NAV-example')
 ORDER BY publication_year DESC,public_id DESC LIMIT 11;
EXPLAIN QUERY PLAN SELECT p.card FROM navi_search
 JOIN navi_publications p ON p.candidate_id=navi_search.rowid
 WHERE navi_search MATCH '"dementia"' ORDER BY p.publication_year DESC,p.public_id DESC LIMIT 11;
EXPLAIN QUERY PLAN SELECT c.candidate_key,p.public_id FROM study_candidates c
 LEFT JOIN navi_publications p ON p.candidate_id=c.id
 WHERE c.review_status='include' ORDER BY c.publication_year DESC,c.id DESC LIMIT 21;
EXPLAIN QUERY PLAN SELECT
  (SELECT count(*) FROM study_candidates WHERE review_status='include') AS included,
  (SELECT count(*) FROM navi_publications) AS active;
