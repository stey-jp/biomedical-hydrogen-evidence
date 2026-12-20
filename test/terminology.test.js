import test from "node:test";
import assert from "node:assert/strict";
import { harness, requests, testRelease } from "../fixtures/navi/harness.mjs";
import { rpc } from "../fixtures/navi/mcp.mjs";
import { build, read } from "../scripts/terminology/build.mjs";
import { activate, reindex, stage, validate } from "../scripts/terminology/sql.mjs";
import { handleRequest } from "../src/index.js";

const ids = (data) => data.map((s) => s.publicId);
function setup(options) {
  const h = harness(options);
  async function call(action, body) {
    const response = await h.request("/api/v1/" + action, typeof body === "string" ? { query: body } : body);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  }
  return { ...h, call, find: async (body) => ids((await call("search", body)).data) };
}

test("everyday language, anatomy, multilingual word order and ambiguous sensations", async () => {
  const { call } = setup();
  for (const [meaning, examples] of [
    ["s-headache", "頭痛|頭が痛い|あたまがいたい|ずつう|headache"],
    ["s-dizziness", "めまい"],
    ["s-vertigo", "目が回る"],
    ["s-unsteady", "ふらふらする"],
    ["s-numbness", "しびれ|痺れ|しびれる|しびれている"],
    ["s-tingling", "paresthesia"],
    ["s-reduced", "hypoesthesia"],
    ["b-knee s-pain", "膝が痛い|ひざの痛み|膝痛|knee pain|膝关节疼痛|膝關節疼痛"],
    ["b-lowback s-pain", "腰が痛い|腰痛|こしがいたい|low back pain"],
    ["b-foot s-edema", "足がむくむ|むくみ 足"],
    [
      "b-hand s-numbness",
      "手がしびれる|手の痺れ|しびれ 手|手のしびれ|hand numbness|numbness in the hand|手麻",
    ],
    ["b-hand left s-numbness", "左手のしびれ|しびれ 左手|left hand numbness|左手麻"],
    ["b-hand bilateral s-numbness", "両手の痺れ"],
    ["b-hand", "手"],
    ["b-arm", "腕"],
    ["b-limb", "下肢"],
    ["b-finger", "指"],
    ["b-toe", "足指"],
    ["d-parkinsonism", "パーキンソン症候群"],
    ["d-parkinson", "ぱーきんそんびょう|パーキンソン病|Parkinson’s disease|帕金森病"],
    ["d-alzheimer", "阿尔茨海默病|阿爾茨海默病"],
  ])
    for (const query of examples.split("|")) {
      const norm = await call("normalize", query);
      assert.equal(norm.remainingQuery, "", query);
      assert.equal(norm.groups.length, 1, query);
      assert.equal(Object.values(norm.groups[0].terms[0]).sort().join(" "), meaning, query);
    }
  for (const [query, part] of [
    ["指先がジンジンする", "b-fingertip"],
    ["手がピリピリする", "b-hand"],
  ]) {
    const result = await call("normalize", query);
    assert.equal(result.groups.length, 0);
    assert.equal(result.remainingQuery, query);
    const options = result.ambiguities[0].options.map((o) => o.terms[0]);
    assert.ok(options.every((t) => t.bodyPartId === part));
    assert.ok(options.some((t) => t.symptomId === "s-pain"));
    assert.ok(options.some((t) => t.symptomId === "s-numbness"));
  }
  assert.equal((await call("normalize", "PD")).groups.length, 0);
  assert.equal((await call("normalize", "強い 左手のしびれ 酸化水素")).remainingQuery, "強い 酸化水素");
  assert.equal((await call("normalize", "水素風呂")).administrationRoute, "bath");
});

