import test from "node:test";
import assert from "node:assert/strict";
import { createRateLimiter, rateLimitKey, rateLimitedResponse } from "../src/utils/rate-limit.js";

test("rate limiter adapter has a local allow fallback", async () => {
  assert.deepEqual(await createRateLimiter(undefined).check("test"), {
    allowed: true,
    source: "local-fallback",
  });
});

test("rate limiter adapter exposes binding rejection", async () => {
  const limiter = createRateLimiter({ async limit() { return { success: false }; } });
  assert.equal((await limiter.check("test")).allowed, false);
  const response = rateLimitedResponse(new Request("https://example.test"), "api");
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "60");
});

test("only the edge address and route scope identify a rate-limit bucket", () => {
  const headers = { "cf-connecting-ip": "192.0.2.1" };
  const key = (scope, extra) => rateLimitKey(new Request("https://example.test", {
    headers: { ...headers, ...extra },
  }), scope);
  for (const scope of ["api", "review", "mcp"]) {
    assert.equal(key(scope), scope + ":anonymous:192.0.2.1");
    assert.equal(key(scope, { authorization: "Bearer test-only", "x-real-ip": "192.0.2.2" }), key(scope));
  }
});
