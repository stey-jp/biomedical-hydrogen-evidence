import { validateSearchInput } from "../services/studies.js";
import { ValidationError, optionalBoolean } from "../utils/validation.js";
import { errorResponse, jsonResponse } from "../utils/responses.js";
import { searchInput } from "./api.js";

function reply(request, data) {
  return jsonResponse(request, data, { cacheControl: "no-store", headers: { "x-robots-tag": "noindex, nofollow" } });
}

export async function search(db, params, { conditions, illustrations = false } = {}) {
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
  if (conditions) add("json_extract(card,'$.condition.value') IN (SELECT value FROM json_each(?))", JSON.stringify(conditions));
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
  if (cursor) add("(publication_year,p.public_id)<(?,?)", Number(cursor[1]), cursor[2]);

  // The general terminology search shares the filters but never reads explanations.
  const select = illustrations
    ? `SELECT p.card,e.body,e.revision FROM navi_publications p
       LEFT JOIN navi_explanations e ON e.event_id=p.event_id AND e.state='approved'`
    : "SELECT p.card FROM navi_publications p";
  const page = db.prepare(select + " WHERE " + clauses.join(" AND ")
    + " ORDER BY publication_year DESC,p.public_id DESC LIMIT ?").bind(...values, filters.limit + 1);
  const [rows, count] = await db.batch([page, db.prepare("SELECT EXISTS(SELECT 1 FROM navi_publications) AS available")]);
  const data = rows.results.slice(0, filters.limit).map(row => {
    const card = JSON.parse(row.card);
    if (row.body) {
      const { layout, summary } = JSON.parse(row.body);
      card.illustration = {
        revision: row.revision, width: layout.width, height: layout.height,
        hero: layout.art.hero, title: summary.title, overview: summary.overview,
      };
    }
    return card;
  });
  const last = data.at(-1);
  return {
    data, preparing: !count.results[0].available,
    nextCursor: rows.results.length > filters.limit ? last.publicationYear + "_" + last.publicId : null,
  };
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
    if (request.method !== "GET") return errorResponse(request, 405, "method_not_allowed", "Read only.");
    if (path === "search") return reply(request, await search(db, url.searchParams, { illustrations: true }));
    if (path === "meta/filters") return reply(request, await suggestions(db));
    const match = path.match(/^studies\/(NAV-[a-f0-9]{24})$/u);
    if (match) {
      const row = await db.prepare(`SELECT p.card,e.body,e.revision FROM navi_publications p
        LEFT JOIN navi_explanations e ON e.event_id=p.event_id AND e.state='approved'
        WHERE p.public_id=?`).bind(match[1]).first();
      if (row) return reply(request, { data: JSON.parse(row.card),
        ...(row.body && { explanation: { ...JSON.parse(row.body), approved:true, revision: row.revision } }) });
    }
    const art = path.match(/^illustrations\/(NAV-[a-f0-9]{24})\/([a-f0-9-]{36})\.webp$/u);
    if (art) {
      const row = await db.prepare(`SELECT e.illustration FROM navi_explanations e
        JOIN navi_publications p ON p.event_id=e.event_id
        WHERE p.public_id=? AND e.revision=? AND e.state='approved'`).bind(art[1],art[2]).first();
      if (row) return new Response(new Uint8Array(row.illustration), {headers:{
        "Content-Type":"image/webp","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",
        "X-Robots-Tag":"noindex, nofollow"
      }});
    }
    return errorResponse(request, 404, "not_found", "Not found.");
  } catch (error) {
    if (error instanceof ValidationError) return errorResponse(request, 400, "invalid_request", error.message);
    throw error;
  }
}
