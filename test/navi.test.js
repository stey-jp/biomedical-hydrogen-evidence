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
