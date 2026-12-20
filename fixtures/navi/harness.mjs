import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { handleRequest } from "../../src/index.js";
import { build, read } from "../../scripts/terminology/build.mjs";
import { stage, activate, validate, reindex } from "../../scripts/terminology/sql.mjs";

export const requests = read("fixtures/navi/requests.json");

export function testRelease() {
  const m = build();
  const notice = { number: 6, officialName: "パーキンソン病", validFrom: "2015-01-01", source: "test-only" };
  m.notices.set(6, notice);
  m.links.push(["d-parkinson", notice]);
  m.version = "0000000000000001";
  return m;
}

export function harness({ empty = false, release = testRelease() } = {}) {
  const sql = new DatabaseSync(":memory:");
  for (const file of readdirSync("migrations").sort()) sql.exec(readFileSync("migrations/" + file, "utf8"));
  sql.exec(readFileSync("fixtures/synthetic.sql", "utf8"));
  if (!empty) sql.exec(readFileSync("fixtures/navi/synthetic.sql", "utf8"));
  for (const stmt of stage(release)) sql.exec(stmt);
  sql.exec(reindex(release) + validate(release) + activate(release.version));
  if (!empty)
    sql.exec(`
    INSERT INTO terminology_assessments SELECT version,public_studies.id,updated_at,value FROM public_studies,dictionary_active,
      json_each('["side","pair","symptom","bodyPart","disease","rare"]');
    INSERT INTO study_terms SELECT version,id,updated_at,'d-dementia',NULL,NULL,NULL,'review','test-only','confirmed'
      FROM public_studies,dictionary_active WHERE id=907;
    INSERT INTO study_terms SELECT version,id,updated_at,'d-parkinson',NULL,NULL,NULL,'review','test-only','pending'
      FROM public_studies,dictionary_active WHERE id=905;`);
  sql.exec(
    "UPDATE studies SET updated_at='2026-01-01T00:00:00Z' WHERE id>=901; UPDATE publication_grants SET revision='2026-01-01T00:00:00Z'; UPDATE study_terms SET revision='2026-01-01T00:00:00Z'; UPDATE terminology_assessments SET revision='2026-01-01T00:00:00Z';",
  );
  const DB = {
    prepare(text) {
      const statement = sql.prepare(text);
      let args = [];
      return {
        bind(...values) {
          args = values;
          return this;
        },
        async run() {
          return statement.run(...args);
        },
        async first() {
          return statement.get(...args);
        },
        async all() {
          return { results: statement.all(...args) };
        },
      };
    },
  };
  const limiter = {
    async limit() {
      return { success: true };
    },
  };
  const env = {
    DB,
    API_RATE_LIMITER: limiter,
    MCP_RATE_LIMITER: limiter,
    PUBLIC_RATE_LIMITER: limiter,
    API_DAILY_LIMIT: "3000",
    MCP_DAILY_LIMIT: "500",
    HEALTH_DAILY_LIMIT: "500",
  };
  async function request(path, input, headers = {}) {
    const req = new Request(
      "http://localhost" + path,
      input === undefined
        ? {}
        : {
            method: "POST",
            body: JSON.stringify(input),
            headers: {
              host: "localhost",
              "content-type": "application/json",
              accept: "application/json, text/event-stream",
              ...headers,
            },
          },
    );
    const res = await handleRequest(req, env);
    const text = await res.text();
    const raw = text.startsWith("event:") ? text.split("data: ")[1].split("\n")[0] : text;
    return { status: res.status, headers: res.headers, body: JSON.parse(raw) };
  }
  return { request, env, sql };
}
