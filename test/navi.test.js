import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { testDatabase } from "../fixtures/database.mjs";
import test from "node:test";
import { handleRequest } from "../src/index.js";
import { createReviewSession } from "../src/review/auth.js";

const origin = "https://example.test";
const admin = "/api/review/v1/navi/";
const navi = "/api/v1/navi/";
const input = {
  reviewer: "private reviewer", candidateKey: "private-key", action: "approve", license: "cc_by_4.0",
  freeFullText: true, hasAbstract: true, speciesType: "human", administrationRoute: "bath", condition: "認知症", studyDesign: "case_report",
};

async function setup(t, everyday = false) {
  const { db, binding } = testDatabase(t);
  db.exec(`INSERT INTO discovery_runs (id,public_id,protocol_version,status,sources_json,max_results_per_query,started_at)
      VALUES(1,'synthetic','test only','imported','[]',1,'2026');
    INSERT INTO study_candidates
      (candidate_key,title,title_normalized,publication_year,doi,authors_json,review_status,first_seen_run_id,last_seen_run_id,first_seen_at,last_seen_at)
    VALUES ('private-key','Title','title',2026,'10.1000/example','["Author"]','include',1,1,'',''),
           ('other-key','Example','example',2026,'10.1000/test','[]','include',1,1,'',''),
           ('private-fixture','Synthetic fixture','fixture',2026,NULL,'[]','include',1,1,'',''),
           ('pending','Pending','pending',2026,NULL,'[]','pending',1,1,'','')`);
  const terms = testDatabase(t);
  terms.db.exec(await readFile("migrations-terms/0001_dictionary.sql", "utf8"));
  const version = "abc1234567890000";
  const rules = everyday ? JSON.parse(await readFile("config/terminology/everyday.json", "utf8"))
    : { concepts: [], combinations: {}, connectors: [], sets: [], sides: {}, fixed: [], ambiguous: [] };
  terms.db.prepare("INSERT INTO dictionary_versions(version,sources,rules,validated) VALUES (?, '[]', ?, 1)")
    .run(version, JSON.stringify(rules));
  terms.db.prepare("INSERT INTO dictionary_active VALUES(1,?)").run(version);
  for (const id of everyday ? ["cancer"] : ["dementia", "diabetes"]) {
    const names = [{ text: id, type: "preferred", locale: "en" }];
    terms.db.prepare("INSERT INTO concepts VALUES(?,?,'disease',?)").run(version, id, JSON.stringify({ kind: "disease", names, id }));
    terms.db.prepare("INSERT INTO term_pages VALUES(?,?,1,?)").run(version, id, JSON.stringify({ [" " + id]: [[id]] }));
  }
  for (const c of rules.concepts) {
    const names = [c.ja, c.reading, ...c.aliases].map(text => ({ text, type: "preferred", locale: "ja" }));
    terms.db.prepare("INSERT INTO concepts VALUES(?,?,?,?)").run(version, c.id, c.kind, JSON.stringify({ ...c, names }));
  }
  const env = {
    TERMS: terms.binding,
    NAVI_ENABLED: "true", REVIEW_ADMIN_TOKEN: crypto.randomUUID() + crypto.randomUUID(),
    DB: binding,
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
    assert.equal(response.headers.has("etag"), false);
    return response.json();
  }
  async function preview(values = input) {
    const result = await json(admin + "preview", values);
    return { ...values, confirmHash: result.hash, confirm: true };
  }
  return { db, request, json, preview, env };
}

