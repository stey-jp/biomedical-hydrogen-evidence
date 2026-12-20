import { authorInput, parse, Conflict } from "../terminology/schema.js";
import { readBody } from "../utils/json-body.js";
import { NotFoundError, ValidationError } from "../utils/validation.js";
import { errorResponse, jsonResponse } from "../utils/responses.js";

const API_NOTICE = {
  purpose: "First-party, read-only access for the official clients.",
  medicalDisclaimer:
    "A study report is not proof that a medical effect is established. This service does not provide medical advice.",
};

function decodedPathId(value, field = "publicId") {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new ValidationError(`${field} has invalid URL encoding`, field);
  }
}

function withApiHeaders(response) {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  headers.set("x-api-purpose", "first-party-read-only");
  return new Response(response.body, { status: response.status, headers });
}

export async function handleApi(request, service) {
  const url = new URL(request.url);
  const path = url.pathname.slice("/api/v1/".length);
  const post =
    request.method === "POST" && ["suggest", "normalize", "search", "authors", "navi/search"].includes(path);
  if (!post && request.method !== "GET" && request.method !== "HEAD") {
    return errorResponse(request, 405, "method_not_allowed", "The first-party API is read-only.");
  }

  try {
    let response;
    const kinds = new Map([
      ["diseases", "disease"],
      ["symptoms", "symptom"],
      ["body-parts", "bodyPart"],
      ["rare-diseases", "rare"],
    ]);
    if (path.startsWith("navi/")) {
      if (url.search) throw new ValidationError("Use a JSON body.");
      const id = /^navi\/studies\/(NAV-[a-f0-9]{24})$/.exec(path)?.[1];
      let page;
      if (post) page = await service.searchStudies(await readBody(request), true);
      else if (path === "navi/search") return errorResponse(request, 405, "method_not_allowed", "Use POST.");
      else if (path === "navi/meta/filters") page = await service.naviFilters();
      else if (id) page = await service.naviDetail(id);
      else throw new NotFoundError();
      return withApiHeaders(
        jsonResponse(request, page, { cacheControl: "no-store", headers: { "x-robots-tag": "noindex" } }),
      );
    }
    if (post) {
      if (url.search) throw new ValidationError("Use a JSON body.");
      const body = await readBody(request);
      const result =
        path === "authors"
          ? await service.listAuthors(parse(authorInput, body))
          : await service[path === "search" ? "searchStudies" : path](body);
      response = jsonResponse(request, { ...result, notice: API_NOTICE }, { cacheControl: "no-store" });
    } else if (["search", "normalize", "suggest"].includes(path)) {
      return errorResponse(request, 405, "method_not_allowed", "Use POST.");
    } else if (kinds.has(path)) {
      response = jsonResponse(
        request,
        await service.listTerms(kinds.get(path), Object.fromEntries(url.searchParams)),
        { cacheControl: "no-store" },
      );
    } else if (path.startsWith("terminology/")) {
      response = jsonResponse(
        request,
        await service.terminology(decodedPathId(path.slice(12)), url.searchParams.get("locale") ?? "ja"),
        { cacheControl: "no-store" },
      );
    } else if (path === "meta/sources") {
      response = jsonResponse(request, await service.sources(), { cacheControl: "no-store" });
    } else if (url.pathname === "/api/v1/authors") {
      if ([...url.searchParams.keys()].some((k) => k !== "limit"))
        throw new ValidationError("Use POST for author search.");
      const result = await service.listAuthors({ limit: url.searchParams.get("limit") });
      response = jsonResponse(request, { ...result, notice: API_NOTICE });
    } else if (url.pathname === "/api/v1/meta/filters") {
      response = jsonResponse(request, { data: await service.getFilters(), notice: API_NOTICE });
    } else {
      const authorMatch = /^\/api\/v1\/authors\/([^/]+?)$/u.exec(url.pathname);
      if (authorMatch) {
        const data = await service.getAuthor(decodedPathId(authorMatch[1], "authorId"));
        response = jsonResponse(request, { data, notice: API_NOTICE });
        return withApiHeaders(response);
      }
      const match = /^\/api\/v1\/studies\/([^/]+?)(\/evidence)?$/u.exec(url.pathname);
      if (!match) return errorResponse(request, 404, "not_found", "API route not found.");
      const publicId = decodedPathId(match[1]);
      const data = match[2] ? await service.getEvidence(publicId) : await service.getStudy(publicId);
      response = jsonResponse(request, { data, notice: API_NOTICE });
    }
    return withApiHeaders(response);
  } catch (error) {
    if (error instanceof ValidationError) {
      return errorResponse(request, 400, "invalid_request", error.message, { field: error.field });
    }
    if (error instanceof NotFoundError) {
      return errorResponse(request, 404, error.code, error.message);
    }
    if (error instanceof Conflict) return errorResponse(request, 409, error.code, error.message);
    return errorResponse(request, 503, "unavailable", "Service temporarily unavailable.");
  }
}
