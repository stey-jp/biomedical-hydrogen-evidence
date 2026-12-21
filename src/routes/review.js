import { jsonBody } from "../utils/json-body.js";
import { sha256 } from "../utils/hash.js";
import { correctedLayout } from "../services/navi-explanation.js";
import { listNaviCandidates, decideNavi } from "../services/navi-review.js";
import { ValidationError } from "../utils/validation.js";
import {
  createReviewSession,
  expiredReviewSessionCookie,
  reviewSessionCookie,
  validReviewSecret,
  verifyAdminToken,
  verifyReviewSession,
} from "../review/auth.js";
import { createReviewRepository, reviewHints } from "../repositories/review.js";
import { createReviewColloquialService, ReviewColloquialError } from "../services/review-colloquial.js";
import { createReviewTranslationService, ReviewTranslationError } from "../services/review-translations.js";
import { createDeepLClient } from "../translation/deepl.js";
import { errorResponse, jsonResponse } from "../utils/responses.js";

const decisions = new Set(["include", "exclude", "duplicate", "needs_review"]);
const queueReviewStatuses = new Set(["pending", "needs_review", "include"]);
const maxBodyBytes = 12_000;

function securedJson(request, value, init = {}) {
  const headers = new Headers(init.headers);
  headers.set("referrer-policy", "no-referrer");
  return jsonResponse(request, value, { ...init, headers, cacheControl: "no-store" });
}

function securedError(request, status, code, message, details) {
  const response = errorResponse(request, status, code, message, details);
  const headers = new Headers(response.headers);
  headers.set("referrer-policy", "no-referrer");
  return new Response(response.body, { status: response.status, headers });
}

function csvCell(value) {
  let text = String(value ?? "");
  if (/^\s*[=+\-@]/u.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

const reviewColumns = [
  "candidate_key", "decision", "reason", "reviewer", "reviewed_at",
  "screening_hint", "title", "doi", "pmid", "pmcid",
];
const bookmarkColumns = [
  "bookmarked_at", "reviewer", "candidate_key", "review_status", "screening_hint",
  "title", "translated_title", "publication_year", "journal", "doi", "pmid", "pmcid", "source_url",
];

function csvResponse(rows, columns, filename) {
  const body = [
    columns.map(csvCell).join(","),
    ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(",")),
  ].join("\r\n") + "\r\n";
  return new Response(body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  });
}

function sameOrigin(request) {
  return request.headers.get("origin") === new URL(request.url).origin;
}

function cleanText(value, field, maxLength) {
  if (typeof value !== "string") throw new TypeError(`${field} is required`);
  const text = value.trim();
  if (!text || text.length > maxLength) throw new RangeError(`${field} must contain 1–${maxLength} characters`);
  return text;
}

function screeningHint(value) {
  return reviewHints.includes(value) ? value : "likely_biomedical";
}

function queueLimit(value) {
  const parsed = Number(value ?? 20);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 40 ? parsed : 20;
}

function queueReviewStatus(value) {
  return queueReviewStatuses.has(value) ? value : "pending";
}

function parseJsonArray(value) {
  try {
    const result = JSON.parse(value ?? "[]");
    return Array.isArray(result) ? result : [];
  } catch {
    return [];
  }
}

function candidateView(row) {
  const journalMetricValue = row.journal_metric_value == null ? null : Number(row.journal_metric_value);
  return {
    candidateKey: row.candidate_key,
    title: row.title,
    titleJa: row.translated_title ?? null,
    doi: row.doi,
    pmid: row.pmid,
    pmcid: row.pmcid,
    publicationYear: row.publication_year,
    publicationDate: row.publication_date,
    journal: row.journal,
    journalMetric: Number.isFinite(journalMetricValue) ? {
      type: row.journal_metric_type,
      value: journalMetricValue,
      year: Number(row.journal_metric_year),
      source: row.journal_metric_source,
      sourceUrl: row.journal_metric_source_url,
      refreshedAt: row.journal_metric_refreshed_at,
    } : null,
    publisher: row.publisher,
    authors: parseJsonArray(row.authors_json),
    language: row.language,
    sourceUrl: row.source_url,
    screeningHint: row.screening_hint,
    screeningReasons: parseJsonArray(row.screening_reasons_json),
    reviewStatus: row.review_status,
    reviewReason: row.review_reason,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    bookmarkedAt: row.bookmarked_at ?? null,
  };
}

