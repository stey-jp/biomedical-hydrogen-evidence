export function createRateLimiter(binding) {
  return {
    async check(key) {
      if (!binding || typeof binding.limit !== "function") {
        return { allowed: true, source: "local-fallback" };
      }
      const result = await binding.limit({ key });
      return { allowed: Boolean(result.success), source: "cloudflare-binding" };
    },
  };
}

// None of the public routes authenticates a bearer token. Bucket by the edge
// address, independently of any caller-supplied credentials or proxy headers.
export function rateLimitKey(request, scope) {
  return scope + ":anonymous:" + (request.headers.get("cf-connecting-ip") ?? "local");
}

export function rateLimitedResponse(request, scope) {
  return new Response(JSON.stringify({
    error: {
      code: "rate_limit_exceeded",
      message: `Too many ${scope} requests. Retry after 60 seconds.`,
    },
  }), {
    status: 429,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "retry-after": "60",
      "x-content-type-options": "nosniff",
    },
  });
}
