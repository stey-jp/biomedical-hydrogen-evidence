-- SYNTHETIC TEST ONLY. Isolated local database. Simulates publication states.
INSERT INTO studies (id,public_id,title,publication_year,record_kind) VALUES
 (901,'test-right','Synthetic test only: right',2026,'published'),
 (902,'test-unknown','Synthetic test only: unspecified',2025,'published'),
 (903,'test-cross','Synthetic test only: different targets',2024,'published'),
 (904,'test-negative','Synthetic test only: no hand numbness',2023,'published'),
 (905,'test-background','Synthetic test only: background Parkinson disease',2022,'published'),
 (906,'test-both','Synthetic test only: both sites',2021,'published'),
 (907,'test-left','Synthetic test only: left',2020,'published'),
 (908,'test-water','Synthetic test only: water',2019,'published'),
 (909,'test-hidden','Synthetic test only: no grant',2026,'published'),
 (910,'test-fixture','Synthetic test only: fixture',2026,'fixture');
INSERT INTO classifications(study_id,species_type,study_design)
 SELECT id,'human','randomized_controlled_trial' FROM studies WHERE id BETWEEN 901 AND 910;
INSERT INTO publication_grants SELECT id,updated_at,'synthetic test only' FROM studies WHERE id BETWEEN 901 AND 910 AND id<>909;
INSERT INTO interventions(study_id,administration_route)
 SELECT id,CASE WHEN id=908 THEN 'hydrogen_rich_water' ELSE 'inhalation' END FROM studies WHERE id BETWEEN 901 AND 910;
INSERT INTO populations(study_id,condition_canonical) VALUES
 (901,'dementia'),(902,'dementia'),(906,'alzheimer disease'),(907,'parkinson_disease'),(908,'parkinson_disease');
INSERT INTO outcomes(study_id,name) VALUES
 (901,'right hand numbness'),(902,'hand numbness'),(903,'hand pain'),(903,'foot numbness'),
 (904,'no hand numbness'),(905,'left hand numbness'),(906,'hand numbness'),(906,'foot numbness'),
 (907,'numbness in the left hand'),(907,'headache'),(908,'left hand numbness'),
 (909,'left hand numbness'),(910,'left hand numbness');
INSERT INTO study_search(rowid,title,condition_terms,outcome_terms,intervention_terms)
 SELECT id,title,'','', 'inhalation' FROM studies WHERE id BETWEEN 901 AND 910;
INSERT INTO authors(id,public_id,display_name) VALUES(900,'test-author','Test only'),(901,'hidden-author','Hidden');
INSERT INTO study_authors VALUES (907,900,1),(909,900,1),(910,901,1);