function progressView(rows) {
  const counts = Object.fromEntries([
    "pending", "include", "exclude", "duplicate", "needs_review",
  ].map((status) => [status, 0]));
  rows.forEach((row) => {
    if (row.review_status in counts) counts[row.review_status] = Number(row.count);
  });
  return { ...counts, total: Object.values(counts).reduce((sum, count) => sum + count, 0) };
}

function reviewerView(row) {
  return {
    reviewer: row.reviewer,
    reviewCount: Number(row.review_count),
    lastReviewedAt: row.last_reviewed_at,
  };
}

function snapshot(row) {
  return JSON.stringify({
    candidateKey: row.candidate_key,
    title: row.title,
    doi: row.doi,
    pmid: row.pmid,
    pmcid: row.pmcid,
    publicationYear: row.publication_year,
    publicationDate: row.publication_date,
    journal: row.journal,
    journalMetric: row.journal_metric_value == null ? null : {
      type: row.journal_metric_type,
      value: Number(row.journal_metric_value),
      year: Number(row.journal_metric_year),
      source: row.journal_metric_source,
    },
    publisher: row.publisher,
    authors: parseJsonArray(row.authors_json),
    language: row.language,
    sourceUrl: row.source_url,
    screeningHint: row.screening_hint,
    screeningReasons: parseJsonArray(row.screening_reasons_json),
  });
}

function sessionInfo(env) {
  return { authenticated: true, ...(env.NAVI_ENABLED === "true" && { navi: true, staging: env.STAGING === "true" }) };
}

async function login(request, env, now) {
  const secret = env.REVIEW_ADMIN_TOKEN;
  if (!sameOrigin(request)) return securedError(request, 403, "invalid_origin", "Same-origin request required.");
  let body;
  try {
    body = await jsonBody(request, maxBodyBytes);
  } catch (error) {
    return securedError(request, 400, "invalid_request", error.message);
  }
  if (!await verifyAdminToken(body.token, secret)) {
    return securedError(request, 401, "invalid_credentials", "管理トークンが正しくありません。");
  }
  const session = await createReviewSession(secret, now);
  return securedJson(request, sessionInfo(env), {
    headers: { "set-cookie": reviewSessionCookie(session, request) },
  });
}

async function saveDecision(request, repository, options) {
  if (!sameOrigin(request)) return securedError(request, 403, "invalid_origin", "Same-origin request required.");
  let body;
  try {
    body = await jsonBody(request, maxBodyBytes);
    body.candidateKey = cleanText(body.candidateKey, "candidateKey", 240);
    body.reviewer = cleanText(body.reviewer, "reviewer", 200);
    body.reason = cleanText(body.reason, "reason", 2000);
    if (!decisions.has(body.decision)) throw new RangeError("decision is invalid");
  } catch (error) {
    return securedError(request, 400, "invalid_request", error.message);
  }

  const candidate = await repository.getCandidate(body.candidateKey);
  if (!candidate) return securedError(request, 404, "candidate_not_found", "Candidate not found.");

  if (body.decision === "duplicate") {
    try {
      body.duplicateOf = cleanText(body.duplicateOf, "duplicateOf", 240);
    } catch (error) {
      return securedError(request, 400, "invalid_request", error.message);
    }
    if (body.duplicateOf === body.candidateKey) {
      return securedError(request, 400, "invalid_duplicate", "A candidate cannot duplicate itself.");
    }
    const target = await repository.findDuplicateTarget(body.duplicateOf, body.candidateKey);
    if (!target) return securedError(request, 400, "invalid_duplicate", "Duplicate target was not found.");
    body.reason = `Duplicate of ${target.candidate_key}. ${body.reason}`;
    if (body.reason.length > 2000) {
      return securedError(request, 400, "invalid_request", "reason must contain 1–2000 characters");
    }
  }

  const reviewedAt = new Date(options.now()).toISOString();
  const timestamp = reviewedAt.replace(/[-:.TZ]/gu, "").slice(0, 14);
  const batchPublicId = `REVIEW-WEB-${timestamp}-${options.randomUUID()}`;
  await repository.recordDecision({
    candidateKey: body.candidateKey,
    decision: body.decision,
    reason: body.reason,
    reviewer: body.reviewer,
    reviewedAt,
    batchPublicId,
    sourceArtifactSha256: await sha256(snapshot(candidate)),
  });
  return securedJson(request, {
    saved: true,
    candidateKey: body.candidateKey,
    previousStatus: candidate.review_status,
    decision: body.decision,
    reviewedAt,
    reviewBatch: batchPublicId,
  });
}