test("completion order, replacing selected groups, UTF-16 ranges, alternative scopes", async () => {
  const { call } = setup();
  for (const [query, wanted] of [
    ["手のし", "手のしびれ"],
    ["しび", "しびれ"],
    ["手", "手"],
    ["しびれ 左手", "左手のしびれ"],
    ...["ぱーき", "パーキ", "Parkin", "帕金森"].map((q) => [q, "パーキンソン病"]),
  ]) {
    const { data } = await call("suggest", query);
    assert.equal(data[0].label, wanted, query);
    assert.ok(data.length <= 6);
    assert.equal(new Set(data.map((x) => x.label)).size, data.length);
    if (query === "しび")
      assert.deepEqual(
        data.slice(0, 3).map((x) => x.label),
        ["しびれ", "手のしびれ", "足のしびれ"],
      );
    if (query === "手")
      for (const text of ["手のしびれ", "手の痛み"]) assert.ok(data.some((x) => x.label === text));
  }
  assert.deepEqual((await call("suggest", "🍀 水素吸入 手のし")).data[0].replaceRange, { start: 8, end: 11 });
  for (const [first, query] of [
    ["手", "しび"],
    ["しびれ", "手"],
  ]) {
    const { groups } = await call("normalize", first);
    const edit = (await call("suggest", { groups, query })).data[0];
    assert.equal(edit.replaceGroupIndex, 0);
    assert.equal(edit.label, "手のしびれ");
  }
  assert.ok((await call("suggest", "足がむくむ")).data.some((x) => x.group.terms[0].bodyPartId === "b-limb"));
});

test("one relation per tuple before pagination, route, rare scope, target vs background", async () => {
  const { call, find } = setup();
  assert.deepEqual(await find(requests.direct), ["test-background", "test-left"]);
  assert.deepEqual(await find(requests.selected), await find(requests.direct));
  assert.deepEqual(await find("右手のしびれ"), ["test-right"]);
  assert.deepEqual(await find("手の痛みと足のしびれ"), ["test-cross"]);
  assert.deepEqual(await find("手の痛み＋足のしびれ"), ["test-cross"]);
  const hand = await find("手のしびれ");
  assert.deepEqual(hand, [
    "test-right",
    "test-unknown",
    "test-background",
    "test-both",
    "test-left",
    "test-water",
  ]);
  assert.deepEqual(await find("hand numbness"), hand);
  assert.deepEqual(await find("手麻"), hand);
  assert.ok((await find("手")).includes("test-cross"));
  const { groups } = await call("normalize", "手足のしびれ");
  assert.equal(groups[0].mode, "any");
  assert.ok((await find({ groups })).includes("test-cross"));
  groups[0].mode = "all";
  assert.deepEqual(await find({ groups }), ["test-both"]);
  for (const q of ["水素 認知症", "認知症　水素", "認知症", "H₂ 認知症"])
    assert.deepEqual(await find(q), ["test-right", "test-unknown", "test-left"]);
  for (const q of ["パーキンソン病", "Parkinson’s disease", "帕金森病"])
    assert.deepEqual(await find(q), ["test-left", "test-water"]);
  for (const q of ["阿尔茨海默病", "阿爾茨海默病"]) assert.deepEqual(await find(q), ["test-both"]);
  assert.deepEqual(await find("水素吸入 パーキンソン病"), ["test-left"]);
  assert.deepEqual(await find({ rareDiseaseOnly: true }), ["test-left", "test-water"]);
  const result = await call("search", { query: "水素吸入 手のしびれ", rareDiseaseOnly: true, limit: 1 });
  assert.deepEqual(ids(result.data), ["test-left"]);
  assert.equal(result.pagination.nextCursor, null);
  assert.equal(result.data[0].matches.filter((m) => m.term.diseaseId).length, 2);
  assert.equal(result.data[0].matches.flatMap((m) => m.designations)[0].number, 6);
  assert.deepEqual(await find({ query: "手のしびれ", authorId: "test-author", yearTo: 2020 }), ["test-left"]);
  assert.deepEqual(await find("頭痛"), ["test-left"]);
  assert.deepEqual(await find("synthetic 左手のしびれ"), ["test-background", "test-left", "test-water"]);
});

test("published and granted only across detail, evidence, counts, filters, affiliations and revocation", async () => {
  const { call, request, sql } = setup();
  for (const id of ["test-hidden", "test-fixture", "BHE-FIXTURE-0001"])
    for (const suffix of ["", "/evidence"]) {
      assert.equal((await request("/api/v1/studies/" + id + suffix)).status, 404);
    }
  assert.equal((await request("/api/v1/authors/hidden-author")).status, 404);
  assert.equal((await call("authors")).data[0].studyCount, 1);
  assert.equal((await call("meta/filters")).data.authors[0].studyCount, 1);
  assert.equal((await call("authors/test-author")).data.studies.length, 1);
  assert.equal((await call("studies/test-left")).data.publicId, "test-left");
  sql.exec("DELETE FROM publication_grants WHERE study_id=907");
  assert.equal((await request("/api/v1/studies/test-left")).status, 404);
  assert.deepEqual((await call("authors")).data, []);
  sql.exec("UPDATE studies SET updated_at='modified' WHERE id=908");
  assert.deepEqual((await call("search", { rareDiseaseOnly: true })).data, []);
});

