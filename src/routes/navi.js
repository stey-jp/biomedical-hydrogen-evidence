import { validateSearchInput } from "../services/studies.js";
import { ValidationError, optionalBoolean } from "../utils/validation.js";
import { errorResponse, jsonResponse } from "../utils/responses.js";
import { jsonBody } from "../utils/json-body.js";
import { searchInput } from "./api.js";

function reply(request, data) {
  return jsonResponse(request, data, { cacheControl: "no-store", headers: { "x-robots-tag": "noindex, nofollow" } });
}

async function search(db, params) {
  const input = searchInput(params);
  // Cursor uses the stable public ID. Never expose a candidate row number.
  const cursor = input.cursor?.match(/^(\d{4})_(NAV-[a-f0-9]{24})$/u);
  if (input.cursor && !cursor) throw new ValidationError("Invalid cursor");
  const filters = validateSearchInput({ ...input, cursor: null });
  const clauses = ["1=1"];
  const values = [];
  function add(clause, ...args) {
    clauses.push(clause);
    values.push(...args);
  }
  if (filters.normalizedQuery.ftsQuery) {
    add("candidate_id IN (SELECT rowid FROM navi_search WHERE navi_search MATCH ?)", filters.normalizedQuery.ftsQuery);
  }
  if (filters.yearFrom) add("publication_year>=?", filters.yearFrom);
  if (filters.yearTo) add("publication_year<=?", filters.yearTo);
  if (filters.speciesType) add("json_extract(card,'$.speciesType')=?", filters.speciesType);
  if (filters.studyDesign) add("json_extract(card,'$.studyDesign')=?", filters.studyDesign);
  if (filters.condition) add("json_extract(card,'$.condition.value')=?", filters.condition);
  if (filters.administrationRoute) add("EXISTS (SELECT 1 FROM json_each(card,'$.administrationRoutes') WHERE value=?)", filters.administrationRoute);
  if (filters.authorId) add("EXISTS (SELECT 1 FROM json_each(card,'$.authors') WHERE json_extract(value,'$.value')=?)", filters.authorId);
  if (optionalBoolean(params.get("freeFullText"), "freeFullText")) add("json_extract(card,'$.freeFullText')=1");
  if (optionalBoolean(params.get("hasAbstract"), "hasAbstract")) add("json_extract(card,'$.hasAbstract')=1");
  if (filters.humanVerifiedOnly) add("json_extract(card,'$.verificationStatus')='human_verified'");
  if (cursor) add("(publication_year,public_id)<(?,?)", Number(cursor[1]), cursor[2]);

  const page = db.prepare("SELECT card FROM navi_publications WHERE " + clauses.join(" AND ")
    + " ORDER BY publication_year DESC,public_id DESC LIMIT ?").bind(...values, filters.limit + 1);
  const [rows, count] = await db.batch([page, db.prepare("SELECT EXISTS(SELECT 1 FROM navi_publications) AS available")]);
  const data = rows.results.slice(0, filters.limit).map(row => JSON.parse(row.card));
  const last = data.at(-1);
  return {
    data, preparing: !count.results[0].available,
    nextCursor: rows.results.length > filters.limit ? last.publicationYear + "_" + last.publicId : null,
  };
}

// First 16 hex digits of the SHA-256 of the staging search dictionary (src/search/normalize.js).
// Keep GET clients on their original cursors. The site uses versioned JSON POSTs.
const dictionaryVersion = "20ab8caba30c0aa5";
const searchTypes = {
  query: "string", locale: "string", speciesType: "string", studyDesign: "string",
  administrationRoute: "string", condition: "string", authorId: "string", cursor: "string",
  yearFrom: "number", yearTo: "number", limit: "number",
  humanVerifiedOnly: "boolean", freeFullText: "boolean", hasAbstract: "boolean",
};

async function searchPost(request, db) {
  let body;
  try {
    body = await jsonBody(request, 4096);
  } catch (error) {
    const status = error instanceof RangeError ? 413 : 400;
    return errorResponse(request, status, "invalid_request", "Expected a JSON object up to 4096 bytes.");
  }
  const params = new Map(Object.entries(body));
  for (const [name, value] of params) {
    if (!Object.hasOwn(searchTypes, name) || typeof value !== searchTypes[name] ||
        (typeof value === "string" && (!value.trim() || /\p{Cc}/u.test(value)))) {
      throw new ValidationError("Invalid search parameter");
    }
  }
  if (params.has("locale") && params.get("locale") !== "ja") throw new ValidationError("Invalid locale");
  if (params.has("cursor")) {
    const match = /^([a-f0-9]{16})[.]([a-zA-Z0-9]{44})$/u.exec(params.get("cursor"));
    if (!match) throw new ValidationError("Invalid cursor");
    if (match[1] !== dictionaryVersion) return errorResponse(request, 409, "stale_cursor", "Restart the search.");
    const key = atob(match[2]);
    if (!/^\d{4}:NAV-[a-f0-9]{24}$/u.test(key)) throw new ValidationError("Invalid cursor");
    params.set("cursor", key.replace(":", "_"));
  }
  const page = await search(db, params);
  if (page.nextCursor) page.nextCursor = dictionaryVersion + "." + btoa(page.nextCursor.replace("_", ":"));
  return reply(request, { ...page, meta: { dictionaryVersion } });
}

async function suggestions(db) {
  const [authors, conditions] = await db.batch([
    db.prepare(`SELECT DISTINCT json_extract(a.value,'$.value') AS value,json_extract(a.value,'$.label') AS label
      FROM navi_publications p, json_each(p.card,'$.authors') a ORDER BY label`),
    db.prepare(`SELECT json_extract(card,'$.condition.value') AS value,min(json_extract(card,'$.condition.label')) AS label
      FROM navi_publications WHERE json_extract(card,'$.condition.value') IS NOT NULL GROUP BY value ORDER BY label`),
  ]);
  return { naviApproved: true, authors: authors.results, conditions: conditions.results };
}

export async function handleNavi(request, db) {
  const url = new URL(request.url);
  const path = url.pathname.slice("/api/v1/navi/".length);
  try {
    if (request.method === "POST" && path === "search") {
      if (url.search) throw new ValidationError("Use only the JSON body");
      return await searchPost(request, db);
    }
    if (request.method !== "GET") return errorResponse(request, 405, "method_not_allowed", "Read only.");
    if (path === "search") return reply(request, await search(db, url.searchParams));
    if (path === "meta/filters") return reply(request, await suggestions(db));
    const match = path.match(/^studies\/(NAV-[a-f0-9]{24})$/u);
    if (match) {
      const row = await db.prepare("SELECT card FROM navi_publications WHERE public_id=?").bind(match[1]).first();
      if (row) return reply(request, { data: JSON.parse(row.card) });
    }
    return errorResponse(request, 404, "not_found", "Not found.");
  } catch (error) {
    if (error instanceof ValidationError) return errorResponse(request, 400, "invalid_request", error.message);
    throw error;
  }
}
