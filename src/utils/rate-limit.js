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

export function rateLimitKey(request, scope) {
  // Public clients are unauthenticated. Caller-chosen headers cannot create buckets.
  return scope + ":anonymous:" + (request.headers.get("cf-connecting-ip") ?? "shared");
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
