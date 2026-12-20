import assert from "node:assert/strict";

function literal(x) {
  if (x == null) return "NULL";
  const text = typeof x === "object" ? JSON.stringify(x) : String(x);
  return "'" + text.replaceAll("'", "''") + "'";
}
function* insert(table, rows) {
  const start = "INSERT OR IGNORE INTO " + table + " VALUES ";
  let sql = start;
  for (const row of rows) {
    const values = "(" + row.map(literal).join(",") + ")";
    if (sql.length + values.length > 22000 && sql !== start) {
      yield sql + ";\n";
      sql = start;
    }
    sql += (sql === start ? "" : ",") + values;
    assert(Buffer.byteLength(values) < 90000, "oversize record");
  }
  if (sql !== start) yield sql + ";\n";
}

// Keep a whole spelling together, including large suffix fan-outs. The
// leading space prevents JS from reordering integer-looking object keys.
export function* pages(m) {
  const grouped = new Map();
  for (const [key, priority, id] of m.keys) {
    assert(m.concepts.has(id), "Orphan term key");
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push([priority, id]);
  }
  const binary = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));
  let items = [],
    hits = 0,
    bytes = 0;
  const row = () => [m.version, items[0][0].slice(1), hits, Object.fromEntries(items)];
  for (const key of [...grouped.keys()].sort(binary)) {
    const matches = grouped.get(key).sort(([a, x], [b, y]) => a - b || binary(x, y));
    const lists = [[], []];
    for (const [priority, id] of matches) lists[Number(priority > 2)].push(id);
    const entry = [" " + key, lists];
    const size = Buffer.byteLength(JSON.stringify(entry));
    if (items.length && (items.length >= 96 || bytes + size > 12000)) {
      yield row();
      items = [];
      bytes = hits = 0;
    }
    items.push(entry);
    hits += matches.length;
    bytes += size;
  }
  if (items.length) yield row();
}

export function* stage(m) {
  const v = m.version;
  yield (
    "INSERT OR IGNORE INTO dictionary_versions(version,sources,rules) VALUES (" +
    [v, m.ledger, m.rules].map(literal).join(",") +
    ");\n"
  );
  yield* insert(
    "concepts",
    [...m.concepts.values()].map((c) => [v, c.id, c.kind, c]),
  );
  const directory = [];
  for (const kind of ["disease", "symptom", "bodyPart"]) {
    const ids = [...m.concepts.values()]
      .filter((c) => c.kind === kind)
      .map((c) => c.id)
      .sort();
    for (let i = 0; i < ids.length; i += 128) directory.push([v, kind, ids[i], ids.slice(i, i + 128)]);
  }
  yield* insert("concept_lists", directory);
  yield* insert("term_pages", pages(m));
  yield* insert(
    "designations",
    [...m.notices.values()].map((n) => [v, n.number, n.officialName, n.validFrom, n.validUntil, n.source]),
  );
  yield* insert(
    "designation_links",
    m.links.map(([id, n]) => [v, n.number, n.validFrom, id]),
  );
}

export function activate(version) {
  assert(/^[a-f0-9]{16}$/.test(version));
  return `INSERT INTO dictionary_active(singleton,version) VALUES(1,'${version}')
    ON CONFLICT(singleton) DO UPDATE SET version=excluded.version;\n`;
}

