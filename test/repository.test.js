import { readFileSync } from "node:fs";
import { testDatabase } from "../fixtures/database.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSearchStatement,
  createStudiesRepository,
  decodeCursor,
} from "../src/repositories/studies.js";

test("search SQL uses bound parameters, FTS, filters, and a bounded limit", () => {
  const statement = buildSearchStatement({
    ftsQuery: '"inhalation"',
    speciesType: "human",
    administrationRoute: "inhalation",
    authorId: "BHE-AUTHOR-000001",
    yearFrom: 2020,
    yearTo: 2026,
    humanVerifiedOnly: true,
    limit: 10,
  });
  assert.match(statement.sql, /study_search MATCH \?/u);
  assert.match(statement.sql, /route_filter\.administration_route = \?/u);
  assert.match(statement.sql, /filter_author\.public_id = \?/u);
  assert.ok(!statement.sql.includes("inhalation"));
  assert.deepEqual(statement.bindings, ['"inhalation"', "human", "inhalation", "BHE-AUTHOR-000001", 2020, 2026, 11]);
});

test("real search preserves all routes and pages tied years once per study", async t => {
  const { db, binding } = testDatabase(t);
  db.exec(readFileSync("fixtures/synthetic.sql", "utf8"));
  db.exec(`INSERT INTO interventions (study_id, administration_route)
    VALUES (1,'bath'), (1,'inhalation');
    UPDATE studies SET publication_year=2024 WHERE id=2;`);
  const repository = createStudiesRepository(binding);
  const first = await repository.search({ limit: 1 });
  assert.deepEqual(decodeCursor(first.nextCursor), { publicationYear: 2024, internalId: 2 });
  const next = await repository.search({ cursor: decodeCursor(first.nextCursor), limit: 2 });
  assert.deepEqual(next.rows.map(row => row.internal_id), [1, 3]);
  assert.equal(next.nextCursor, null);
  const filtered = await repository.search({ ftsQuery: '"dementia"', administrationRoute: "bath", limit: 10 });
  assert.equal(filtered.rows.length, 1);
  assert.equal(filtered.rows[0].administration_routes, "inhalation,bath");
});

test("author counts preserve ties, literal wildcards, limits and authors with no studies", async t => {
  const { db, binding } = testDatabase(t);
  db.exec(readFileSync("fixtures/synthetic.sql", "utf8"));
  db.exec("INSERT INTO authors(public_id, display_name) VALUES ('BHE-AUTHOR-FIXTURE-0003','Synthetic %')");
  const repository = createStudiesRepository(binding);
  const list = await repository.listAuthors({ limit: 2 });
  assert.deepEqual(list.map(a => a.study_count), [0, 2]);
  assert.deepEqual(await repository.listAuthors({ query: "%", limit: 2 }), list.slice(0, 1));
});
