import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import Ajv from "ajv/dist/2020.js";
import { harness, requests } from "../fixtures/navi/harness.mjs";

const spec = parse(readFileSync("docs/openapi.yaml", "utf8"));
const ajv = new Ajv({ strict: false, validateFormats: false });
function verify(schema, value) {
  const validate = ajv.compile({ components: spec.components, ...schema });
  assert.ok(validate(value), JSON.stringify(validate.errors));
}

test("Navi contract: actual Worker response bodies conform to OpenAPI", async () => {
  const { request } = harness();
  for (const [path, operations] of Object.entries(spec.paths)) {
    const post = operations.post;
    if (!post && !/diseases|symptoms|body-parts|terminology|sources/.test(path)) continue;
    const input = path.endsWith("/authors") ? { query: "Test" } : post ? requests.direct : undefined;
    if (post) verify(post.requestBody.content["application/json"].schema, input);
    const { status, body, headers } = await request(path.replace("{id}", "b-hand"), input);
    assert.equal(status, 200, path);
    if (post) assert.equal(headers.get("cache-control"), "no-store");
    assert.equal(headers.get("access-control-allow-origin"), null);
    verify((post ?? operations.get).responses[200].content["application/json"].schema, body);
  }
  for (const [key, status, code] of [
    ["conflict", 409, "route_conflict"],
    ["invalid", 400, "invalid_request"],
  ]) {
    const response = await request("/api/v1/search", requests[key]);
    assert.equal(response.status, status);
    verify(spec.components.schemas.Error, response.body);
    assert.equal(response.body.error.code, code);
  }
});

test("published connection examples replay exactly against the synthetic server", async () => {
  const expected = JSON.parse(readFileSync("fixtures/navi/responses.json"));
  const { request } = harness();
  for (const [key, value] of Object.entries(expected)) {
    const path = key in requests ? "search" : key;
    const { status, body } = await request("/api/v1/" + path, requests[key] ?? requests.direct);
    assert.deepEqual({ status, body }, value);
  }
});

test("Navi approvals gate filters and cards before pagination, including revision and revocation", async () => {
  const { request, sql } = harness();
  const base = "/api/v1/navi/";
  const find = async (body = {}) => {
    const result = await request(base + "search", body);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    verify(spec.components.schemas.NaviResults, result.body);
    return result.body;
  };
  assert.equal((await find()).preparing, true);
  assert.equal((await request(base + "search")).status, 405);
  assert.equal((await request(base + "search?query=hidden", {})).status, 400);
  assert.equal((await request(base + "search", { hasAbstract: "true" })).status, 400);
  assert.equal((await request("/api/v1/search", { hasAbstract: true })).status, 400);
  sql.exec(`UPDATE studies SET title='Bibliography',pmid='123'||id WHERE id IN (901,907,910);
    INSERT INTO navi_grants SELECT id,updated_at,'NAV-'||printf('%024x',id),
    'public_domain','Public domain',id=907,1 FROM studies WHERE id IN (901,907,910)`);
  const first = await find({ limit: 1 });
  assert.equal(first.preparing, false);
  assert.ok(first.nextCursor);
  const second = await find({ limit: 1, cursor: first.nextCursor });
  assert.equal(second.nextCursor, null);
  assert.equal(second.data[0].source, "https://pubmed.ncbi.nlm.nih.gov/123907/");
  assert.notEqual(first.data[0].publicId, second.data[0].publicId);
  const targeted = await find({ query: "左手のしびれ", freeFullText: true, hasAbstract: true });
  assert.deepEqual(targeted.data, second.data);
  assert.equal((await find({ query: "右手のしびれ", freeFullText: true })).data.length, 0);
  const path = base + "studies/" + second.data[0].publicId;
  const detail = await request(path);
  assert.deepEqual(detail.body.data, second.data[0]);
  const options = async () => (await request(base + "meta/filters")).body;
  assert.equal((await options()).authors.length, 1);
  sql.exec("UPDATE studies SET updated_at='later' WHERE id=907");
  assert.equal((await request(path)).status, 404);
  assert.deepEqual((await options()).authors, []);
  sql.exec("DELETE FROM publication_grants WHERE study_id=901");
  assert.equal((await find()).preparing, true);
});

test("packed key pages preserve boundary lookups and listing order across blocks", async () => {
  const release = (await import("../fixtures/navi/harness.mjs")).testRelease();
  for (let i = 0; i < 260; i++) {
    const word = "block." + String(i).padStart(3, "0");
    const id = "z-" + i;
    const item = {
      ...release.concepts.get("d-dementia"),
      id,
      names: [{ text: word, type: "preferred", locale: "en" }],
    };
    release.concepts.set(id, item);
    release.keys.push([word, 1, id]);
  }
  const { request } = harness({ release });
  const matches = await request("/api/v1/normalize", { query: "block.129" });
  assert.equal(matches.body.groups[0].terms[0].diseaseId, "z-129");
  const all = [];
  let cursor;
  do {
    const page = await request("/api/v1/diseases?limit=20" + (cursor ? "&cursor=" + cursor : ""));
    all.push(...page.body.data.map((c) => c.id));
    cursor = page.body.pagination.nextCursor;
    assert.ok(all.length <= release.concepts.size);
  } while (cursor);
  assert.deepEqual(
    all,
    [...release.concepts.values()]
      .filter((c) => c.kind === "disease")
      .map((c) => c.id)
      .sort(),
  );
});
