import { key } from "./key.js";
import { Conflict, groups as groupSchema, parse } from "./schema.js";
import { termIds } from "./store.js";
import { conditionAlias } from "../search/normalize.js";

const group = (...terms) => ({ mode: terms.length > 1 ? "any" : "all", terms });
const single = (c) => ({ [c.kind + "Id"]: c.id });
const identity = (t) => [...termIds(t), t.side].join("/");
const signature = (g) => g.mode + ":" + g.terms.map(identity).join(",");
const routes = new Map([
  ["水素吸入", "inhalation"],
  ["水素風呂", "bath"],
  ["水素水", "hydrogen_rich_water"],
  ["hydrogen inhalation", "inhalation"],
  ["h2 inhalation", "inhalation"],
  ["hydrogen-rich water", "hydrogen_rich_water"],
]);

// Track offsets against the input, including surrogate pairs and NFKC expansions.
function fragments(raw, route) {
  const pieces = [];
  const push = (start, end) => {
    const text = raw.slice(start, end);
    const clean = text.trim();
    if (!clean) return;
    start += text.indexOf(clean);
    pieces.push({ text: clean, range: { start, end: start + clean.length } });
  };
  let offset = 0;
  for (const m of raw.matchAll(
    /水素吸入|水素風呂|水素水|\b(?:hydrogen inhalation|h[2₂] inhalation|hydrogen-rich water)\b|[+＋、,。]|(?<![\p{L}\p{N}])(?:分子状水素|水素|[HhＨｈ][2２₂])(?![\p{L}\p{N}])/giu,
  )) {
    const found = routes.get(key(m[0]));
    if (found && route && found !== route) throw new Conflict("route_conflict");
    if (found) route = found;
    push(offset, m.index);
    offset = m.index + m[0].length;
    if (found && /^[との]/.test(raw.slice(offset))) offset++;
  }
  push(offset, raw.length);
  return { pieces, route: route ?? null };
}

function vocabulary(dict) {
  const items = new Map();
  for (const c of dict.rules.concepts) {
    const names = [c.ja, c.en, c["zh-Hans"], c["zh-Hant"], c.reading, ...c.aliases].filter(Boolean);
    items.set(c.id, { ...c, label: c[dict.language], forms: names.map(key), designations: [] });
  }
  for (const c of dict.records.values()) {
    const names = c.names.filter((n) => n.type !== "unverified");
    items.set(c.id, {
      ...c,
      forms: names.map((n) => key(n.text)),
      suggestOnly: c.names.filter((n) => n.type === "unverified").map((n) => key(n.text)),
    });
  }
  // Expand only affirmative forms of known words, never strip arbitrary verb endings.
  for (const c of items.values()) {
    if (c.id === "b-finger") c.forms.push("手の指");
    if (c.kind !== "symptom") continue;
    if (c.id === "s-fatigue") {
      c.forms.push("疲労", "疲れ", "体がだるい", "身体がだるい");
    }
    for (const word of new Set(c.forms)) {
      if (word === "しびれ" || word === "痺れ") {
        for (const suffix of ["る", "た", "てる", "ている", "ます", "ています", "てます", "がある", "があります", "がする", "がします"])
          c.forms.push(word + suffix);
      } else if (word === "むくむ") {
        c.forms.push("むくんだ", "むくんでいる", "むくんでいます", "むくみます");
      } else if (word.endsWith("い")) c.forms.push(word + "です");
    }
  }
  return items;
}

export function labelFor(t, items, lang, rules) {
  const s = items.get(t.symptomId)?.label,
    b = items.get(t.bodyPartId)?.label;
  if (t.diseaseId) return items.get(t.diseaseId)?.label;
  const fixed = rules.fixed.find((f) => identity(f) === identity({ ...t, side: undefined }));
  let prefix = "";
  if (t.side) prefix = lang === "en" ? t.side + " " : rules.sides[t.side][0];
  if (lang === "ja" && t.side === "bilateral" && ["b-hand", "b-foot"].includes(t.bodyPartId)) prefix = "両";
  if (!s || !b) return prefix + (s || b);
  if (lang === "ja") return prefix + (fixed?.ja ?? (t.bodyPartId === "b-foot" ? "足" : b) + "の" + s);
  return prefix + b + (lang === "en" ? " " : "") + s;
}

export function symptomLabels(dict, terms) {
  const items = vocabulary(dict);
  return [...new Set(terms.filter(t => t.symptomId).map(t => labelFor(t, items, dict.language, dict.rules)))];
}

