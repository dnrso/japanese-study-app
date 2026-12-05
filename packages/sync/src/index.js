import {
  getSupabaseClient,
  hasAuthCallbackInUrl,
  hasStoredSupabaseSession,
  isSupabaseConfigured
} from "./client.js";
import {
  getSession as getSupabaseSession,
  onAuthChange as onSupabaseAuthChange,
  signInWithOAuth as signInWithSupabaseOAuth,
  exchangeCodeForSession as exchangeSupabaseCodeForSession,
  setSessionFromTokens as setSupabaseSessionFromTokens
} from "./auth.js";
import { pullSnapshot, pushSnapshot } from "./snapshot.js";
import { runSnapshotSync } from "./syncRun.js";

export { createSyncCoordinator, createSyncingStorage } from "./coordinator.js";
export {
  SNAPSHOT_CONFLICT_CODE,
  createSnapshotConflictError,
  isSnapshotConflictError,
  nextSnapshotUpdatedAt,
  pushSnapshot
} from "./snapshot.js";
export { canonicalSnapshotSignature, snapshotsEquivalent } from "./syncRun.js";
export {
  getSupabaseClient,
  hasAuthCallbackInUrl,
  hasStoredSupabaseSession,
  isSupabaseConfigured,
  resetSupabaseClientCache
} from "./client.js";

// Preserves subpath deployments (e.g. GitHub Pages `/japanese-study-app/`)
// while stripping stale query/hash parameters from the OAuth redirect target.
export function defaultWebRedirectTo(loc = globalThis.window?.location) {
  const origin = String(loc?.origin || "");
  if (!origin) {
    return "";
  }
  const pathname = String(loc?.pathname || "");
  return `${origin}${pathname}`;
}

async function readErrorResponseData(error) {
  const response = error?.context;
  if (!response || typeof response.json !== "function") {
    return null;
  }
  try {
    // The Response body can only be read once; `context` is a fresh
    // Response supplied by supabase-js specifically for this purpose, so
    // consuming it here is safe.
    return await response.clone().json();
  } catch {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }
}

