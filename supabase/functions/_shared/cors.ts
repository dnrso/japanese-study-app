const BASE_CORS_HEADERS = {
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Static fallback kept for callers/tests that don't pass a Request.
export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  ...BASE_CORS_HEADERS,
};

function readAllowedOrigins(rawOverride?: string): string[] {
  const raw = rawOverride ??
    (typeof Deno !== "undefined" ? Deno.env.get("ALLOWED_ORIGINS") ?? "" : "");
  return raw
    .split(",")
    .map((entry) => entry.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

// Builds per-request CORS headers. When ALLOWED_ORIGINS is configured (comma-
// separated origins, e.g. "https://dnrso.github.io,http://localhost:5173"),
// only listed origins receive Access-Control-Allow-Origin (+ Vary: Origin).
// When unset, falls back to "*" so local/unconfigured setups keep working.
export function getCorsHeaders(
  req?: Request,
  allowedOriginsOverride?: string,
): Record<string, string> {
  const allowed = readAllowedOrigins(allowedOriginsOverride);
  if (!allowed.length) {
    return corsHeaders;
  }

  const origin = (req?.headers?.get("Origin") ?? "").trim().replace(/\/+$/, "");
  if (origin && allowed.includes(origin)) {
    return {
      "Access-Control-Allow-Origin": origin,
      Vary: "Origin",
      ...BASE_CORS_HEADERS,
    };
  }

  return {
    Vary: "Origin",
    ...BASE_CORS_HEADERS,
  };
}
