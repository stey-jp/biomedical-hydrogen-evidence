const ALIASES = new Map([
  ["hydrogen gas inhalation", "inhalation"],
  ["hydrogen inhalation", "inhalation"],
  ["h2 inhalation", "inhalation"],
  ["hydrogen-rich water", "hydrogen_rich_water"],
  ["hydrogen rich water", "hydrogen_rich_water"],
  ["hydrogen water", "hydrogen_rich_water"],
  ["molecular hydrogen", "molecular_hydrogen"],
  ["分子状水素", "molecular_hydrogen"],
  ["ランダム化比較試験", "randomized_controlled_trial"],
  ["パーキンソン病", "parkinson_disease"],
  ["水素吸入", "inhalation"],
  ["水素風呂", "bath"],
  ["水素水", "hydrogen_rich_water"],
  ["水素", "molecular_hydrogen"],
  ["ヒト", "human"],
  ["認知症", "dementia"],
  ["睡眠", "sleep"],
  ["hrw", "hydrogen_rich_water"],
  ["rct", "randomized_controlled_trial"],
  ["h2", "molecular_hydrogen"],
]);

// Apply these only to whole terms so compounds like 乳がん remain searchable.
const CONDITIONS = new Map([
  ["糖尿病", "diabetes"], ["高血圧", "hypertension"], ["不眠症", "insomnia"], ["不眠", "insomnia"],
  ["疲労", "fatigue"], ["がん", "cancer"], ["ガン", "cancer"], ["癌", "cancer"],
  ["酸化ストレス", "oxidative_stress"], ["アルツハイマー病", "alzheimer"],
  ["脳梗塞", "cerebral_infarction"], ["関節リウマチ", "rheumatoid_arthritis"],
]);

// Use the same whole-word mapping for autocomplete and the public card index.
export function conditionAlias(word) {
  return CONDITIONS.get(word)?.replaceAll("_", " ");
}

const STOP_WORDS = new Set([
  "and", "about", "study", "studies", "research", "with", "for", "of", "the",
  "と", "の", "に", "を", "で", "関する", "研究",
]);

// Match the longest alias once, without expanding "rct" in "infarction" or "h2" in "H2O".
const aliases = [...ALIASES.keys()].sort((a, b) => b.length - a.length).map(alias => {
  const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return /^[a-z]/u.test(alias) ? "(?<![a-z0-9_])" + escaped + "(?![a-z0-9_])" : escaped;
});
const aliasPattern = new RegExp(aliases.join("|"), "gu");

function normalizeUnicode(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .trim();
}

export function normalizeSearchQuery(value) {
  const original = String(value ?? "").trim();
  const expanded = normalizeUnicode(original).replace(aliasPattern, alias => " " + ALIASES.get(alias) + " ");

  const tokens = expanded
    .replace(/[\u3000,、。/|:;!?！？()\[\]{}]+/gu, " ")
    .split(/\s+/u)
    .map((term) => term.replace(/^[-+]+|[-+]+$/g, ""))
    .filter((term) => term && !STOP_WORDS.has(term))
    .map(term => CONDITIONS.get(term) ?? term);
  const terms = [...new Set(tokens)].slice(0, 12);

  return {
    original,
    terms,
    canonical: terms.join(" "),
    ftsQuery: terms.length
      ? terms.map((term) => `"${term.replaceAll('"', '""')}"`).join(" AND ")
      : "",
  };
}

export function normalizeStructuredTerm(value) {
  const normalized = normalizeUnicode(value);
  return ALIASES.get(normalized) ?? CONDITIONS.get(normalized) ?? normalized.replace(/[\s-]+/g, "_");
}
