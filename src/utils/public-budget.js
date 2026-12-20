import { rateLimitKey, rateLimitedResponse } from "./rate-limit.js";
import { errorResponse } from "./responses.js";

// D1 serializes writes globally. The conditional UPDATE cannot pass twice for
// the last slot, even at different POPs. Use the database's UTC clock.
export const reserve = `INSERT INTO public_budget(scope,day,used) VALUES (?,date('now'),1)
  ON CONFLICT(scope) DO UPDATE SET day=excluded.day,
    used=CASE WHEN day=excluded.day THEN used+1 ELSE 1 END
  WHERE day<excluded.day OR (day=excluded.day AND used<?)
  RETURNING used`;

const exhausted = new WeakMap();

export async function guardPublic(request, env, scope) {
  const client = scope === "mcp" ? env.MCP_RATE_LIMITER : env.API_RATE_LIMITER;
  const cap = Number(env[scope.toUpperCase() + "_DAILY_LIMIT"]);
  const now = Date.now();
  try {
    if (!Number.isSafeInteger(cap) || cap < 0 || cap > 10000) throw new Error();
    if (!cap || exhausted.get(env.DB)?.[scope] > now) return rateLimitedResponse(request, scope);
    if (
      !(await client.limit({ key: rateLimitKey(request, scope) })).success ||
      !(await env.PUBLIC_RATE_LIMITER.limit({ key: "public" })).success
    ) {
      return rateLimitedResponse(request, scope);
    }
    const granted = await env.DB.prepare(reserve).bind(scope, cap).first();
    if (!granted) {
      // Only memoize denials. A cold isolate still consults the shared counter.
      const until = Math.min(now + 60000, (Math.floor(now / 86400000) + 1) * 86400000);
      exhausted.set(env.DB, { ...exhausted.get(env.DB), [scope]: until });
      return rateLimitedResponse(request, scope);
    }
    return null;
  } catch {
    return errorResponse(request, 503, "unavailable", "Service temporarily unavailable.");
  }
}
