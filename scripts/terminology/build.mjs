import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { key } from "../../src/terminology/key.js";

export const read = (file) => JSON.parse(readFileSync(file, "utf8"));
export const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const locales = ["ja", "en", "zh-Hans", "zh-Hant"];

function sources(rules, data) {
  return read("config/terminology/sources.json")
    .filter(([id]) => id === "project" || data[id])
    .map(([id, publisher, title, url, license, licenseUrl, changes, version, file]) => {
      const doc = data.files?.[file];
      const revisions = id === "wikidata" && data.wikidata.map((x) => x.ref + "@" + x.revision).join(",");
      return {
        id,
        publisher,
        title,
        url,
        license,
        licenseUrl,
        changes,
        version: version || revisions || rules.version,
        retrieved:
          doc?.retrieved ??
          (revisions ? data.files["Q86.json"].retrieved : rules.version.slice(0, 10).replaceAll(".", "-")),
        checksum: doc?.sha256 ?? hash(data[id] ?? rules),
        ...(doc ? { download: doc.url } : {}),
      };
    });
}

export function build(rules = read("config/terminology/everyday.json"), data = {}) {
  const concepts = new Map();
  const refs = new Map();
  const review = [];
  const links = [];
  const external = ["mondo", "symp", "mesh", "nando", "wikidata"];
  const notices = new Map(data.mhlw?.map((n) => [n.number, n]));
  const counts = { project: rules.concepts.length };
  if (data.files) {
    assert(notices.size && notices.size === data.mhlw.length);
    counts.mhlw = notices.size;
    for (const src of external) assert(data[src]?.length, "missing " + src);
  }
  function create(id, kind) {
    assert(!concepts.has(id) && /^[a-zA-Z0-9-]+$/.test(id), "duplicate or malformed " + id);
    const item = { id, kind, names: [], externalIds: [], parents: [], xrefs: [] };
    concepts.set(id, item);
    return item;
  }
  function add(item, text, locale, type, source) {
    assert(text?.trim() && !text.includes("\0"), "invalid name");
    const name = { text, locale, type, source };
    if (
      !item.names.some(
        (n) => n.text === text && n.source === source && n.locale === locale && n.type === type,
      )
    )
      item.names.push(name);
  }
  const requireKind = (id, kind) => assert.equal(concepts.get(id)?.kind, kind, "invalid reference " + id);
  assert(rules.version && rules.status === "original" && rules.basis && rules.concepts.length);
  const authored = new Map();
  for (const c of rules.concepts) {
    const item = create(c.id, c.kind);
    assert(!c.retired && new Set(c.aliases).size === c.aliases.length, "retired or duplicate alias");
    for (const lang of locales) add(item, c[lang], lang, "preferred", "project");
    if (c.reading) add(item, c.reading, "ja", "reading", "project");
    for (const text of c.aliases)
      add(item, text, /^[\x00-\x7f]+$/.test(text) ? "en" : "ja", "alias", "project");
    for (const n of item.names) {
      const k = c.kind + ":" + key(n.text);
      assert(!authored.has(k) || authored.get(k) === c.id, "conflicting alias " + k);
      authored.set(k, c.id);
    }
    for (const ref of c.exact) {
      assert(!refs.has(ref) && !(ref in (data.retired ?? {})), "retired or conflicting mapping " + ref);
      refs.set(ref, c.id);
    }
  }
  const pairs = new Set();
  for (const [s, body] of Object.entries(rules.combinations)) {
    requireKind(s, "symptom");
    for (const b of body.split(" ")) {
      requireKind("b-" + b, "bodyPart");
      assert(!pairs.has(s + b));
      pairs.add(s + b);
    }
  }
  const expressions = new Set();
  for (const f of rules.fixed) {
    assert(pairs.has(f.symptomId + f.bodyPartId.slice(2)), "invalid pair");
    for (const text of [f.ja, ...f.aliases]) {
      assert(!expressions.has(key(text)), "duplicate expression");
      expressions.add(key(text));
    }
  }
  for (const a of rules.ambiguous) for (const id of a.options) assert(concepts.has(id));
  for (const set of rules.sets) for (const id of set.parts) requireKind(id, "bodyPart");
  for (const edge of rules.crosswalk) {
    assert(["exact", "broader", "narrower", "related", "unverified"].includes(edge.relation));
    assert(concepts.has(edge.from) && concepts.has(edge.to));
  }
  const tree = new Map();
  const pending = [];
  for (const src of external) {
    if (!data[src]) continue;
    counts[src] = 0;
    for (const r of data[src]) {
      let id = refs.get(r.ref);
      if (src === "wikidata") {
        id = refs.get(r.target);
        assert(id, "missing target " + r.target);
      }
      if (src === "nando" && r.exact.length) {
        if (r.exact.length === 1 && refs.has(r.exact[0])) id = refs.get(r.exact[0]);
        else review.push({ id: r.ref, candidates: r.exact });
      }
      if (id && r.kind && concepts.get(id).kind !== r.kind) {
        review.push({ id: r.ref, conflict: r.kind });
        continue;
      }
      const item = id ? concepts.get(id) : create(r.ref.replace(":", "-"), r.kind);
      refs.set(r.ref, item.id);
      item.externalIds.push(r.ref);
      for (const [lang, label] of Object.entries(r.labels)) {
        if (lang === "ja-Hira") add(item, label, "ja", "reading", src);
        if (locales.includes(lang)) add(item, label, lang, "preferred", src);
      }
      for (const [lang, names] of Object.entries(r.aliases ?? {})) {
        for (const text of names) add(item, text, lang, src === "wikidata" ? "unverified" : "exact", src);
      }
      assert(item.names.length, "no names " + r.ref);
      item.xrefs.push(...(r.xrefs ?? []));
      for (const path of r.trees ?? []) tree.set(path, item.id);
      pending.push([item, r]);
      counts[src]++;
      if (r.number) {
        const notice = notices.get(r.number);
        // Only the explicitly numbered scope with the same official name, never children.
        if (
          notice &&
          key(notice.officialName).replaceAll(" ", "") === key(r.labels.ja ?? "").replaceAll(" ", "")
        )
          links.push([item.id, notice]);
        else if (notice) review.push({ id: r.ref, number: r.number });
      }
    }
  }
  if (data.files) {
    for (const c of rules.concepts)
      for (const ref of c.exact) {
        assert(concepts.get(c.id).externalIds.includes(ref), "missing mapped ID " + ref);
      }
    assert(links.some(([id, n]) => id === "d-parkinson" && n.number === 6));
  }
  for (const [item, r] of pending) {
    const parents = [
      ...(r.parents ?? []).map((x) => refs.get(x)),
      ...(r.trees ?? []).filter((x) => x.includes(".")).map((x) => tree.get(x.slice(0, x.lastIndexOf(".")))),
    ];
    item.parents = [...new Set([...item.parents, ...parents.filter((x) => x && x !== item.id)])];
  }
  const names = {},
    kinds = {},
    keys = [],
    snapshot = {};
  let readings = 0;
  for (const c of concepts.values()) {
    snapshot[c.id] = hash(c);
    kinds[c.kind] = (kinds[c.kind] ?? 0) + 1;
    if (c.kind === "disease" && c.names.some((x) => x.type === "reading")) readings++;
    const rank = new Map();
    function index(text, priority) {
      rank.set(text, Math.min(rank.get(text) ?? 99, priority));
    }
    for (const n of c.names) {
      names[n.locale] = (names[n.locale] ?? 0) + 1;
      const k = key(n.text);
      if (!k || k.length > 200) continue;
      index(k, n.type === "unverified" ? 4 : n.type !== "preferred" ? 2 : n.source === "project" ? 0 : 1);
      // Word and CJK suffixes use the same B-tree, with lower priority.
      for (const m of k.matchAll(/[\s-]+(?=[a-z])|(?=[\p{Script=Han}\p{Script=Hiragana}])/gu)) {
        const offset = m.index + m[0].length;
        if (offset && offset < 24) index(k.slice(offset), 5);
      }
    }
    for (const [text, priority] of rank) keys.push([text, priority, c.id]);
  }
  const matched = new Set(links.map(([, n]) => n.number));
  const missing = [...notices.keys()].filter((n) => !matched.has(n));
  const stats = {
    counts,
    kinds,
    names,
    readings,
    keys: keys.length,
    pairs: pairs.size,
    notices: notices.size,
    matched: matched.size,
    missing,
  };
  const ledger = sources(rules, data);
  const version = hash([ledger, snapshot, links, keys]).slice(0, 16);
  return { version, ledger, concepts, rules, notices, links, keys, stats, snapshot, review };
}