test("symptom completion preserves body, side and replacement range without interpreting fragments or negations", async t => {
  const { json } = await setup(t, true);
  const suggest = async query => (await json("/api/v1/suggest", { query })).data;
  const symptoms = await suggest("症状");
  assert.equal(symptoms.length, 6);
  assert.ok(symptoms.every(item => item.kind === "symptom"));
  for (const [query, label] of [["手が", "手のしびれ"], ["手がしび", "手のしびれ"],
    ["手に痺", "手のしびれ"], ["足がむく", "足のむくみ"], ["膝が痛", "膝の痛み"]]) {
    assert.equal((await suggest(query))[0].label, label);
  }
  const [left] = await suggest("🍀 水素水 左手がしび");
  assert.equal(left.label, "左手のしびれ");
  assert.deepEqual(left.replaceRange, { start: 7, end: 12 });
  assert.equal(left.group.terms[0].side, "left");
  for (const [query, label] of [["両手が痺れています", "両手のしびれ"], ["手の指がしびれる", "手指のしびれ"],
    ["疲労", "だるさ"], ["体がだるいです", "だるさ"]]) {
    const [item] = await suggest(query);
    assert.equal(item.label, label);
    assert.deepEqual((await json("/api/v1/normalize", { query })).groups, [item.group]);
  }
  const [both] = await suggest("手足がしび");
  assert.equal(both.group.mode, "any");
  assert.deepEqual(both.group.terms.map(t => t.bodyPartId), ["b-hand", "b-foot"]);
  for (const query of ["手がしび", "手がしびれない", "手が痺れません", "手がしびれる以外"]) {
    const parsed = await json("/api/v1/normalize", { query });
    assert.deepEqual(parsed.groups, []);
    assert.equal(parsed.remainingQuery, query);
  }
});

test("approved symptom cards match spoken variants and selections, unavailable coverage is not a match", async t => {
  const { json, preview } = await setup(t, true);
  const path = navi + "search";
  const approved = await json(admin + "decision", await preview({ ...input, condition: "がん" }));
  const [cancer] = (await json("/api/v1/suggest", { query: "がん" })).data;
  assert.equal(cancer.label, "がん");
  assert.equal((await json(path, { groups: [cancer.group] })).data[0].publicId, approved.publicId);
  const noIndex = await json(path, { query: "手がしびれる" });
  assert.deepEqual(noIndex.data, []);
  assert.deepEqual(noIndex.meta.unindexedSymptoms, ["手のしびれ"]);
  const { publicId } = await json(admin + "decision", await preview({
    ...input, candidateKey: "other-key", condition: "手のしびれ", license: "cc0",
  }));
  for (const query of ["手がしびれる", "手が痺れる", "手がしびれます", "手が痺れています", "手がしびれる症状", "手にしびれがある"]) {
    const [item] = (await json("/api/v1/suggest", { query })).data;
    assert.equal(item.label, "手のしびれ");
    for (const params of [{ query }, { groups: [item.group] }]) {
      const page = await json(path, params);
      assert.deepEqual(page.data.map(row => row.publicId), [publicId]);
      assert.equal(page.meta.unindexedSymptoms, undefined);
    }
  }
  for (const query of ["足がしびれる", "左手がしびれる", "手がしびれる 水素水"]) {
    assert.deepEqual((await json(path, { query })).data, []);
  }
});

