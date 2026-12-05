import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSupabaseSync,
  defaultWebRedirectTo,
  getSupabaseClient,
  hasAuthCallbackInUrl,
  hasStoredSupabaseSession,
  resetSupabaseClientCache
} from "@nihongo-study/sync";

afterEach(() => {
  resetSupabaseClientCache();
  vi.restoreAllMocks();
});

describe("lazy Supabase client loading", () => {
  it("does not dynamically import the SDK when Supabase is unconfigured", async () => {
    const loadSdk = vi.fn();
    const client = await getSupabaseClient({
      config: { url: "", anonKey: "" },
      loadSdk
    });
    expect(client).toBeNull();
    expect(loadSdk).not.toHaveBeenCalled();
  });

  it("dynamically loads and memoizes the client across concurrent calls, and recovers after failure", async () => {
    const fakeClient = { id: "supabase-client" };
    const createClient = vi.fn(() => fakeClient);
    const loadSdk = vi.fn(async () => ({ createClient }));
    const config = { url: "https://example.supabase.co", anonKey: "anon-key" };

    const [a, b] = await Promise.all([
      getSupabaseClient({ config, loadSdk }),
      getSupabaseClient({ config, loadSdk })
    ]);
    expect(a).toBe(fakeClient);
    expect(b).toBe(fakeClient);
    expect(loadSdk).toHaveBeenCalledTimes(1);
    expect(createClient).toHaveBeenCalledWith("https://example.supabase.co", "anon-key", expect.objectContaining({
      auth: expect.objectContaining({ flowType: "pkce" })
    }));

    resetSupabaseClientCache();
    const failingLoad = vi.fn()
      .mockRejectedValueOnce(new Error("network offline"))
      .mockResolvedValueOnce({ createClient });
    await expect(getSupabaseClient({ config, loadSdk: failingLoad })).rejects.toThrow("network offline");
    expect(await getSupabaseClient({ config, loadSdk: failingLoad })).toBe(fakeClient);
    expect(failingLoad).toHaveBeenCalledTimes(2);
  });

  it("detects stored Supabase sessions and OAuth callback URLs without loading the SDK", () => {
    const emptyStorage = { length: 0, key: () => null, getItem: () => null };
    expect(hasStoredSupabaseSession(emptyStorage)).toBe(false);

    const populatedStorage = {
      length: 2,
      key: i => (i === 0 ? "nihongo-study.noteSort" : "sb-abc123-auth-token"),
      getItem: k => (k === "sb-abc123-auth-token" ? "{\"access_token\":\"x\"}" : "recent")
    };
    expect(hasStoredSupabaseSession(populatedStorage)).toBe(true);

    expect(hasAuthCallbackInUrl({ search: "", hash: "" })).toBe(false);
    expect(hasAuthCallbackInUrl({ search: "?code=pkce-123", hash: "" })).toBe(true);
    expect(hasAuthCallbackInUrl({ search: "", hash: "#access_token=abc&refresh_token=def" })).toBe(true);
  });
});

describe("createSupabaseSync deferred SDK loading", () => {
  function fakeSupabaseClient() {
    let authHandler = null;
    const unsubscribe = vi.fn();
    return {
      auth: {
        getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
        onAuthStateChange: vi.fn(handler => {
          authHandler = handler;
          return { data: { subscription: { unsubscribe } } };
        }),
        signInWithOAuth: vi.fn(async () => ({ data: { url: "https://oauth.example" }, error: null })),
        signOut: vi.fn(async () => ({ error: null }))
      },
      emitAuth(session) {
        authHandler?.("SIGNED_IN", session);
      },
      unsubscribe
    };
  }

  it("skips loading the Supabase client on startup when signed out, then loads on signInWithGoogle", async () => {
    const client = fakeSupabaseClient();
    const getClient = vi.fn(async () => client);
    const sync = createSupabaseSync({
      storage: {},
      mergeSnapshots: () => ({}),
      getClient,
      isEnabled: true,
      shouldEagerLoadAuth: () => false
    });

    const received = [];
    const unsubscribe = sync.onAuthChange(session => received.push(session));
    await Promise.resolve();
    expect(received).toEqual([null]);
    expect(getClient).not.toHaveBeenCalled();

    const signInResult = await sync.signInWithGoogle({ redirectTo: "https://app.example" });
    expect(signInResult.skipped).toBe(false);
    expect(getClient).toHaveBeenCalledTimes(1);
    expect(client.auth.onAuthStateChange).toHaveBeenCalledTimes(1);

    const session = { user: { id: "u1" } };
    client.emitAuth(session);
    expect(received).toEqual([null, session]);

    unsubscribe();
    expect(client.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("loads the client automatically when a stored session or OAuth callback exists", async () => {
    const client = fakeSupabaseClient();
    const getClient = vi.fn(async () => client);
    const sync = createSupabaseSync({
      storage: {},
      mergeSnapshots: () => ({}),
      getClient,
      isEnabled: true,
      shouldEagerLoadAuth: () => true
    });

    const received = [];
    sync.onAuthChange(session => received.push(session));
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(getClient).toHaveBeenCalledTimes(1);
    expect(client.auth.onAuthStateChange).toHaveBeenCalledTimes(1);
  });

  it("defaults OAuth redirectTo to origin + pathname for subpath deployments (e.g. GitHub Pages)", async () => {
    expect(defaultWebRedirectTo({ origin: "https://dnrso.github.io", pathname: "/japanese-study-app/", search: "?code=old", hash: "#home" }))
      .toBe("https://dnrso.github.io/japanese-study-app/");
    expect(defaultWebRedirectTo({ origin: "https://example.com", pathname: "/" })).toBe("https://example.com/");
    expect(defaultWebRedirectTo(undefined)).toBe("");

    const client = fakeSupabaseClient();
    const sync = createSupabaseSync({
      storage: {},
      mergeSnapshots: () => ({}),
      getClient: async () => client,
      isEnabled: true,
      shouldEagerLoadAuth: () => false
    });
    const prevWindow = globalThis.window;
    globalThis.window = {
      location: {
        origin: "https://dnrso.github.io",
        pathname: "/japanese-study-app/",
        search: "?stale=1",
        hash: "#settings"
      }
    };
    try {
      await sync.signInWithGoogle();
      expect(client.auth.signInWithOAuth).toHaveBeenCalledWith({
        provider: "google",
        options: {
          redirectTo: "https://dnrso.github.io/japanese-study-app/",
          skipBrowserRedirect: false
        }
      });
    } finally {
      if (prevWindow === undefined) {
        delete globalThis.window;
      } else {
        globalThis.window = prevWindow;
      }
    }
  });
});