test("empty, uncertain, no results, failed dependency, validation and FTS punctuation", async () => {
  const empty = setup({ empty: true });
  assert.equal((await empty.call("search", {})).meta.corpusState, "empty");
  assert.equal((await empty.call("suggest", "手のし")).data[0].label, "手のしびれ");
  const { request, sql, call } = setup();
  assert.equal((await call("search", "膝痛")).meta.coverage, "complete");
  assert.deepEqual((await call("search", "膝痛")).data, []);
  sql.exec("DELETE FROM terminology_assessments");
  assert.equal((await call("search", "手のしびれ")).meta.coverage, "partial");
  sql.exec("DELETE FROM study_terms");
  const missing = await call("search", requests.direct);
  assert.equal(missing.meta.coverage, "unavailable");
  assert.deepEqual(missing.meta.relaxations, ["omitSide", "omitBodyPart", "keywordSearch"]);
  for (const query of ['" OR * NEAR(x)', "() : NOT **", 'a\"b', "% _ -"]) await call("search", query);
  for (const body of [
    requests.invalid,
    { query: "a".repeat(201) },
    { groups: Array(7).fill(requests.selected.groups[0]) },
    { groups: [{ mode: "all", terms: [{ bodyPartId: "s-pain" }] }] },
    { groups: [{ mode: "all", terms: [{ diseaseId: "unknown" }] }] },
    { cursor: "old" },
    { limit: 21 },
    { yearFrom: 2001, yearTo: 2000 },
    { rareDiseaseOnly: "true" },
    { unknown: true },
  ]) {
    assert.equal((await request("/api/v1/search", body)).status, 400);
  }
  assert.equal((await request("/api/v1/search?query=removed")).status, 405);
  assert.equal((await request("/api/v1/studies")).status, 404);
  sql.close();
  const failure = await request("/api/v1/search", { query: "private input" });
  assert.equal(failure.status, 503);
  assert.doesNotMatch(JSON.stringify(failure.body), /private input|database|SQL/);
});

test("failed and repeat imports, date boundaries, versioned pagination, rollback", async () => {
  const { sql, call, request } = setup();
  const v1 = testRelease(),
    v2 = testRelease();
  const page = await call("search", { limit: 1 });
  const cursor = page.pagination.nextCursor;
  assert.deepEqual(ids((await call("search", { limit: 1, cursor })).data), ["test-unknown"]);
  const diseases = await call("diseases?limit=1");
  const next = await call("diseases?limit=1&cursor=" + diseases.pagination.nextCursor);
  assert.notEqual(next.data[0].id, diseases.data[0].id);
  v2.version = "0000000000000002";
  v2.notices.get(6).validFrom = "2199-01-01";
  sql.exec(stage(v2).next().value + validate(v2));
  assert.throws(() => sql.exec(activate(v2.version)));
  assert.equal((await call("meta/sources")).dictionaryVersion, v1.version);
  for (let n = 0; n < 2; n++) {
    for (const statement of stage(v2)) sql.exec(statement);
    sql.exec(reindex(v2) + validate(v2) + activate(v2.version));
  }
  assert.deepEqual((await call("rare-diseases")).data, []);
  assert.equal((await request("/api/v1/search", { cursor })).status, 409);
  assert.equal((await request("/api/v1/diseases?cursor=" + diseases.pagination.nextCursor)).status, 409);
  sql.exec(activate(v1.version));
  assert.equal((await call("rare-diseases")).data[0].id, "d-parkinson");
  assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(), []);
  for (const change of [
    (c) => c.concepts.splice(0),
    (c) => c.concepts.push(c.concepts[0]),
    (c) => (c.concepts[0].retired = true),
    (c) => (c.fixed[0].bodyPartId = "unknown"),
    (c) => c.concepts[1].aliases.push(c.concepts[0].ja),
  ]) {
    const rules = read("config/terminology/everyday.json");
    change(rules);
    assert.throws(() => build(rules));
  }
});