function grammar(dict, items) {
  const { rules } = dict;
  const lexicon = new Map();
  for (const c of items.values())
    for (const word of c.forms) {
      if (!lexicon.has(word)) lexicon.set(word, new Map());
      lexicon.get(word).set(c.id, c);
    }
  const sideForms = Object.entries(rules.sides)
    .flatMap(([side, forms]) => forms.map((x) => [key(x), side]))
    .sort((a, b) => b[0].length - a[0].length);
  const fixed = new Map(
    rules.fixed.flatMap((f) =>
      [f.ja, ...f.aliases].map((x) => [key(x), { bodyPartId: f.bodyPartId, symptomId: f.symptomId }]),
    ),
  );
  const connectors = rules.connectors.map(key).sort((a, b) => b.length - a.length);
  const permitted = (s, b) => rules.combinations[s]?.split(" ").includes(b.slice(2));
  function splitSide(text) {
    for (const [form, side] of sideForms)
      if (text.startsWith(form) && !/^[a-z]/.test(text.slice(form.length))) {
        return [text.slice(form.length).trimStart(), side];
      }
    return [text, undefined];
  }
  const options = (text) => [...(lexicon.get(text)?.values() ?? [])];
  const ambiguous = (text) => rules.ambiguous.find((a) => a.forms.some((x) => key(x) === text));
  function* splits(rest) {
    for (let i = rest.length - 1; i > 0; i--) {
      const left = rest.slice(0, i).trim();
      const set = rules.sets.find((a) => a.forms.map(key).includes(left));
      const first = options(left).filter((c) => c.kind !== "disease");
      if (!first.length && !set) continue;
      let right = rest.slice(i).trim();
      const join = connectors.find((x) => right.startsWith(x));
      if (join) right = right.slice(join.length).trim();
      const parts = set?.parts ?? first.filter((c) => c.kind === "bodyPart").map((c) => c.id);
      yield { first, parts, right };
    }
  }
  function resolve(text, allowSuffix = true) {
    const forced = ambiguous(text);
    if (forced) return { choices: forced.options.map((id) => group(single(items.get(id)))) };
    const [rest, side] = splitSide(text);
    const lateral = (t) => (side ? { ...t, side } : t);
    if (fixed.has(rest)) return { value: group(lateral(fixed.get(rest))) };
    // Protect whole disease names and idioms before decomposing anatomy.
    const exact = options(text);
    if (exact.length) {
      const choices = exact.map((c) => group(single(c)));
      return choices.length === 1 ? { value: choices[0] } : { choices };
    }
    if (allowSuffix && text.endsWith("症状") && text.length > 2) {
      const base = resolve(text.slice(0, -2).trim(), false);
      if (base?.value?.terms.every(t => t.symptomId)) return base;
    }
    if (side) {
      const specific = options(rest).filter((c) => c.kind !== "disease");
      if (specific.length === 1) return { value: group(lateral(single(specific[0]))) };
    }
    for (const { first, parts, right } of splits(rest)) {
      const [last, otherSide] = splitSide(right);
      if (side && otherSide && side !== otherSide) continue;
      const second = options(last);
      const tricky = ambiguous(last);
      if (tricky && parts.length) {
        const choices = tricky.options
          .filter((s) => permitted(s, parts[0]))
          .map((symptomId) => group(lateral({ symptomId, bodyPartId: parts[0] })));
        if (choices.length) return { choices };
      }
      for (const c of second) {
        const symptomId = c.kind === "symptom" ? c.id : first.find((x) => x.kind === "symptom")?.id;
        const bodies = c.kind === "bodyPart" ? [c.id] : parts;
        if (!symptomId || !bodies.length || !bodies.every((b) => permitted(symptomId, b))) continue;
        const terms = bodies.map((bodyPartId) => ({
          symptomId,
          bodyPartId,
          ...(side || otherSide ? { side: side || otherSide } : {}),
        }));
        return { value: group(...terms) };
      }
    }
    return null;
  }
  // Completion never turns a partial input into a search condition.
  function completeSymptoms(prefix) {
    for (const { parts, right } of splits(prefix)) {
      if (!parts.length) continue;
      const matches = Object.keys(rules.combinations).filter(id =>
        parts.every(part => permitted(id, part)) && items.get(id).forms.some(word => word.startsWith(right)));
      if (matches.length) return matches.map(id => parts.map(bodyPartId => ({ symptomId: id, bodyPartId })));
    }
    return [];
  }
  return { resolve, splitSide, permitted, completeSymptoms };
}

