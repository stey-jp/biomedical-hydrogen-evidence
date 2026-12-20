import assert from "node:assert/strict";
import { rpc } from "../../fixtures/navi/mcp.mjs";

const origin = "http://127.0.0.1:8792";
async function post(path, data, headers = {}) {
  const response = await fetch(origin + path, {
    method: "POST",
    body: JSON.stringify(data),
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
  });
  assert.equal(response.status, 200, path);
  return response.json();
}
const samples = [];
for (const prefix of ["手のし", "ぱーき", "パーキ", "Parkin", "帕金森"]) {
  for (let n = 0; n < 5; n++) {
    const start = performance.now();
    const { data } = await post("/api/v1/suggest", { query: prefix });
    samples.push(performance.now() - start);
    if (prefix === "手のし") assert.equal(data[0].label, "手のしびれ");
    else
      assert.ok(
        data.some((c) => c.group.terms[0].diseaseId === "d-parkinson" && c.designations?.[0].number === 6),
      );
  }
}
samples.sort((a, b) => a - b);
console.log("HTTP milliseconds (25 requests)", { p50: samples[12], p95: samples[23] });
for (const [id, phrases] of [
  ["d-parkinson", ["Parkinson’s disease", "帕金森病", "パーキンソン病"]],
  ["d-alzheimer", ["阿爾茨海默病", "阿尔茨海默病"]],
  ["s-headache", ["headache", "頭が痛い"]],
  ["s-dizziness", ["dizziness"]],
  ["s-vertigo", ["vertigo"]],
  ["s-tingling", ["paresthesia"]],
  ["s-reduced", ["hypoesthesia"]],
])
  for (const query of phrases) {
    const result = await post("/api/v1/normalize", { query });
    assert.equal(Object.values(result.groups[0]?.terms[0] ?? {})[0], id, query);
  }
const body = { query: "水素吸入 左手のしびれ", limit: 5 };
const rest = await post("/api/v1/search", body);
assert.equal(rest.meta.corpusState, "empty");
assert.equal(rest.meta.coverage, "unavailable");
const mcp = await post(...rpc("search_biomedical_hydrogen_evidence", body));
assert.deepEqual(mcp.result.structuredContent.data, rest.data);
assert.deepEqual(mcp.result.structuredContent.query, rest.query);
console.log("D1 REST + MCP", rest.meta.dictionaryVersion, rest.meta.corpusState);
