import { labelFor } from "./interpret.js";
import { termIds } from "./store.js";

const fields = { diseaseId: "disease_id", symptomId: "symptom_id", bodyPartId: "body_part_id", side: "side" };

export function addTermFilters(input, conditions, bindings) {
  function match(term, rare = false) {
    const clauses = ["t.version=?", "t.status='confirmed'", "t.study_id=s.id", "t.revision=s.updated_at"];
    bindings.push(input.version);
    for (const [name, column] of Object.entries(fields)) {
      if (!term[name]) continue;
      clauses.push("t." + column + "=?");
      bindings.push(term[name]);
    }
    if (rare)
      clauses.push(
        "EXISTS (SELECT 1 FROM active_designations d WHERE d.version=t.version AND d.disease_id=t.disease_id)",
      );
    return "EXISTS (SELECT 1 FROM study_terms t WHERE " + clauses.join(" AND ") + ")";
  }
  for (const g of input.groups ?? []) {
    conditions.push("(" + g.terms.map((t) => match(t)).join(g.mode === "any" ? " OR " : " AND ") + ")");
  }
  if (input.rareDiseaseOnly) conditions.push(match({}, true));
}

function scopesFor(t) {
  if (t.diseaseId) return ["disease"];
  return [
    t.symptomId && t.bodyPartId ? "pair" : t.symptomId ? "symptom" : "bodyPart",
    ...(t.side ? ["side"] : []),
  ];
}

export async function coverage(db, dict, input) {
  const terms = input.groups.flatMap((g) => g.terms);
  const scopes = new Set(terms.flatMap(scopesFor));
  if (input.rareDiseaseOnly) scopes.add("rare");
  const relaxations = [];
  if (scopes.has("side")) relaxations.push("omitSide");
  if (scopes.has("pair")) relaxations.push("omitBodyPart");
  const meta = { ...dict.meta, relaxations };
  const corpus = input.navi ? "navi_studies" : "public_studies";
  const row = await db
    .prepare(
      `SELECT EXISTS(SELECT 1 FROM ${corpus}) AS ready,
    EXISTS(SELECT 1 FROM ${corpus} s JOIN study_terms t ON s.id=t.study_id AND t.revision=s.updated_at
      WHERE t.version=? AND t.status='confirmed' AND
      ((? AND t.disease_id IS NOT NULL) OR (? AND t.symptom_id IS NOT NULL) OR (? AND t.body_part_id IS NOT NULL)
       OR (? AND t.symptom_id IS NOT NULL AND t.body_part_id IS NOT NULL))
      AND (?=0 OR t.side IS NOT NULL)) AS known,
    EXISTS(SELECT 1 FROM json_each(?) scope JOIN ${corpus} s
      WHERE NOT EXISTS(SELECT 1 FROM terminology_assessments a WHERE a.version=? AND a.study_id=s.id
        AND a.revision=s.updated_at AND a.scope=scope.value)) AS incomplete,
    CASE WHEN ? THEN EXISTS(SELECT 1 FROM active_designations WHERE version=?) END AS designated,
    CASE WHEN ? THEN EXISTS(SELECT 1 FROM designations d WHERE version=? AND valid_from<=date('now','+9 hours')
      AND (valid_until IS NULL OR valid_until>date('now','+9 hours'))
      AND NOT EXISTS (SELECT 1 FROM designation_links l WHERE l.version=d.version AND l.number=d.number AND l.valid_from=d.valid_from)) END AS unmapped`,
    )
    .bind(
      dict.version,
      Number(scopes.has("disease") || scopes.has("rare")),
      Number(scopes.has("symptom")),
      Number(scopes.has("bodyPart")),
      Number(scopes.has("pair")),
      Number(scopes.has("side")),
      JSON.stringify([...scopes]),
      dict.version,
      Number(scopes.has("rare")),
      dict.version,
      Number(scopes.has("rare")),
      dict.version,
    )
    .first();
  meta.corpusState = row.ready ? "ready" : "empty";
  meta.coverage =
    !row.ready || (input.rareDiseaseOnly && !row.designated)
      ? "unavailable"
      : row.incomplete
        ? row.known
          ? "partial"
          : "unavailable"
        : input.rareDiseaseOnly && row.unmapped
          ? "partial"
          : "complete";
  if (meta.coverage !== "complete") relaxations.push("keywordSearch");
  return meta;
}

export async function studyMatches(db, dict, data) {
  for (const study of data) study.matches = [];
  if (!data.length) return;
  const { results } = await db
    .prepare(
      `SELECT DISTINCT s.public_id,t.disease_id,t.symptom_id,t.body_part_id,t.side
    FROM public_studies s JOIN study_terms t ON t.study_id=s.id AND t.revision=s.updated_at
    WHERE t.version=? AND t.status='confirmed' AND s.public_id IN (SELECT value FROM json_each(?))
    ORDER BY s.public_id,t.disease_id,t.symptom_id,t.body_part_id,t.side`,
    )
    .bind(dict.version, JSON.stringify(data.map((s) => s.publicId)))
    .all();
  const found = results.map((r) => ({
    id: r.public_id,
    term: Object.fromEntries(
      Object.entries(fields)
        .filter(([, column]) => r[column])
        .map(([name, column]) => [name, r[column]]),
    ),
  }));
  await dict.load(found.flatMap((x) => termIds(x.term)));
  for (const { id, term } of found) {
    const label = labelFor(term, dict.records, dict.language, dict.rules);
    const designations = dict.records.get(term.diseaseId)?.designations ?? [];
    data.find((s) => s.publicId === id).matches.push({ term, label, designations });
  }
}
