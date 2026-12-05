import { describe, expect, it, vi } from "vitest";
import { createRouter, formatPageHash, parsePageFromHash } from "../apps/web/src/router.js";

const PAGES = ["home", "today", "words", "notes", "quiz", "settings"];

function fakeWindow(initialHash = "") {
  const listeners = new Map();
  const location = { hash: initialHash };
  const history = {
    pushState: vi.fn((_state, _title, url) => {
      location.hash = url;
    }),
    replaceState: vi.fn((_state, _title, url) => {
      location.hash = url;
    })
  };
  return {
    location,
    history,
    addEventListener: vi.fn((type, fn) => listeners.set(type, fn)),
    removeEventListener: vi.fn((type, fn) => {
      if (listeners.get(type) === fn) listeners.delete(type);
    }),
    dispatchPopState(state, hash) {
      if (hash !== undefined) {
        location.hash = hash;
      }
      listeners.get("popstate")?.({ state });
    }
  };
}

describe("router hash helpers", () => {
  it("parses #/<pageId> routes and ignores TOC anchors or OAuth fragments", () => {
    expect(formatPageHash("words")).toBe("#/words");
    expect(parsePageFromHash("#/words", PAGES)).toBe("words");
    expect(parsePageFromHash("#/unknown", PAGES)).toBeNull();
    expect(parsePageFromHash("#home-overview", PAGES)).toBeNull();
    expect(parsePageFromHash("#note-heading-2", PAGES)).toBeNull();
    expect(parsePageFromHash("#access_token=abc&refresh_token=def", PAGES)).toBeNull();
    expect(parsePageFromHash("", PAGES)).toBeNull();
  });
});

describe("createRouter", () => {
  it("restores the initial page from a valid #/<pageId> hash and defaults to home otherwise", () => {
    const winWithRoute = fakeWindow("#/notes");
    const router = createRouter({ pageIds: PAGES, windowRef: winWithRoute });
    expect(router.getCurrentPage()).toBe("notes");

    const winWithOAuth = fakeWindow("#access_token=secret&refresh_token=r");
    const oauthRouter = createRouter({ pageIds: PAGES, windowRef: winWithOAuth });
    expect(oauthRouter.getCurrentPage()).toBe("home");
    oauthRouter.bind();
    // Must not overwrite an OAuth fragment hash during startup bind.
    expect(winWithOAuth.history.replaceState).not.toHaveBeenCalled();
    expect(winWithOAuth.location.hash).toBe("#access_token=secret&refresh_token=r");
  });

  it("pushes history entries on tab switch, replaces on same-tab navigation, and syncs on popstate", () => {
    const win = fakeWindow("");
    const onRouteChange = vi.fn();
    const router = createRouter({ pageIds: PAGES, windowRef: win, onRouteChange });
    const unbind = router.bind();

    expect(win.history.replaceState).toHaveBeenCalledWith({ pageId: "home" }, "", "#/home");

    expect(router.navigate("words")).toBe(true);
    expect(router.getCurrentPage()).toBe("words");
    expect(win.history.pushState).toHaveBeenCalledWith({ pageId: "words" }, "", "#/words");
    expect(onRouteChange).toHaveBeenLastCalledWith("words", { force: false, fromHistory: false });

    // Navigating to the active page replaces instead of growing history.
    expect(router.navigate("words", { force: true })).toBe(true);
    expect(win.history.pushState).toHaveBeenCalledTimes(1);
    expect(onRouteChange).toHaveBeenLastCalledWith("words", { force: true, fromHistory: false });

    // Unknown pages are rejected.
    expect(router.navigate("does-not-exist")).toBe(false);

    // Browser back triggers popstate and activates the previous page without pushing.
    win.dispatchPopState({ pageId: "home" }, "#/home");
    expect(router.getCurrentPage()).toBe("home");
    expect(onRouteChange).toHaveBeenLastCalledWith("home", { force: false, fromHistory: true });
    expect(win.history.pushState).toHaveBeenCalledTimes(1);

    // In-page TOC anchor popstate does not hijack the active tab.
    win.dispatchPopState(null, "#home-overview");
    expect(router.getCurrentPage()).toBe("home");
    expect(onRouteChange).toHaveBeenCalledTimes(3);

    unbind();
    expect(win.removeEventListener).toHaveBeenCalledWith("popstate", expect.any(Function));
  });
});