function runInBackground(promise, executionContext) {
  const guarded = promise.catch((error) => {
    console.error("Bookmark title translation failed", error instanceof Error ? error.name : "unknown");
  });
  if (typeof executionContext?.waitUntil === "function") executionContext.waitUntil(guarded);
}

async function saveBookmark(request, repository, options) {
  if (!sameOrigin(request)) return securedError(request, 403, "invalid_origin", "Same-origin request required.");
  let body;
  try {
    body = await jsonBody(request, maxBodyBytes);
    body.candidateKey = cleanText(body.candidateKey, "candidateKey", 240);
    body.reviewer = cleanText(body.reviewer, "reviewer", 200);
    if (typeof body.bookmarked !== "boolean") throw new TypeError("bookmarked must be boolean");
  } catch (error) {
    return securedError(request, 400, "invalid_request", error.message);
  }
  if (!await repository.getCandidate(body.candidateKey)) {
    return securedError(request, 404, "candidate_not_found", "Candidate not found.");
  }
  const createdAt = new Date(options.now()).toISOString();
  await repository.setBookmark({
    candidateKey: body.candidateKey,
    reviewer: body.reviewer,
    bookmarked: body.bookmarked,
    createdAt,
  });
  if (body.bookmarked && typeof options.executionContext?.waitUntil === "function") {
    runInBackground(
      options.titleTranslationService.translateTitles([body.candidateKey]),
      options.executionContext,
    );
  }
  return securedJson(request, {
    saved: true,
    candidateKey: body.candidateKey,
    reviewer: body.reviewer,
    bookmarked: body.bookmarked,
    bookmarkedAt: body.bookmarked ? createdAt : null,
  });
}

function translationService(env, repository, options, now) {
  return options.translationService ?? createReviewTranslationService({
    repository,
    deepLClient: createDeepLClient({
      apiKey: env.DEEPL_API_KEY,
      fetchImpl: options.fetchImpl,
    }),
    fetchImpl: options.fetchImpl,
    springerNatureApiKey: env.SPRINGER_NATURE_API_KEY,
    elsevierApiKey: env.ELSEVIER_API_KEY,
    openAlexApiKey: env.OPENALEX_API_KEY,
    now,
  });
}

function colloquialService(env, repository, options, now) {
  return options.colloquialService ?? createReviewColloquialService({
    repository,
    openAIApiKey: env.OPENAI_REVIEW_API_KEY,
    openAIModel: env.OPENAI_REVIEW_MODEL || "gpt-5.6-luna",
    fetchImpl: options.fetchImpl,
    springerNatureApiKey: env.SPRINGER_NATURE_API_KEY,
    elsevierApiKey: env.ELSEVIER_API_KEY,
    openAlexApiKey: env.OPENALEX_API_KEY,
    now,
  });
}

