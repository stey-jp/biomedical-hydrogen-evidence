import { NotFoundError, ValidationError, optionalInteger, validatePublicId } from "../utils/validation.js";
import { Conflict, locale, parse } from "./schema.js";
import { key } from "./key.js";

const columns = `c.id, c.detail, (
  SELECT json_group_array(json_object('number',d.number,'officialName',d.official_name,
      'validFrom',d.valid_from,'validUntil',d.valid_until,'source',d.source))
  FROM active_designations d WHERE d.version=c.version AND d.disease_id=c.id
) AS notices`;

export function termIds(term) {
  return [term.diseaseId, term.symptomId, term.bodyPartId].filter(Boolean);
}

export async function dictionary(db, language = "ja") {
  parse(locale, language);
  const release = await db
    .prepare(
      `SELECT v.version, v.rules, v.sources FROM dictionary_active a
    JOIN dictionary_versions v ON v.version=a.version WHERE v.validated=1`,
    )
    .first();
  if (!release) throw new Error("Dictionary unavailable");
  const version = release.version;
  const rules = JSON.parse(release.rules);
  const sources = JSON.parse(release.sources);
  const credit = sources.find((s) => s.id === "mesh");
  const meta = { dictionaryVersion: version, ...(credit ? { attribution: credit } : {}) };
  const records = new Map();

  async function fetchRows(sql, ...args) {
    const { results } = await db
      .prepare(sql)
      .bind(...args)
      .all();
    return results.map((row) => {
      const c = JSON.parse(row.detail);
      const label =
        c.names.find((n) => n.locale === language && n.type === "preferred") ??
        c.names.find((n) => n.locale === "en" && n.type === "preferred") ??
        c.names[0];
      const item = { ...c, label: label.text, designations: JSON.parse(row.notices) };
      records.set(row.id, item);
      return item;
    });
  }
  async function load(ids) {
    const missing = [...new Set(ids.filter((id) => !records.has(id)))];
    if (!missing.length) return;
    await fetchRows(
      "SELECT " + columns + " FROM concepts c WHERE c.version=? AND c.id IN (SELECT value FROM json_each(?))",
      version,
      JSON.stringify(missing),
    );
  }
  async function lookup(query, selected, prefix) {
    const terms = selected.flatMap((g) => g.terms);
    const ids = terms.flatMap(termIds);
    const words = query.split(/[\s+＋、,]+/u).filter(Boolean);
    const phrases = new Set([key(query)]);
    for (let start = 0; start < Math.min(24, words.length); start++) {
      for (let n = 1; n <= 8 && n <= words.length - start; n++)
        phrases.add(key(words.slice(start, start + n).join(" ")));
    }
    const hits = [];
    if (query) {
      const exact = await db
        .prepare(
          `SELECT id FROM term_keys WHERE version=? AND key IN
        (SELECT value FROM json_each(?)) AND priority<=2 LIMIT 96`,
        )
        .bind(version, JSON.stringify([...phrases]))
        .all();
      hits.push(...exact.results);
    }
    if (prefix) {
      const matches = await db
        .prepare(
          `SELECT id FROM term_keys WHERE version=? AND key>=? AND key<?
        ORDER BY key,priority,id LIMIT 48`,
        )
        .bind(version, prefix, prefix + String.fromCodePoint(0x10ffff))
        .all();
      hits.push(...matches.results);
    }
    await load([...ids, ...hits.map((x) => x.id)]);
    for (const t of terms)
      for (const id of termIds(t)) {
        if (t[records.get(id)?.kind + "Id"] !== id) throw new ValidationError("Invalid term.");
      }
    // Local composition rules are small and versioned. Enrich them with current notices.
    const localIds = rules.concepts.filter((c) => c.kind === "disease").map((c) => c.id);
    await load(localIds);
  }
  return {
    rules,
    version,
    language,
    meta,
    records,
    lookup,
    load,
    sources: () => ({ data: sources, ...meta }),
    async detail(id) {
      validatePublicId(id);
      await load([id]);
      if (!records.has(id)) throw new NotFoundError("Term not found.", "term_not_found");
      return { data: records.get(id), ...meta };
    },
    async list(kind, params) {
      const limit = optionalInteger(params.limit, "limit", { min: 1, max: 20 }) ?? 10;
      let after = "";
      if (params.cursor) {
        const match = /^([a-f0-9]{16})\.([a-zA-Z]+)\.([a-zA-Z0-9-]{1,80})$/.exec(params.cursor);
        if (!match || match[2] !== kind) throw new ValidationError("Invalid cursor.");
        if (match[1] !== version) throw new Conflict("cursor_expired");
        after = match[3];
      }
      const rare = kind === "rare";
      const sql =
        "SELECT " +
        columns +
        " FROM concepts c WHERE c.version=? AND c.kind=? AND c.id>? " +
        (rare ? "AND c.id IN (SELECT disease_id FROM active_designations WHERE version=?) " : "") +
        "ORDER BY c.id LIMIT ?";
      const found = await fetchRows(
        sql,
        version,
        rare ? "disease" : kind,
        after,
        ...(rare ? [version] : []),
        limit + 1,
      );
      const data = found.slice(0, limit);
      const nextCursor = found.length > limit ? [version, kind, data.at(-1).id].join(".") : null;
      return { data, pagination: { limit, nextCursor }, ...meta };
    },
  };
}
