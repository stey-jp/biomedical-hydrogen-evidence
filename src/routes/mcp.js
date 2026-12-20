import { id, input as termsInput, locale, search, Conflict } from "../terminology/schema.js";
import { ValidationError, NotFoundError } from "../utils/validation.js";
import { readBody } from "../utils/json-body.js";
import { errorResponse } from "../utils/responses.js";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import { createStudyService } from "../services/studies.js";
import { getBiomedicalHydrogenStudy, mcpResult, searchBiomedicalHydrogenEvidence } from "./mcp-tools.js";

const SEARCH_DESCRIPTION = `Search structured biomedical evidence about molecular hydrogen (H₂), including molecular hydrogen, H2/H₂, hydrogen inhalation, hydrogen-rich water, hydrogen gas interventions, and clinical, animal, or in-vitro research. This tool is not for hydrogen energy, green hydrogen, fuel cells, hydrogen production, hydrogen storage, or industrial hydrogen. It reads stored D1 evidence and never invokes an LLM.`;

const searchInput = search.extend({ limit: z.number().int().min(1).max(10).default(5) });
const detailInput = z.strictObject({ publicId: id });
const termInput = z.strictObject({ id, locale: locale.optional() });
const emptyInput = z.strictObject({});
const schemas = new Map([
  ["search_biomedical_hydrogen_evidence", searchInput],
  ["get_biomedical_hydrogen_study", detailInput],
  ["suggest_medical_terms", termsInput],
  ["normalize_medical_terms", termsInput],
  ["get_medical_term", termInput],
  ["get_terminology_sources", emptyInput],
]);

export function createBiomedicalHydrogenMcpServer(service) {
  const server = new McpServer({
    name: "biomedical-hydrogen-evidence",
    version: "1.0.0",
  });

  server.registerTool(
    "search_biomedical_hydrogen_evidence",
    {
      description: SEARCH_DESCRIPTION,
      inputSchema: searchInput,
      annotations: { readOnlyHint: true },
    },
    safeTool((args) => searchBiomedicalHydrogenEvidence(service, args)),
  );

  for (const [name, description, schema, run] of [
    [
      "suggest_medical_terms",
      "Suggest up to six terms or combinations.",
      termsInput,
      (args) => service.suggest(args),
    ],
    [
      "normalize_medical_terms",
      "Interpret conditions without diagnosing.",
      termsInput,
      (args) => service.normalize(args),
    ],
    [
      "get_medical_term",
      "Read one public concept.",
      termInput,
      (args) => service.terminology(args.id, args.locale),
    ],
    ["get_terminology_sources", "List sources and terms of use.", emptyInput, () => service.sources()],
  ]) {
    server.registerTool(
      name,
      { description, inputSchema: schema, annotations: { readOnlyHint: true } },
      safeTool(run),
    );
  }

  server.registerTool(
    "get_biomedical_hydrogen_study",
    {
      description:
        "Get one molecular-hydrogen biomedical study by stable public ID, including bibliography, design, population, interventions, outcomes, safety, provenance, and verification. Reads stored D1 data only and never invokes an LLM.",
      inputSchema: detailInput,
      annotations: { readOnlyHint: true },
    },
    safeTool((input) => getBiomedicalHydrogenStudy(service, input)),
  );

  return server;
}

function safeTool(run) {
  return async (args) => {
    try {
      return mcpResult(await run(args));
    } catch (err) {
      const code =
        err instanceof Conflict || err instanceof NotFoundError
          ? err.code
          : err instanceof ValidationError
            ? "invalid_request"
            : "unavailable";
      return { ...mcpResult({ error: { code } }), isError: true };
    }
  };
}

export async function handleMcp(request, env, ctx) {
  if (request.method === "POST") {
    try {
      const body = await readBody(request);
      if (Array.isArray(body)) throw new ValidationError();
      // SDK validation diagnostics may quote caller-provided keys. Reject before dispatch.
      if (
        body?.method === "tools/call" &&
        !schemas.get(body.params?.name)?.safeParse(body.params?.arguments ?? {}).success
      ) {
        throw new ValidationError();
      }
      request = new Request(request, { body: JSON.stringify(body) });
    } catch {
      return errorResponse(request, 400, "invalid_request", "Invalid request.");
    }
  }
  const handler = createMcpHandler(() => createBiomedicalHydrogenMcpServer(createStudyService(env.DB)), {
    route: "/mcp",
    corsOptions: false,
    legacy: "reject",
    responseMode: "auto",
  });
  const response = await handler(request, env, ctx);
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  return new Response(response.body, { status: response.status, headers });
}