test("private queue requires auth, same-origin, include, redistribution and exact confirmation", async t => {
  const { request, json, preview } = await setup(t);
  assert.equal((await request(admin + "candidates", null, { cookie: "" })).status, 401);
  assert.equal((await request(admin + "decision", input, { origin: "https://other.test" })).status, 403);
  assert.equal((await request(navi + "search", input)).status, 400);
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

test("one approval gates search, direct access, facets and stable pagination until withdrawn", async t => {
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
  assert.deepEqual((await json(navi + "search?query=水素風呂&condition=糖尿病")).data.map(row => row.condition.value), ["diabetes"]);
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

test("edits invalidate previews, active cards, and search terms even after re-inclusion", async t => {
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

test("bounded POST uses the same active approvals with typed filters and versioned cursors", async t => {
  const { request, json, preview } = await setup(t);
  const path = navi + "search";
  const empty = await json(path, { locale: "ja" });
  assert.equal(empty.preparing, true);
  const version = empty.meta.dictionaryVersion;
  assert.equal(version, "abc1234567890000");
  assert.equal(empty.meta.corpusState, "empty");
  for (const body of [{ cursor: "bad" }, { limit: "10" }, { limit: 21 }, { yearFrom: null },
    { freeFullText: "true" }, { authorId: {} }, { unknown: true }, { locale: "fr" }, []]) {
    assert.equal((await request(path, body)).status, 400);
  }
  assert.equal((await request(path + "?query=no", {})).status, 400);
  assert.equal((await request(path, { query: "あ".repeat(5500) })).status, 413);
  assert.equal((await request(navi + "meta/filters", {})).status, 405);

  const { publicId } = await json(admin + "decision", await preview());
  const { conditions, authors } = await json(navi + "meta/filters");
  const filter = { condition: conditions[0].value, authorId: authors[0].value, yearFrom: 2025, freeFullText: true };
  assert.deepEqual((await json(path, filter)).data.map(row => row.publicId), [publicId]);
  assert.deepEqual((await json(path, { ...filter, yearTo: 2025 })).data, []);
  await json(admin + "decision", await preview({ ...input, license: "cc0", candidateKey: "other-key" }));
  const { data, nextCursor } = await json(path, { limit: 1 });
  assert.equal(nextCursor, version + "." + btoa("2026:" + data[0].publicId));
  const next = await json(path, { limit: 1, cursor: nextCursor });
  assert.notEqual(next.data[0].publicId, data[0].publicId);
  assert.equal(next.nextCursor, null);
  assert.equal((await request(path, { cursor: nextCursor.replace(version, "0".repeat(16)) })).status, 409);
  await json(admin + "decision", await preview({ ...input, action: "revoke" }));
  assert.deepEqual((await json(path, filter)).data, []);
});

test("structured searches match one approved condition, never pending or revoked records", async t => {
  const { request, json, preview } = await setup(t);
  const path = navi + "search";
  const api = "/api/v1/";
  await json(admin + "decision", await preview());
  const { groups } = await json(api + "normalize", { query: "dementia" });
  assert.deepEqual(groups, [{ terms: [{ diseaseId: "dementia" }], mode: "all" }]);
  assert.equal((await json(api + "suggest", { query: "dem" })).data[0].label, "dementia");
  const terms = [...groups[0].terms, { diseaseId: "diabetes" }];
  assert.equal((await json(path, { groups: [{ mode: "any", terms }] })).data.length, 1);
  assert.equal((await json(path, { groups: [{ mode: "all", terms }] })).data.length, 0);
  assert.equal((await json(path, { groups, query: "diabetes" })).data.length, 0);
  assert.equal((await json(path, { groups, rareDiseaseOnly: true })).data.length, 0);
  assert.equal((await json(path, { groups, query: "水素風呂" })).meta.coverage, "partial");
  assert.equal((await request(path, { query: "水素風呂", administrationRoute: "inhalation" })).status, 409);
  assert.equal((await request(path, { groups: [{ mode: "any", terms: [{ symptomId: "dementia" }] }] })).status, 400);
  assert.equal((await json(api + "search", { groups })).data[0].matches[0].term.diseaseId, "dementia");
  assert.equal((await json(api + "authors", { query: "author" })).data.length, 1);
  assert.equal((await request(api + "normalize?query=x", {})).status, 400);
  assert.equal((await request(api + "terminology/missing")).status, 404);
  await json(admin + "decision", await preview({ ...input, action: "revoke" }));
  for (const endpoint of ["navi/search", "search", "authors"]) {
    assert.deepEqual((await json(api + endpoint, {})).data, []);
  }
});

test("one approved pilot triggers one background, private until a revision-bound human review, removed on revoke",async t=>{
  const {generateExplanation}=await import("../src/services/navi-explanation.js");
  const {db,request,json,preview,env}=await setup(t);
  env.STAGING="true";
  env.OPENAI_NAVI_API_KEY="test only";
  // Real identifiers of the configured pilot, synthetic local data and provider responses.
  db.exec(`UPDATE study_candidates SET pmid='22520831',doi='10.1186/2045-9912-2-12' WHERE candidate_key='private-key';
    INSERT INTO navi_art_references VALUES ('style',0,X'01'),('guide',0,X'02'),('example',0,X'03')`);
  const proof=await preview({...input,license:"cc_by_2.0",administrationRoute:"hydrogen_rich_water"});
  assert.equal(db.prepare("SELECT count(*) n FROM navi_explanations").get().n,0);
  const {publicId}=await json(admin+"decision",proof);
  const path=admin+"explanations/"+publicId;
  const detail=navi+"studies/"+publicId;
  assert.equal((await request(path,null,{cookie:""})).status,401);
  assert.equal((await json(path)).state,"queued");
  const calls=[];
  let reject=true;
  const mock={abstractFor:async()=>({text:"test only ".repeat(50)}),fetchImpl:async(url,init)=>{
    calls.push(url);
    assert.equal(init.redirect,"manual");
    if (url.endsWith("/images/edits")){
      assert.equal(init.body.getAll("image[]").length,3);
      assert.equal(init.body.get("n"),"1");
      const bytes=Buffer.alloc(44);
      bytes.write("RIFF");bytes.writeUInt32LE(36,4);bytes.write("WEBPVP8 ",8);
      bytes.writeUInt16LE(1024,26);bytes.writeUInt16LE(1536,28);
      return Response.json({data:[{b64_json:bytes.toString("base64")}]});
    }
    const body=JSON.parse(init.body);
    assert.equal(body.store,false);
    const result=body.text.format.name==="study_summary" ?
      {title:"疑問？",overview:"対象",steps:["a","b","c"],results:"結果",limitations:"限界",scenes:Array(6).fill("private scene")} :
      {textFree:!reject,clearTextAreas:true,accurate:true,complete:true,note:"確認",observations:{hero:"人物",first:"水",second:"運動",third:"ひざ",result:"検査",limit:"人物"}};
    return Response.json({status:"completed",output:[{content:[{type:"output_text",text:JSON.stringify(result)}]}]});
  }};
  await Promise.all([generateExplanation(env,mock),generateExplanation(env,mock)]);
  assert.equal(calls.length,3);
  const blocked=await json(path);
  assert.equal(blocked.state,"blocked");
  const approve={action:"approve",revision:blocked.revision,confirm:true,reviewer:"test",attempt:1};
  assert.equal((await request(path,approve)).status,409);
  assert.equal((await request(path,{...approve,action:"regenerate"},{origin:"https://other.test"})).status,403);
  const adjust={...approve,action:"adjust",art:blocked.body.layout.art};
  assert.equal((await request(path,{...adjust,art:{...adjust.art,first:adjust.art.hero}})).status,400);
  await json(path,adjust);
  await generateExplanation(env,mock);
  assert.equal(calls.filter(url=>url.endsWith("images/edits")).length,1);
  const adjusted=await json(path);
  assert.equal(adjusted.body.layout.version,"research-3step-flow-v1");
  assert.equal(adjusted.report.calls.length,4);
  assert.equal((await request(path,adjust)).status,409);
  await json(path,{...approve,action:"regenerate",attempt:2});
  reject=false;
  await generateExplanation(env,mock);
  const draft=await json(path);
  assert.equal(draft.state,"review");
  const image=navi+"illustrations/"+publicId+"/"+draft.revision+".webp";
  const searches = async () => Promise.all([json(navi + "search"), json(navi + "search", {})]);
  for (const page of await searches()) {
    assert.equal(page.data[0].publicId, publicId);
    assert.equal(page.data[0].illustration, undefined);
  }
  assert.equal((await request(image)).status,404);
  assert.equal((await json(detail)).explanation,undefined);
  assert.equal((await request(path,approve)).status,409);
  await json(path,{...approve,revision:draft.revision,attempt:3});
  const result=await json(detail);
  assert.equal(result.explanation.summary.title,"疑問？");
  const { layout, summary, revision } = result.explanation;
  for (const page of await searches()) {
    assert.deepEqual(page.data, [{ ...result.data, illustration: {
      revision, width: layout.width, height: layout.height, hero: layout.art.hero,
      title: summary.title, overview: summary.overview,
    } }]);
  }
  const general = await json("/api/v1/search", {});
  assert.equal(general.data[0].publicId, publicId);
  assert.equal(general.data[0].illustration, undefined);
  assert.doesNotMatch(JSON.stringify(result),/private scene|reviewer|"report"/);
  assert.equal((await request(image)).headers.get("content-type"),"image/webp");
  await generateExplanation(env,mock);
  assert.equal(calls.length,7);
  await json(admin+"decision",await preview({...input,action:"revoke"}));
  assert.equal((await request(image)).status,404);
  assert.equal((await json(path)).state,"none");
  for (const page of await searches()) assert.deepEqual(page.data, []);
});