function analyze(pieces, selected, grammar) {
  const groups = [...selected],
    remaining = [],
    ambiguities = [],
    ranges = [];
  for (const piece of pieces) {
    const tokens = [...piece.text.matchAll(/\S+/gu)];
    for (let i = 0; i < tokens.length;) {
      let hit;
      for (let end = i === 0 ? tokens.length : Math.min(tokens.length, i + 8); end > i; end--) {
        const from = tokens[i].index,
          to = tokens[end - 1].index + tokens[end - 1][0].length;
        const text = piece.text.slice(from, to);
        const result = grammar.resolve(key(text));
        if (!result) continue;
        hit = { ...result, text, range: { start: piece.range.start + from, end: piece.range.start + to } };
        ranges.push(hit);
        if (hit.value && !groups.some((g) => signature(g) === signature(hit.value))) groups.push(hit.value);
        if (hit.choices) {
          ambiguities.push({ text, options: hit.choices });
          remaining.push(text);
        }
        i = end;
        break;
      }
      if (!hit) {
        const token = tokens[i++];
        const chunks = token[0].split("と");
        const parsed = chunks.map((x) => grammar.resolve(key(x))?.value);
        if (chunks.length > 1 && parsed.every(Boolean)) {
          let start = piece.range.start + token.index;
          parsed.forEach((value, j) => {
            const end = start + chunks[j].length;
            ranges.push({ value, range: { start, end } });
            if (!groups.some((g) => signature(g) === signature(value))) groups.push(value);
            start = end + 1;
          });
        } else remaining.push(token[0]);
      }
    }
  }
  parse(groupSchema, groups);
  return { groups, remainingQuery: remaining.join(" "), ambiguities, ranges };
}

