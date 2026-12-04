import { getSupabaseConfig, isConfigured } from "./config.js";

let memoizedClientPromise = null;
let memoizedKey = "";

export function isSupabaseConfigured(config = getSupabaseConfig()) {
  return isConfigured(config);
}

// Detects a persisted supabase-js auth session in browser storage without
// loading the SDK. Default storage keys follow `sb-<project-ref>-auth-token`.
export function hasStoredSupabaseSession(storage = globalThis.localStorage) {
  if (!storage) {
    return false;
  }
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.startsWith("sb-") && key.endsWith("-auth-token")) {
        if (storage.getItem(key)) {
          return true;
        }
      }
    }
    return false;
  } catch {
    // Storage blocked (e.g. strict privacy mode) — err on the side of loading.
    return true;
  }
}

// Detects a web OAuth redirect (?code= for PKCE or #access_token= for implicit)
// so returning logins initialize the client immediately on page load.
export function hasAuthCallbackInUrl(loc = globalThis.location) {
  if (!loc) {
    return false;
  }
  try {
    const search = String(loc.search || "");
    const hash = String(loc.hash || "");
    if (search) {
      const params = new URLSearchParams(search);
      if (params.has("code") || params.has("error_description")) {
        return true;
      }
    }
    if (hash) {
      const fragment = hash.startsWith("#") ? hash.slice(1) : hash;
      const params = new URLSearchParams(fragment);
      if (params.has("access_token") || params.has("refresh_token") || params.has("error_description")) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function resetSupabaseClientCache() {
  memoizedClientPromise = null;
  memoizedKey = "";
}

export async function getSupabaseClient({
  config = getSupabaseConfig(),
  loadSdk = () => import("@supabase/supabase-js")
} = {}) {
  if (!isConfigured(config)) {
    return null;
  }

  const cacheKey = `${config.url}::${config.anonKey}`;
  if (memoizedClientPromise && memoizedKey === cacheKey) {
    return memoizedClientPromise;
  }

  memoizedKey = cacheKey;
  memoizedClientPromise = Promise.resolve()
    .then(() => loadSdk())
    .then(({ createClient }) => createClient(config.url, config.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        // Explicit so native (Capacitor) OAuth deep-link handling can rely on
        // the ?code= exchange flow rather than the implicit #access_token
        // fragment. This is also the supabase-js v2 default.
        flowType: "pkce"
      }
    }))
    .catch(error => {
      if (memoizedKey === cacheKey) {
        memoizedClientPromise = null;
        memoizedKey = "";
      }
      throw error;
    });

  return memoizedClientPromise;
}
