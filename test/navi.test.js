import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { handleRequest } from "../src/index.js";
import { createReviewSession } from "../src/review/auth.js";

// Synthetic, test only. Exercise the real migrations and triggers in memory on CI (Node 22).
const sqlite = await import("node:sqlite").catch(() => null);
const origin = "https://example.test";
const admin = "/api/review/v1/navi/";
const navi = "/api/v1/navi/";
const input = {
  reviewer: "private reviewer", candidateKey: "private-key", action: "approve", license: "cc_by_4.0",
  freeFullText: true, hasAbstract: true, speciesType: "human", administrationRoute: "bath", condition: "認知症", studyDesign: "case_report",
};

async function setup(t) {
  const db = new sqlite.DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const file of readdirSync("migrations").filter(f => f.endsWith(".sql")).sort()) {
    db.exec(readFileSync("migrations/" + file, "utf8"));
  }
  db.exec(`INSERT INTO discovery_runs (id,public_id,protocol_version,status,sources_json,max_results_per_query,started_at)
      VALUES(1,'synthetic','test only','imported','[]',1,'2026');
    INSERT INTO study_candidates
      (candidate_key,title,title_normalized,publication_year,doi,authors_json,review_status,first_seen_run_id,last_seen_run_id,first_seen_at,last_seen_at)
    VALUES ('private-key','Title','title',2026,'10.1000/example','["Author"]','include',1,1,'',''),
           ('other-key','Example','example',2026,'10.1000/test','[]','include',1,1,'',''),
           ('private-fixture','Synthetic fixture','fixture',2026,NULL,'[]','include',1,1,'',''),
           ('pending','Pending','pending',2026,NULL,'[]','pending',1,1,'','')`);
  const env = {
    NAVI_ENABLED: "true", REVIEW_ADMIN_TOKEN: crypto.randomUUID() + crypto.randomUUID(),
    DB: {
      prepare(sql) {
        const statement = db.prepare(sql);
        let args = [];
        return {
          bind(...values) { args = values; return this; },
          first() { return statement.get(...args); },
          all() { return { results: statement.all(...args) }; },
        };
      },
      batch(statements) { return statements.map(s => s.all()); },
    },
  };
  const cookie = "bhe_review_session=" + await createReviewSession(env.REVIEW_ADMIN_TOKEN);
  const request = (path, body, headers = {}) => handleRequest(new Request(origin + path, {
    method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined,
    headers: { "content-type": "application/json", ...(path.startsWith(admin) && { cookie, origin }), ...headers },
  }), env);
  async function json(path, body) {
    const response = await request(path, body);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /no-store/u);
    return response.json();
  }
  async function preview(values = input) {
    const result = await json(admin + "preview", values);
    return { ...values, confirmHash: result.hash, confirm: true };
  }
  return { db, request, json, preview };
}

test("private queue requires auth, same-origin, include, redistribution and exact confirmation", { skip: !sqlite }, async t => {
  const { request, json, preview } = await setup(t);
  assert.equal((await request(admin + "candidates", null, { cookie: "" })).status, 401);
  assert.equal((await request(admin + "decision", input, { origin: "https://other.test" })).status, 403);
  assert.equal((await request(navi + "search", input)).status, 405);
  assert.equal((await json(admin + "candidates?status=pending")).data.length, 3);
  assert.equal((await request(admin + "preview", { ...input, candidateKey: "pending" })).status, 409);
  for (const change of [{ license: "unknown" }, { license: "cc_by_nc" }, { candidateKey: "private-fixture" }]) {
    assert.equal((await request(admin + "preview", { ...input, ...change })).status, 400);
  }
  const proof = await preview();
  for (const change of [{ reviewer: "other" }, { condition: "高血圧" }, { freeFullText: false }, { hasAbstract: false }, { confirm: false }, { confirmHash: "" }]) {
    assert.equal((await request(admin + "decision", { ...proof, ...change })).status, 409);
  }
  assert.deepEqual(await json(navi + "search"), { data: [], preparing: true, nextCursor: null });
  assert.equal((await json(navi + "meta/filters")).authors.length, 0);
});

test("one approval gates search, direct access, facets and stable pagination until withdrawn", { skip: !sqlite }, async t => {
  const { request, json, preview, db } = await setup(t);
  const proof = await preview();
  const { publicId } = await json(admin + "decision", proof);
  assert.equal((await request(admin + "decision", proof)).status, 409);
  const queue = await json(admin + "candidates?status=active");
  assert.deepEqual(queue.counts, { active: 1, pending: 2 });
  assert.equal(queue.data[0].publicId, publicId);
  const path = navi + "studies/" + publicId;
  const { data } = await json(path);
  assert.equal(data.naviApproved, true);
  assert.equal(data.verificationStatus, "unverified");
  assert.doesNotMatch(JSON.stringify(data), /private|candidate|reviewer|revision/iu);
  const meta = await json(navi + "meta/filters");
  assert.equal(meta.conditions[0].value, "dementia");
  const query = "?query=認知症&speciesType=human&administrationRoute=bath&studyDesign=case_report&yearFrom=2025&authorId=" + meta.authors[0].value;
  assert.deepEqual((await json(navi + "search" + query)).data, [data]);
  for (const filter of ["query=diabetes", "humanVerifiedOnly=true", "administrationRoute=other", "speciesType=animal", "yearTo=2020"]) {
    assert.deepEqual(await json(navi + "search?" + filter), { data: [], preparing: false, nextCursor: null });
  }
  await json(admin + "decision", await preview({ ...input, license: "cc0", freeFullText: false, hasAbstract: false, candidateKey: "other-key", condition: "糖尿病" }));
  for (const filter of ["freeFullText=true", "hasAbstract=true", "freeFullText=true&hasAbstract=true"]) {
    const filtered = await json(navi + "search?limit=1&" + filter);
    assert.deepEqual(filtered.data, [data]);
    assert.equal(filtered.nextCursor, null);
  }
  const page = await json(navi + "search?limit=1");
  const next = await json(navi + "search?limit=1&cursor=" + page.nextCursor);
  assert.notEqual(page.data[0].publicId, next.data[0].publicId);
  assert.equal(next.nextCursor, null);
  await json(admin + "decision", await preview({ ...input, action: "revoke" }));
  assert.equal((await request(path)).status, 404);
  assert.equal((await json(navi + "meta/filters")).authors.length, 0);
  assert.equal((await json(navi + "search" + query)).data.length, 0);
  assert.equal((await request(admin + "decision", proof)).status, 409);
  assert.equal(db.prepare("SELECT count(*) n FROM navi_events").get().n, 3);
  assert.equal(db.prepare("SELECT count(*) n FROM studies").get().n, 0);
});

test("edits invalidate previews, active cards, and search terms even after re-inclusion", { skip: !sqlite }, async t => {
  const { request, json, preview, db } = await setup(t);
  const proof = await preview();
  db.exec("UPDATE study_candidates SET title='Updated' WHERE candidate_key='private-key'");
  assert.equal((await request(admin + "decision", proof)).status, 409);
  for (const change of ["journal='Journal'", "review_status='exclude'"]) {
    const { publicId } = await json(admin + "decision", await preview());
    db.exec("UPDATE study_candidates SET " + change + " WHERE candidate_key='private-key'");
    db.exec("UPDATE study_candidates SET review_status='include' WHERE candidate_key='private-key'");
    assert.equal((await request(navi + "studies/" + publicId)).status, 404);
    assert.equal(db.prepare("SELECT count(*) n FROM navi_search").get().n, 0);
    assert.equal((await json(navi + "search")).preparing, true);
  }
});