export function createSupabaseSync({
  storage,
  mergeSnapshots,
  getClient = () => getSupabaseClient(),
  isEnabled: isEnabledOverride,
  shouldEagerLoadAuth = () => hasStoredSupabaseSession() || hasAuthCallbackInUrl()
}) {
  const isEnabled = typeof isEnabledOverride === "boolean"
    ? isEnabledOverride
    : isSupabaseConfigured();

  let resolvedClient = null;
  let clientPromise = null;
  const authListeners = new Set();
  let unsubscribeSupabaseAuth = null;

  function notifyAuthListeners(session) {
    authListeners.forEach(listener => listener(session));
  }

  function attachSupabaseAuth(client) {
    if (!client || unsubscribeSupabaseAuth || authListeners.size === 0) {
      return;
    }
    unsubscribeSupabaseAuth = onSupabaseAuthChange(client, session => {
      notifyAuthListeners(session);
    });
  }

  async function ensureClient() {
    if (!isEnabled) {
      return null;
    }
    if (resolvedClient) {
      attachSupabaseAuth(resolvedClient);
      return resolvedClient;
    }
    if (!clientPromise) {
      clientPromise = Promise.resolve()
        .then(() => getClient())
        .then(client => {
          resolvedClient = client || null;
          attachSupabaseAuth(resolvedClient);
          return resolvedClient;
        })
        .catch(error => {
          clientPromise = null;
          throw error;
        });
    }
    return clientPromise;
  }

  async function getSession() {
    if (!isEnabled) {
      return null;
    }
    const supabase = await ensureClient();
    if (!supabase) {
      return null;
    }
    return getSupabaseSession(supabase);
  }

  function onAuthChange(cb) {
    if (!isEnabled) {
      Promise.resolve().then(() => cb(null));
      return () => {};
    }

    authListeners.add(cb);

    if (resolvedClient) {
      attachSupabaseAuth(resolvedClient);
      void getSupabaseSession(resolvedClient).then(session => {
        if (authListeners.has(cb)) {
          cb(session);
        }
      });
    } else if (shouldEagerLoadAuth()) {
      void ensureClient().catch(error => {
        console.error("Supabase 클라이언트 로드 실패:", error);
        if (authListeners.has(cb)) {
          cb(null);
        }
      });
    } else {
      // Signed-out visitor with no stored session or OAuth callback: report
      // null immediately and defer downloading @supabase/supabase-js until the
      // user explicitly triggers login or a native auth callback arrives.
      Promise.resolve().then(() => {
        if (authListeners.has(cb)) {
          cb(null);
        }
      });
    }

    return () => {
      authListeners.delete(cb);
      if (authListeners.size === 0 && unsubscribeSupabaseAuth) {
        unsubscribeSupabaseAuth();
        unsubscribeSupabaseAuth = null;
      }
    };
  }

  async function syncNow() {
    if (!isEnabled) {
      return { skipped: true, reason: "disabled" };
    }

    try {
      const supabase = await ensureClient();
      if (!supabase) {
        return { skipped: true, reason: "disabled" };
      }
      const session = await getSupabaseSession(supabase);
      if (!session) {
        return { skipped: true, reason: "no-session" };
      }

      const userId = session.user.id;
      return await runSnapshotSync({
        storage,
        mergeSnapshots,
        pull: () => pullSnapshot(supabase, userId),
        push: (data, options) => pushSnapshot(supabase, userId, data, options)
      });
    } catch (error) {
      return { skipped: true, reason: "error", error };
    }
  }

  // `redirectTo` defaults to the current web origin + pathname so subpath
  // deployments (such as GitHub Pages `/japanese-study-app/`) return to the
  // app instead of the host root. Native (Capacitor) callers pass a
  // custom-scheme redirectTo and `skipBrowserRedirect: true` so the returned
  // `data.url` can be opened in the system browser (via @capacitor/browser)
  // instead of navigating the in-app WebView away from the app.
  async function signInWithGoogle({ redirectTo = defaultWebRedirectTo(), skipBrowserRedirect = false } = {}) {
    if (!isEnabled) {
      return { skipped: true, reason: "disabled" };
    }

    try {
      const supabase = await ensureClient();
      if (!supabase) {
        return { skipped: true, reason: "disabled" };
      }
      const { data, error } = await signInWithSupabaseOAuth(supabase, {
        provider: "google",
        redirectTo,
        skipBrowserRedirect
      });
      if (error) {
        return { skipped: true, reason: "error", error };
      }
      return { skipped: false, data };
    } catch (error) {
      return { skipped: true, reason: "error", error };
    }
  }

  // Completes the OAuth redirect on native platforms: called by the
  // Capacitor `appUrlOpen` glue in apps/web with the full deep-link URL
  // (e.g. "io.github.dnrso.nihongostudy://auth-callback?code=..."). Handles
  // the configured PKCE flow (?code=) and falls back to the implicit flow
  // (#access_token=&refresh_token=) in case flowType is ever changed.
  // On success, supabase's onAuthStateChange fires and the existing
  // onAuthChange wiring picks up the new session.
  async function handleAuthCallback(url) {
    if (!isEnabled) {
      return { skipped: true, reason: "disabled" };
    }

    try {
      const supabase = await ensureClient();
      if (!supabase) {
        return { skipped: true, reason: "disabled" };
      }
      const parsed = new URL(url);
      const code = parsed.searchParams.get("code");
      if (code) {
        const { data, error } = await exchangeSupabaseCodeForSession(supabase, code);
        if (error) {
          return { skipped: true, reason: "error", error };
        }
        return { skipped: false, data };
      }

      const fragment = parsed.hash ? parsed.hash.slice(1) : "";
      const fragmentParams = new URLSearchParams(fragment);
      const access_token = fragmentParams.get("access_token");
      const refresh_token = fragmentParams.get("refresh_token");
      if (access_token && refresh_token) {
        const { data, error } = await setSupabaseSessionFromTokens(supabase, { access_token, refresh_token });
        if (error) {
          return { skipped: true, reason: "error", error };
        }
        return { skipped: false, data };
      }

      const errorDescription = parsed.searchParams.get("error_description") || fragmentParams.get("error_description");
      return { skipped: true, reason: errorDescription ? "error" : "no-params", error: errorDescription ? new Error(errorDescription) : undefined };
    } catch (error) {
      return { skipped: true, reason: "error", error };
    }
  }

  async function signOut() {
    if (!isEnabled) {
      return;
    }
    const supabase = await ensureClient();
    if (!supabase) {
      return;
    }
    await supabase.auth.signOut();
  }

  async function invokeFunction(name, body) {
    if (!isEnabled) {
      return { skipped: true, reason: "disabled" };
    }

    try {
      const supabase = await ensureClient();
      if (!supabase) {
        return { skipped: true, reason: "disabled" };
      }
      const session = await getSupabaseSession(supabase);
      if (!session) {
        return { skipped: true, reason: "no-session" };
      }

      const { data, error } = await supabase.functions.invoke(name, { body });
      if (error) {
        // On a non-2xx response, supabase-js returns `data: null` and an
        // error (e.g. FunctionsHttpError) whose `.context` is the raw
        // Response object — the JSON body (with our {ok, reason, message}
        // shape) hasn't been parsed yet. Parse it here so callers can still
        // read `reason`/`message` from a failed invoke just like they would
        // from a successful one.
        const errorData = await readErrorResponseData(error);
        if (errorData) {
          return { skipped: false, data: errorData };
        }
        return { skipped: true, reason: "error", error };
      }
      return { skipped: false, data };
    } catch (error) {
      return { skipped: true, reason: "error", error };
    }
  }

  return {
    isEnabled,
    getSession,
    onAuthChange,
    syncNow,
    signInWithGoogle,
    handleAuthCallback,
    signOut,
    invokeFunction
  };
}