function translationErrorResponse(request, error) {
  if (error instanceof ReviewTranslationError) {
    return securedError(request, error.status, error.code, error.message);
  }
  throw error;
}

function checkedCandidateKeys(values, limit) {
  if (!Array.isArray(values) || !values.length || values.length > limit) {
    throw new RangeError(`candidateKeys must contain 1–${limit} items`);
  }
  const keys = values.map(key => cleanText(key, "candidateKey", 240));
  if (new Set(keys).size !== keys.length) throw new RangeError("candidateKeys must be unique");
  return keys;
}

async function translateTitles(request, service) {
  if (!sameOrigin(request)) return securedError(request, 403, "invalid_origin", "Same-origin request required.");
  let candidateKeys;
  try {
    candidateKeys = checkedCandidateKeys((await jsonBody(request, maxBodyBytes)).candidateKeys, 20);
  } catch (error) {
    return securedError(request, 400, "invalid_request", error.message);
  }
  try {
    return securedJson(request, { data: await service.translateTitles(candidateKeys) });
  } catch (error) {
    return translationErrorResponse(request, error);
  }
}

async function translateAbstract(request, service) {
  if (!sameOrigin(request)) return securedError(request, 403, "invalid_origin", "Same-origin request required.");
  let candidateKey;
  try {
    candidateKey = cleanText((await jsonBody(request, maxBodyBytes)).candidateKey, "candidateKey", 240);
  } catch (error) {
    return securedError(request, 400, "invalid_request", error.message);
  }
  try {
    return securedJson(request, { data: await service.translateAbstract(candidateKey) });
  } catch (error) {
    return translationErrorResponse(request, error);
  }
}

async function generateColloquialTranslations(request, service) {
  if (!sameOrigin(request)) return securedError(request, 403, "invalid_origin", "Same-origin request required.");
  let input;
  try {
    const body = await jsonBody(request, maxBodyBytes);
    input = {
      candidateKeys: checkedCandidateKeys(body.candidateKeys, 10),
      reviewer: cleanText(body.reviewer, "reviewer", 200),
      level: cleanText(body.level, "level", 20),
    };
  } catch (error) {
    return securedError(request, 400, "invalid_request", error.message);
  }
  try {
    return securedJson(request, { data: await service.generate(input) });
  } catch (error) {
    if (error instanceof ReviewColloquialError) {
      return securedError(request, error.status, error.code, error.message);
    }
    throw error;
  }
}

