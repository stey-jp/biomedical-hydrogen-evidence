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
  async function exactIds(phrases) {
    const exact = await db
      .prepare(
        `SELECT h.value AS id FROM json_each(?) q
         CROSS JOIN term_pages p ON p.version=? AND p.first_key=(
           SELECT first_key FROM term_pages WHERE version=? AND first_key<=q.value
           ORDER BY first_key DESC LIMIT 1)
         CROSS JOIN json_each(json_extract(p.entries,'$.'||json_quote(' '||q.value)||'[0]')) h
         LIMIT 97`,
      )
      .bind(JSON.stringify([...phrases]), version, version)
      .all();
    return exact.results.map((row) => row.id);
  }
  async function lookup(query, selected, prefix, alias) {
    const terms = selected.flatMap((g) => g.terms);
    const ids = terms.flatMap(termIds);
    const words = query.split(/[\s+＋、,]+/u).filter(Boolean);
    const phrases = new Set([key(query)]);
    if (alias) phrases.add(alias);
    for (let start = 0; start < Math.min(24, words.length); start++) {
      for (let n = 1; n <= 8 && n <= words.length - start; n++)
        phrases.add(key(words.slice(start, start + n).join(" ")));
    }
    const hits = [];
    if (query) {
      hits.push(...(await exactIds(phrases)).slice(0, 96));
    }
    if (prefix) {
      const matches = await db
        .prepare(
          `SELECT entries FROM term_pages WHERE version=? AND first_key>=coalesce((
             SELECT first_key FROM term_pages WHERE version=? AND first_key<=?
             ORDER BY first_key DESC LIMIT 1),'') AND first_key<?
           ORDER BY first_key LIMIT 3`,
        )
        .bind(version, version, prefix, prefix + String.fromCodePoint(0x10ffff))
        .all();
      let remaining = 48;
      outer: for (const row of matches.results) {
        for (const [word, lists] of Object.entries(JSON.parse(row.entries))) {
          if (!word.startsWith(" " + prefix)) continue;
          for (const list of lists)
            for (const id of list) {
              hits.push(id);
              if (!--remaining) break outer;
            }
        }
      }
    }
    await load([...ids, ...hits]);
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
    async loadConditions(names) {
      for (let i = 0; i < names.length; i += 32) {
        const ids = await exactIds(names.slice(i, i + 32));
        if (ids.length > 96) throw new Error("Ambiguous condition index");
        await load(ids);
      }
    },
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
      let ids;
      if (kind === "rare") {
        const { results } = await db
          .prepare(
            `SELECT DISTINCT disease_id FROM active_designations
          WHERE version=? AND disease_id>? ORDER BY disease_id LIMIT ?`,
          )
          .bind(version, after, limit + 1)
          .all();
        ids = results.map((row) => row.disease_id);
      } else {
        const { results } = await db
          .prepare(
            `SELECT ids FROM concept_lists
          WHERE version=? AND kind=? AND first_id>=coalesce((
            SELECT first_id FROM concept_lists WHERE version=? AND kind=? AND first_id<=?
            ORDER BY first_id DESC LIMIT 1),'') ORDER BY first_id LIMIT 2`,
          )
          .bind(version, kind, version, kind, after)
          .all();
        ids = results.flatMap((row) => JSON.parse(row.ids)).filter((id) => id > after);
      }
      const page = ids.slice(0, limit);
      await load(page);
      const data = page.map((id) => records.get(id));
      const nextCursor = ids.length > limit ? [version, kind, data.at(-1).id].join(".") : null;
      return { data, pagination: { limit, nextCursor }, ...meta };
    },
  };
}