test("stateless remote MCP uses the same service, IDs, order and permissions", async () => {
  const { request, find } = setup();
  const tools = (await request(...rpc())).body.result.tools;
  assert.equal(tools.length, 6);
  assert.ok(tools.every((t) => !/(update|review|import)/.test(t.name)));
  for (const body of [requests.selected, { query: "手のしびれ", limit: 10 }, { rareDiseaseOnly: true }]) {
    const output = await request(...rpc("search_biomedical_hydrogen_evidence", body));
    assert.deepEqual(ids(output.body.result.structuredContent.data), await find(body));
    assert.equal(output.headers.get("cache-control"), "no-store");
  }
  for (const [tool, args] of [
    ["suggest_medical_terms", requests.direct],
    ["normalize_medical_terms", requests.direct],
    ["get_medical_term", { id: "s-headache" }],
    ["get_terminology_sources", {}],
  ]) {
    assert.ok((await request(...rpc(tool, args))).body.result.structuredContent.dictionaryVersion);
  }
  assert.equal(
    (await request(...rpc("get_biomedical_hydrogen_study", { publicId: "test-hidden" }))).body.result.isError,
    true,
  );
});

test("atomic daily quotas across different clients, rate-limiter outage, switch-off, no query retention", async () => {
  const { request, env, sql } = setup();
  env.API_DAILY_LIMIT = "3";
  const statuses = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      request(
        "/api/v1/search",
        { query: "private" },
        { "cf-connecting-ip": "192.0.2." + i, authorization: "Bearer " + i },
      ).then((r) => r.status),
    ),
  );
  assert.equal(statuses.filter((s) => s === 200).length, 3);
  assert.equal(statuses.filter((s) => s === 429).length, 9);
  const stored = sql.prepare("SELECT scope,day,used FROM public_budget").get();
  assert.equal(stored.used, 3);
  assert.doesNotMatch(JSON.stringify(stored), /private|192.0/);
  env.MCP_DAILY_LIMIT = "0";
  assert.equal((await request(...rpc())).status, 429);
  delete env.PUBLIC_RATE_LIMITER;
  assert.equal((await handleRequest(new Request("http://localhost/healthz"), env)).status, 503);
  const other = setup();
  other.env.API_RATE_LIMITER = {
    async limit() {
      return { success: false };
    },
  };
  assert.equal((await other.request("/api/v1/search", {})).status, 429);
  assert.equal(other.sql.prepare("SELECT count(*) n FROM public_budget").get().n, 0);
});

test("weekly source checks preserve active data during an outage", async () => {
  const { checkReleases } = await import("../src/terminology/updates.js");
  const { env, sql } = setup();
  sql
    .prepare("UPDATE dictionary_versions SET sources=?")
    .run(JSON.stringify([{ id: "mondo", version: "old" }, { id: "mesh" }]));
  await checkReleases(env.DB, async (url) => {
    if (url.includes("mondo")) return Response.json({ tag_name: "vNEXT" });
    throw new Error("offline");
  });
  assert.deepEqual(
    sql
      .prepare("SELECT state FROM dictionary_checks ORDER BY source")
      .all()
      .map((x) => x.state),
    ["unknown", "review"],
  );
  assert.equal(sql.prepare("SELECT version FROM dictionary_active").get().version, testRelease().version);
});

test("no input echo, keyword fallback, bounded JSON and no legacy cursor", async () => {
  const { request, call } = setup();
  const result = await request(...rpc("search_biomedical_hydrogen_evidence", { secretInput: true }));
  assert.equal(result.status, 400);
  assert.doesNotMatch(JSON.stringify(result.body), /secretInput/);
  assert.equal((await request("/api/v1/search", { query: "z".repeat(17000) })).status, 400);
  assert.equal((await request("/api/v1/search", { cursor: btoa("2026:901") })).status, 400);
  assert.equal(
    (await call("search", { keywordOnly: true, query: "手のしびれ" })).query.interpretation.groups.length,
    0,
  );
});

test("MCP rejects cross-origin requests, streaming subscriptions, and batches before dispatch", async () => {
  const { request } = setup();
  const [path, body, headers] = rpc();
  assert.equal((await request(path, body, { ...headers, origin: "https://external.example" })).status, 403);
  assert.equal((await request(path, [body], headers)).status, 400);
  assert.equal((await request(path, { ...body, method: "subscriptions/listen" }, headers)).status, 400);
  assert.equal((await request(path)).status, 405);
});
