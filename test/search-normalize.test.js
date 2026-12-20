import test from "node:test";
import assert from "node:assert/strict";
import { normalizeSearchQuery, normalizeStructuredTerm } from "../src/search/normalize.js";

test("Japanese aliases become canonical FTS terms", () => {
  const result = normalizeSearchQuery("水素吸入と認知症");
  assert.deepEqual(result.terms, ["inhalation", "dementia"]);
  assert.deepEqual(normalizeSearchQuery("水素風呂 がん ガン 癌").terms, ["bath", "cancer"]);
  assert.equal(normalizeSearchQuery("乳がん").canonical, "乳がん");
  assert.equal(normalizeStructuredTerm("糖尿病"), "diabetes");
  assert.equal(result.ftsQuery, '"inhalation" AND "dementia"');
});

test("English aliases are normalized without query-time AI", () => {
  const result = normalizeSearchQuery("hydrogen-rich water Parkinson disease");
  assert.deepEqual(result.terms, ["hydrogen_rich_water", "parkinson", "disease"]);
});

test("H₂ and Japanese RCT aliases normalize consistently", () => {
  assert.equal(normalizeSearchQuery("H₂").canonical, "molecular_hydrogen");
  assert.equal(normalizeStructuredTerm("ランダム化比較試験"), "randomized_controlled_trial");
});

test("Latin aliases only match whole words, including next to Japanese terms", () => {
  assert.deepEqual(normalizeSearchQuery("infarction H₂O RCT認知症 H2 H₂").terms,
    ["infarction", "h2o", "randomized_controlled_trial", "dementia", "molecular_hydrogen"]);
});