// Only structured targets are considered. Never mine free text, abstracts, background or co-occurrence.
export function reindex(m) {
  const v = literal(m.version);
  const phrases = [];
  const find = (id) => m.rules.concepts.find((c) => c.id === id);
  for (const [symptomId, parts] of Object.entries(m.rules.combinations)) {
    const symptom = find(symptomId);
    for (const part of parts.split(" ")) {
      const body = find("b-" + part);
      for (const side of [null, "left", "right", "bilateral"]) {
        const prefix = side ? side + " " : "";
        const ja = side ? m.rules.sides[side][0] : "";
        const names = [
          prefix + body.en + " " + symptom.en,
          symptom.en + " in the " + prefix + body.en,
          ja + (part === "foot" ? "足" : body.ja) + "の" + symptom.ja,
        ];
        for (const lang of ["zh-Hans", "zh-Hant"]) names.push(ja + body[lang] + symptom[lang]);
        for (const name of names) phrases.push([name.toLowerCase(), symptomId, body.id, side]);
      }
    }
  }
  for (const f of m.rules.fixed)
    for (const name of [f.ja, ...f.aliases]) phrases.push([name, f.symptomId, f.bodyPartId, null]);
  const base = `INSERT OR IGNORE INTO study_terms (version,study_id,revision,disease_id,symptom_id,body_part_id,side,basis,locator,status)`;
  const lookup = (expr, kind) => `CROSS JOIN term_pages pgs ON pgs.version=${v} AND pgs.first_key=(
        SELECT first_key FROM term_pages WHERE version=${v} AND first_key<=${expr} ORDER BY first_key DESC LIMIT 1)
    CROSS JOIN json_each(json_extract(pgs.entries,'$.'||json_quote(' '||${expr})||'[0]')) k
    JOIN concepts c ON c.version=${v} AND c.id=k.value AND c.kind='${kind}'`;
  return `DELETE FROM study_terms WHERE version=${v} AND basis IN ('population','outcome');
    ${base}
    SELECT ${v},s.id,s.updated_at,k.value,NULL,NULL,NULL,'population','populations.condition','confirmed'
    FROM public_studies s JOIN populations p ON p.study_id=s.id
    ${lookup("lower(trim(coalesce(nullif(p.condition_canonical,''),p.disease_or_condition)))", "disease")}
    GROUP BY s.id HAVING count(DISTINCT k.value)=1;
    ${base}
    SELECT ${v},s.id,s.updated_at,NULL,k.value,NULL,NULL,'outcome','outcomes/'||o.id,'confirmed'
    FROM public_studies s JOIN outcomes o ON o.study_id=s.id
    ${lookup("lower(trim(o.name))", "symptom")}
    GROUP BY s.id,o.id HAVING count(DISTINCT k.value)=1;
    ${base}
    SELECT ${v},s.id,s.updated_at,NULL,json_extract(j.value,'$[1]'),json_extract(j.value,'$[2]'),
      json_extract(j.value,'$[3]'),'outcome','outcomes/'||o.id,'confirmed'
    FROM public_studies s JOIN outcomes o ON o.study_id=s.id
    JOIN json_each(${literal(phrases)}) j ON json_extract(j.value,'$[0]')=lower(trim(o.name));
    DELETE FROM study_terms WHERE NOT EXISTS (SELECT 1 FROM public_studies s
      WHERE s.id=study_terms.study_id AND s.updated_at=study_terms.revision);
    DELETE FROM terminology_assessments WHERE NOT EXISTS (SELECT 1 FROM public_studies s
      WHERE s.id=terminology_assessments.study_id AND s.updated_at=terminology_assessments.revision);\n`;
}

export function validate(m) {
  const counts = {
    concepts: m.concepts.size,
    designations: m.notices.size,
    designation_links: m.links.length,
  };
  return (
    "UPDATE dictionary_versions SET validated=1 WHERE version=" +
    literal(m.version) +
    " AND " +
    Object.entries(counts)
      .map(
        ([table, n]) => "(SELECT count(*) FROM " + table + " WHERE version=" + literal(m.version) + ")=" + n,
      )
      .join(" AND ") +
    " AND (SELECT sum(json_array_length(ids)) FROM concept_lists WHERE version=" +
    literal(m.version) +
    ")=" +
    m.concepts.size +
    " AND (SELECT sum(hits) FROM term_pages WHERE version=" +
    literal(m.version) +
    ")=" +
    m.keys.length +
    " AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check);\n"
  );
}
