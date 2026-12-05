import { describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  attachNavigationGuards,
  isAppOriginUrl,
  safeExternalUrl
} = require("../apps/desktop/src/navigationGuard.js");

function fakeWebContents() {
  let windowOpenHandler = null;
  const listeners = new Map();
  return {
    setWindowOpenHandler: vi.fn(handler => {
      windowOpenHandler = handler;
    }),
    on: vi.fn((eventName, handler) => {
      listeners.set(eventName, handler);
    }),
    triggerWindowOpen(details) {
      return windowOpenHandler(details);
    },
    triggerEvent(eventName, url) {
      const event = { preventDefault: vi.fn() };
      listeners.get(eventName)?.(event, url);
      return event;
    }
  };
}

describe("desktop navigationGuard URL validators", () => {
  it("allows only http/https URLs for external launch", () => {
    expect(safeExternalUrl("https://example.com/path?q=1")).toBe("https://example.com/path?q=1");
    expect(safeExternalUrl("http://nhk.or.jp/easy/")).toBe("http://nhk.or.jp/easy/");
    expect(safeExternalUrl("javascript:alert(1)")).toBe("");
    expect(safeExternalUrl("file:///C:/Windows/System32/calc.exe")).toBe("");
    expect(safeExternalUrl("data:text/html,<script>alert(1)</script>")).toBe("");
    expect(safeExternalUrl("app://nihongo/index.html")).toBe("");
    expect(safeExternalUrl("not a url")).toBe("");
    expect(safeExternalUrl("")).toBe("");
  });

  it("recognizes only the fixed app://nihongo origin for in-app navigation", () => {
    expect(isAppOriginUrl("app://nihongo/")).toBe(true);
    expect(isAppOriginUrl("app://nihongo/index.html#home-overview")).toBe(true);
    expect(isAppOriginUrl("app://evil/index.html")).toBe(false);
    expect(isAppOriginUrl("app://nihongo:8080/index.html")).toBe(false);
    expect(isAppOriginUrl("https://example.com/")).toBe(false);
    expect(isAppOriginUrl("file:///index.html")).toBe(false);
    expect(isAppOriginUrl("javascript:void(0)")).toBe(false);
  });
});

describe("attachNavigationGuards", () => {
  it("denies all popups and opens only safe http(s) URLs in the external browser", async () => {
    const wc = fakeWebContents();
    const openExternal = vi.fn(async () => {});
    const warn = vi.fn();
    attachNavigationGuards(wc, { openExternal, warn });

    expect(wc.triggerWindowOpen({ url: "https://example.com/docs" })).toEqual({ action: "deny" });
    await Promise.resolve();
    expect(openExternal).toHaveBeenCalledWith("https://example.com/docs");

    openExternal.mockClear();
    for (const unsafe of ["javascript:alert(1)", "file:///etc/passwd", "app://nihongo/index.html", "ms-msdt:foo"]) {
      expect(wc.triggerWindowOpen({ url: unsafe })).toEqual({ action: "deny" });
    }
    await Promise.resolve();
    expect(openExternal).not.toHaveBeenCalled();

    // openExternal rejections are logged rather than surfacing as unhandled rejections.
    const failingOpen = vi.fn(async () => { throw new Error("spawn failed"); });
    const wc2 = fakeWebContents();
    attachNavigationGuards(wc2, { openExternal: failingOpen, warn });
    expect(wc2.triggerWindowOpen({ url: "https://example.com" })).toEqual({ action: "deny" });
    await Promise.resolve();
    await Promise.resolve();
    expect(warn).toHaveBeenCalled();
  });

  it("allows in-app navigation and prevents + delegates external navigation/redirects", async () => {
    const wc = fakeWebContents();
    const openExternal = vi.fn(async () => {});
    attachNavigationGuards(wc, { openExternal, warn: vi.fn() });

    for (const eventName of ["will-navigate", "will-redirect"]) {
      const inApp = wc.triggerEvent(eventName, "app://nihongo/index.html#settings");
      expect(inApp.preventDefault).not.toHaveBeenCalled();
      expect(openExternal).not.toHaveBeenCalled();

      const external = wc.triggerEvent(eventName, "https://www3.nhk.or.jp/news/easy/");
      expect(external.preventDefault).toHaveBeenCalledTimes(1);
      await Promise.resolve();
      expect(openExternal).toHaveBeenCalledWith("https://www3.nhk.or.jp/news/easy/");

      openExternal.mockClear();
      const dangerous = wc.triggerEvent(eventName, "file:///C:/Windows/win.ini");
      expect(dangerous.preventDefault).toHaveBeenCalledTimes(1);
      await Promise.resolve();
      expect(openExternal).not.toHaveBeenCalled();
    }
  });
});
