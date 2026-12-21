import { dictionary } from "../terminology/store.js";
import { approvedConditions, interpret, labelFor, symptomLabels } from "../terminology/interpret.js";
import { authorInput, Conflict, input, naviSearch, parse, search } from "../terminology/schema.js";
import { jsonBody } from "../utils/json-body.js";
import { NotFoundError, ValidationError } from "../utils/validation.js";
import { errorResponse, jsonResponse } from "../utils/responses.js";
import { search as activeCards } from "./navi.js";

const kinds = new Map([
  ["diseases", "disease"], ["symptoms", "symptom"], ["body-parts", "bodyPart"], ["rare-diseases", "rare"],
]);

async function authors(db, { query = "", limit = 20 }) {
  const { results } = await db.prepare(`SELECT json_extract(a.value,'$.value') AS publicId,
    min(json_extract(a.value,'$.label')) AS name,count(DISTINCT p.public_id) AS studyCount
    FROM navi_publications p, json_each(p.card,'$.authors') a
    WHERE instr(lower(json_extract(a.value,'$.label')),lower(?))>0
    GROUP BY publicId ORDER BY name,publicId LIMIT ?`).bind(query.trim(), limit).all();
  return { data: results, limit };
}

async function searchPage(db, dict, data, navi) {
  const params = new Map(Object.entries(data));
  if (data.cursor) {
    const match = /^([a-f0-9]{16})\.([a-zA-Z0-9]{44})$/u.exec(data.cursor);
    if (!match) throw new ValidationError("Invalid cursor");
    if (match[1] !== dict.version) throw new Conflict("cursor_expired");
    const key = atob(match[2]);
    if (!/^\d{4}:NAV-[a-f0-9]{24}$/u.test(key)) throw new ValidationError("Invalid cursor");
    params.set("cursor", key.replace(":", "_"));
  }
  const parsed = await interpret(dict, data.keywordOnly ? { ...data, query: "" } : data);
  params.set("query", data.keywordOnly ? data.query : parsed.remainingQuery);
  params.set("administrationRoute", parsed.administrationRoute);
  const { groups } = parsed;
  const structured = groups.length > 0 || data.rareDiseaseOnly;
  let conditions, index;
  const notices = t => dict.records.get(t.diseaseId)?.designations ?? [];
  if (structured || !navi) {
    const { results } = await db.prepare(`SELECT DISTINCT json_extract(card,'$.condition.value') AS value
      FROM navi_publications WHERE json_extract(card,'$.condition.value') IS NOT NULL`).all();
    index = await approvedConditions(dict, results.map(row => row.value));
    if (structured) {
      conditions = [];
      for (const [value, term] of index) {
        if (data.rareDiseaseOnly && !notices(term).length) continue;
        const matches = t => Object.entries(t).every(([field, id]) => term[field] === id);
        if (groups.every(g => g.mode === "any" ? g.terms.some(matches) : g.terms.every(matches))) conditions.push(value);
      }
    }
  }
  // All filters, including medical terms, apply to the current approval set before LIMIT.
  const page = await activeCards(db, params, { conditions, illustrations: navi });
  if (page.nextCursor) page.nextCursor = dict.version + "." + btoa(page.nextCursor.replace("_", ":"));
  const requested = groups.flatMap(g => g.terms);
  const relaxations = [];
  if (requested.some(t => t.side)) relaxations.push("omitSide");
  if (requested.some(t => t.symptomId && t.bodyPartId)) relaxations.push("omitBodyPart");
  // Legacy approvals have only one condition, no exhaustive terminology assessments.
  const known = structured && [...index.values()].some(term =>
    (data.rareDiseaseOnly && term.diseaseId) || requested.some(t => Object.keys(t).every(field => term[field])));
  const coverage = page.preparing ? "unavailable" : !structured ? "complete" : known ? "partial" : "unavailable";
  if (coverage !== "complete") relaxations.push("keywordSearch");
  const meta = { ...dict.meta, coverage, corpusState: page.preparing ? "empty" : "ready", relaxations };
  if (navi && !page.preparing && coverage === "unavailable" && requested.some(t => t.symptomId)
      && ![...index.values()].some(t => t.symptomId)) {
    meta.unindexedSymptoms = symptomLabels(dict, requested);
  }
  if (navi) return { ...page, meta };
  const summaries = page.data.map(card => {
    const term = index.get(card.condition?.value);
    return {
      ...card, authors: card.authors.map(a => a.label), studyDesign: card.studyDesign ?? null,
      speciesType: card.speciesType ?? "other",
      matches: term ? [{ term, label: labelFor(term, dict.records, dict.language, dict.rules), designations: notices(term) }] : [],
    };
  });
  return { data: summaries, pagination: { limit: data.limit ?? 10, nextCursor: page.nextCursor }, meta };
}

export async function handleTerminology(request, db, terms) {
  const url = new URL(request.url);
  const path = url.pathname.slice("/api/v1/".length);
  const post = request.method === "POST";
  const detail = /^terminology\/([A-Za-z0-9][A-Za-z0-9._-]{0,79})$/.exec(path);
  if (post ? !["suggest", "normalize", "search", "authors", "navi/search"].includes(path)
    : !["GET", "HEAD"].includes(request.method) || !(detail || kinds.has(path) || path === "meta/sources")) return null;
  const reply = result => jsonResponse(request, result, {
    cacheControl: "no-store", headers: { "x-robots-tag": "noindex, nofollow", "x-api-purpose": "first-party-read-only" },
  });
  try {
    if (post) {
      if (url.search) throw new ValidationError("Use only the JSON body");
      let body;
      try {
        body = await jsonBody(request, 16384);
      } catch (error) {
        return errorResponse(request, error instanceof RangeError ? 413 : 400, "invalid_request", "Expected JSON up to 16 KiB.");
      }
      if (path === "authors") return reply(await authors(db, parse(authorInput, body)));
      const navi = path === "navi/search";
      const data = parse(navi ? naviSearch : path === "search" ? search : input, body);
      const dict = await dictionary(terms, data.locale);
      if (navi || path === "search") return reply(await searchPage(db, dict, data, navi));
      return reply(await interpret(dict, data, path === "suggest"));
    }
    const params = Object.fromEntries(url.searchParams);
    const allowed = detail ? ["locale"] : kinds.has(path) ? ["locale", "cursor", "limit"] : [];
    if (Object.keys(params).length !== url.searchParams.size || Object.keys(params).some(k => !allowed.includes(k)))
      throw new ValidationError("Invalid parameters");
    const dict = await dictionary(terms, params.locale);
    if (detail) return reply(await dict.detail(detail[1]));
    return reply(kinds.has(path) ? await dict.list(kinds.get(path), params) : dict.sources());
  } catch (error) {
    if (error instanceof ValidationError) return errorResponse(request, 400, "invalid_request", error.message);
    if (error instanceof Conflict) return errorResponse(request, 409, error.code, error.message);
    if (error instanceof NotFoundError) return errorResponse(request, 404, error.code, error.message);
    return errorResponse(request, 503, "unavailable", "Service temporarily unavailable.");
  }
}