function suggestions(dict, items, grammar, piece, hits, selected) {
  const list = new Map();
  const lang = dict.language;
  const label = (t) => labelFor(t, items, lang, dict.rules);
  const [prefix, side] = grammar.splitSide(key(piece.text));
  const latest = hits.at(-1);
  function offer(g, rank, range = piece.range, alias, display) {
    const t = g.terms[0],
      c = items.get(termIds(t)[0]);
    const combination = g.terms.length > 1 || (t.bodyPartId && t.symptomId);
    const candidate = {
      kind: combination ? "combination" : c.kind,
      label: display ?? g.terms.map(label).join(lang === "ja" ? " または " : " / "),
      group: g,
      replaceRange: range,
    };
    if (alias && key(candidate.label) !== alias) candidate.alias = alias;
    if (c.designations.length) candidate.designations = c.designations;
    const edit = selected.findIndex(
      (x) =>
        x.terms.length === 1 &&
        !x.terms[0].diseaseId &&
        ((x.terms[0].bodyPartId && x.terms[0].bodyPartId === t.bodyPartId) ||
          (x.terms[0].symptomId && x.terms[0].symptomId === t.symptomId)),
    );
    if (edit >= 0) {
      if (signature(g) === signature(selected[edit])) return;
      candidate.replaceGroupIndex = edit;
      rank -= 8;
    }
    const k = signature(g);
    if (!list.has(k) || list.get(k).rank > rank) list.set(k, { rank, candidate });
  }
  if (latest && latest.range.end === piece.range.end) {
    for (const g of latest.choices ?? [latest.value]) offer(g, -4, latest.range);
    const t = latest.value?.terms[0];
    if (t?.bodyPartId === "b-foot" && t.symptomId && grammar.permitted(t.symptomId, "b-limb")) {
      offer(group({ ...t, bodyPartId: "b-limb" }), 2, latest.range);
    }
  }
  const isSelected = (id) => selected.some((g) => g.terms.some((t) => termIds(t).includes(id)));
  if (prefix === "症状" && !side) {
    for (const c of dict.rules.concepts)
      if (c.kind === "symptom" && !isSelected(c.id)) offer(group(single(c)), -2);
    return [...list.values()].slice(0, 6).map(x => x.candidate);
  }
  for (const terms of grammar.completeSymptoms(prefix)) {
    offer(group(...terms.map(t => side ? { ...t, side } : t)), 0);
  }
  const canonical = conditionAlias(prefix);
  if (canonical && !side && !grammar.resolve(prefix)) {
    const value = grammar.resolve(canonical)?.value;
    if (value?.terms.length === 1 && !isSelected(termIds(value.terms[0])[0]))
      offer(value, -2, piece.range, prefix, lang === "ja" ? piece.text : undefined);
  }
  const matched = new Set();
  for (const c of items.values()) {
    if (side && c.kind === "disease") continue;
    const forms = [...c.forms, ...(c.suggestOnly ?? [])];
    const alias = forms.find((w) => w.startsWith(prefix));
    if (!prefix || (!alias && !forms.some((w) => w.includes(prefix)))) continue;
    const preferred = c.names?.some((n) => n.type === "preferred" && key(n.text).startsWith(prefix));
    const rank = forms.includes(prefix)
      ? 0
      : preferred || key(c.label).startsWith(prefix)
        ? 1
        : alias
          ? 2
          : 6;
    if (rank <= 2) matched.add(c.id);
    offer(group({ ...single(c), ...(side ? { side } : {}) }), rank, piece.range, alias);
  }
  for (const [symptomId, parts] of Object.entries(dict.rules.combinations)) {
    for (const part of parts.split(" ")) {
      const bodyPartId = "b-" + part;
      const selectedTerm = selected
        .flatMap((g) => g.terms)
        .find((t) => t.symptomId === symptomId || t.bodyPartId === bodyPartId);
      const appliedSide = side ?? selectedTerm?.side;
      const term = { symptomId, bodyPartId, ...(appliedSide ? { side: appliedSide } : {}) };
      const b = items.get(bodyPartId);
      const direct = prefix && key(label({ ...term, side: undefined })).startsWith(prefix);
      const related = matched.has(symptomId) || matched.has(bodyPartId);
      if (!direct && !related && (prefix || !selectedTerm)) continue;
      if (!direct && !related && !isSelected(symptomId) && !isSelected(bodyPartId)) continue;
      const exactBody = b.forms.includes(prefix);
      const priority =
        direct && !matched.has(bodyPartId)
          ? 0
          : exactBody && ["s-numbness", "s-pain"].includes(symptomId)
            ? 1
            : matched.has("s-numbness") && ["b-hand", "b-foot"].includes(bodyPartId)
              ? 2
              : 4;
      offer(group(term), priority);
    }
  }
  if ((matched.has("s-numbness") || latest?.value?.terms[0]?.symptomId === "s-numbness") && !side) {
    for (const edge of dict.rules.crosswalk.filter(
      (x) => x.from === "s-numbness" && x.relation === "related",
    ))
      offer(group({ ...latest?.value?.terms[0], symptomId: edge.to }), 3);
  }
  return [...list.values()]
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 6)
    .map((x) => x.candidate);
}

export async function interpret(dict, input, suggest = false) {
  const raw = input.query ?? "",
    selected = input.groups ?? [];
  const { pieces, route } = fragments(raw, input.administrationRoute);
  let piece = pieces.at(-1) ?? { text: "", range: { start: raw.length, end: raw.length } };
  if (suggest && /\s/.test(piece.text)) {
    const last = piece.text.match(/\S+$/u)[0];
    piece = { text: last, range: { start: piece.range.end - last.length, end: piece.range.end } };
  }
  const prefix = suggest ? key(piece.text) : "";
  await dict.lookup(pieces.map((x) => x.text).join(" "), selected, prefix, conditionAlias(prefix));
  const items = vocabulary(dict);
  const rules = grammar(dict, items);
  const { ranges, ...result } = analyze(pieces, selected, rules);
  if (suggest && ranges.at(-1)?.range.end === piece.range.end) {
    const range = ranges.at(-1).range;
    piece = { text: raw.slice(range.start, range.end), range };
  }
  if (suggest) return { data: suggestions(dict, items, rules, piece, ranges, selected), ...dict.meta };
  return { ...result, administrationRoute: route, ...dict.meta };
}

// Match only one unambiguous term from the single approved condition field.
// Do not infer relationships from a title, a free-text hit or a user's query.
export async function approvedConditions(dict, values) {
  const keys = values.map((value) => key(value.replaceAll("_", " ")));
  await dict.loadConditions(keys);
  const rules = grammar(dict, vocabulary(dict));
  const index = new Map();
  for (const [i, text] of keys.entries()) {
    const group = rules.resolve(text)?.value;
    if (group?.terms.length === 1) index.set(values[i], group.terms[0]);
  }
  await dict.load([...index.values()].flatMap(termIds));
  return index;
}