export async function handleReview(request, env, options = {}) {
  const secret = env.REVIEW_ADMIN_TOKEN;
  if (!validReviewSecret(secret)) {
    return securedError(request, 503, "review_disabled", "Review access is not configured.");
  }
  const url = new URL(request.url);
  const now = options.now ?? Date.now;
  const repository = options.repository ?? createReviewRepository(env.DB);
  const randomUUID = options.randomUUID ?? (() => crypto.randomUUID());

  if (url.pathname === "/api/review/v1/session" && request.method === "POST") {
    return login(request, env, now());
  }
  if (url.pathname === "/api/review/v1/session" && request.method === "DELETE") {
    if (!sameOrigin(request)) return securedError(request, 403, "invalid_origin", "Same-origin request required.");
    return securedJson(request, { authenticated: false }, {
      headers: { "set-cookie": expiredReviewSessionCookie(request) },
    });
  }

  if (!await verifyReviewSession(request, secret, now())) {
    return securedError(request, 401, "authentication_required", "Review login is required.");
  }
  if (url.pathname === "/api/review/v1/session" && request.method === "GET") {
    return securedJson(request, sessionInfo(env));
  }
  if (env.NAVI_ENABLED === "true" && url.pathname.startsWith("/api/review/v1/navi/")) {
    try {
      const art = /^\/api\/review\/v1\/navi\/explanations\/(NAV-[a-f0-9]{24})(\/image)?$/.exec(url.pathname);
      if (env.STAGING === "true" && art) {
        const db = env.DB;
        const id = art[1];
        if (request.method === "GET") {
          if (art[2]) {
            const row = await db.prepare("SELECT illustration FROM navi_explanations WHERE public_id=? AND revision=?")
              .bind(id,url.searchParams.get("revision")).first();
            if (row?.illustration) return new Response(new Uint8Array(row.illustration),{headers:{
              "Content-Type":"image/webp","Cache-Control":"private,no-store","Cross-Origin-Resource-Policy":"same-origin",
              "X-Content-Type-Options":"nosniff"
            }});
            return securedError(request,404,"not_found","画像がありません。");
          }
          const row = await db.prepare(`SELECT state,revision,body,report,attempt,updated_at,
            updated_at < datetime('now','-20 minutes') AS stale FROM navi_explanations WHERE public_id=?`).bind(id).first();
          return securedJson(request,row ? {...row,body:JSON.parse(row.body),report:JSON.parse(row.report)} : {state:"none"});
        }
        if (request.method === "POST" && !art[2]) {
          if (!sameOrigin(request)) return securedError(request,403,"invalid_origin","Same-origin request required.");
          const input = await jsonBody(request,maxBodyBytes);
          if (input.confirm !== true || !Number.isInteger(input.attempt)) throw new ValidationError("操作を確認してください。");
          let result;
          if (input.action === "approve" && typeof input.reviewer === "string" && input.reviewer.trim() &&
              input.reviewer.length <= 100 && typeof input.revision === "string") {
            result = await db.prepare(`UPDATE navi_explanations SET state='approved',reviewer=?,approved_at=CURRENT_TIMESTAMP
              WHERE public_id=? AND state='review' AND revision=? AND attempt=? RETURNING state`)
              .bind(input.reviewer.trim(),id,input.revision,input.attempt).first();
          } else if (input.action === "adjust") {
            const geometry = correctedLayout(input.art);
            if (!geometry) throw new ValidationError("6場面の座標を確認してください。");
            result = await db.prepare(`UPDATE navi_explanations SET state='queued',attempt=attempt+1,updated_at=CURRENT_TIMESTAMP,
              revision=NULL,body=json_set(body,'$.layout',json(?)),report=json_set(report,'$.keepSummary',?)
              WHERE public_id=? AND attempt=? AND revision=?
              AND state IN ('review','blocked','failed') AND illustration IS NOT NULL RETURNING state`)
              .bind(JSON.stringify(geometry),input.rewrite === true ? 0 : 1,id,input.attempt,input.revision || "").first();
          } else if (input.action === "regenerate") {
            result = await db.prepare(`UPDATE navi_explanations SET state='queued',attempt=attempt+1,updated_at=CURRENT_TIMESTAMP,
              revision=NULL,body=NULL,illustration=NULL,report=NULL WHERE public_id=? AND attempt=? AND
              (state IN ('review','blocked','failed') OR (state='running' AND updated_at < datetime('now','-20 minutes')))
              RETURNING state`).bind(id,input.attempt).first();
          }
          return result ? securedJson(request,result) : securedError(request,409,"revision_changed","最新の状態を確認してください。");
        }
      }
      if (request.method === "GET" && url.pathname === "/api/review/v1/navi/candidates") {
        return securedJson(request, await listNaviCandidates(env.DB, url.searchParams));
      }
      if (request.method === "POST" && ["/api/review/v1/navi/preview", "/api/review/v1/navi/decision"].includes(url.pathname)) {
        if (!sameOrigin(request)) return securedError(request, 403, "invalid_origin", "Same-origin request required.");
        const input = await jsonBody(request, maxBodyBytes);
        const result = await decideNavi(env.DB, input, url.pathname.endsWith("/decision"), url.origin);
        if (!result) return securedError(request, 409, "revision_changed", "掲載状態か内容が変わりました。一覧から再確認してください。");
        return securedJson(request, result);
      }
    } catch (error) {
      if (error instanceof ValidationError) return securedError(request, 400, "invalid_request", error.message);
      if (error instanceof SyntaxError || error instanceof RangeError || error instanceof TypeError) {
        return securedError(request, 400, "invalid_request", "入力内容を確認してください。");
      }
      throw error;
    }
    return securedError(request, 404, "not_found", "Route not found.");
  }
  if (url.pathname === "/api/review/v1/queue" && request.method === "GET") {
    const hint = screeningHint(url.searchParams.get("screeningHint"));
    const reviewStatus = queueReviewStatus(url.searchParams.get("reviewStatus"));
    const rows = await repository.getQueue({
      screeningHint: hint,
      reviewStatus,
      limit: queueLimit(url.searchParams.get("limit")),
    });
    return securedJson(request, { data: rows.map(candidateView), screeningHint: hint, reviewStatus });
  }
  if (url.pathname === "/api/review/v1/progress" && request.method === "GET") {
    const hint = screeningHint(url.searchParams.get("screeningHint"));
    return securedJson(request, {
      data: progressView(await repository.getProgress(hint)),
      screeningHint: hint,
    });
  }
  if (url.pathname === "/api/review/v1/reviewers" && request.method === "GET") {
    return securedJson(request, { data: (await repository.getReviewers()).map(reviewerView) });
  }
  if (url.pathname === "/api/review/v1/export" && request.method === "GET") {
    const hint = screeningHint(url.searchParams.get("screeningHint"));
    return csvResponse(await repository.getCompletedReviews(hint), reviewColumns, `candidate-review.${hint}.csv`);
  }
  if (url.pathname === "/api/review/v1/bookmarks" && request.method === "GET") {
    let reviewer;
    try {
      reviewer = cleanText(url.searchParams.get("reviewer"), "reviewer", 200);
    } catch (error) {
      return securedError(request, 400, "invalid_request", error.message);
    }
    return securedJson(request, { data: (await repository.getBookmarks(reviewer)).map(candidateView), reviewer });
  }
  if (url.pathname === "/api/review/v1/bookmarks/export" && request.method === "GET") {
    let reviewer;
    try {
      reviewer = cleanText(url.searchParams.get("reviewer"), "reviewer", 200);
    } catch (error) {
      return securedError(request, 400, "invalid_request", error.message);
    }
    return csvResponse(await repository.getBookmarksForExport(reviewer), bookmarkColumns, "candidate-bookmarks.csv");
  }
  if (url.pathname === "/api/review/v1/bookmarks" && request.method === "POST") {
    return saveBookmark(request, repository, {
      now,
      executionContext: options.executionContext,
      titleTranslationService: translationService(env, repository, options, now),
    });
  }
  if (url.pathname === "/api/review/v1/translations/titles" && request.method === "POST") {
    return translateTitles(request, translationService(env, repository, options, now));
  }
  if (url.pathname === "/api/review/v1/translations/abstract" && request.method === "POST") {
    return translateAbstract(request, translationService(env, repository, options, now));
  }
  if (url.pathname === "/api/review/v1/colloquial-translations" && request.method === "POST") {
    return generateColloquialTranslations(request, colloquialService(env, repository, options, now));
  }
  if (url.pathname === "/api/review/v1/duplicates" && request.method === "GET") {
    const candidateKey = url.searchParams.get("candidateKey")?.trim();
    if (!candidateKey || candidateKey.length > 240) {
      return securedError(request, 400, "invalid_request", "candidateKey is required.");
    }
    const query = url.searchParams.get("q")?.trim();
    const rows = query
      ? [await repository.findDuplicateTarget(query, candidateKey)].filter(Boolean)
      : await repository.getDuplicateSuggestions(candidateKey);
    return securedJson(request, { data: rows.map(candidateView) });
  }
  if (url.pathname === "/api/review/v1/decisions" && request.method === "POST") {
    return saveDecision(request, repository, { now, randomUUID });
  }
  return securedError(request, 404, "not_found", "Review route not found.");
}
