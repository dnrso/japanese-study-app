import { describe, expect, it, vi } from "vitest";
import { createPageRenderScheduler } from "../apps/web/src/renderScheduler.js";

const PAGES = ["home", "today", "sentences", "words", "review", "notes", "settings"];

describe("createPageRenderScheduler", () => {
  it("renders only chrome and the active page on invalidateAll, keeping hidden pages dirty", () => {
    let active = "home";
    const renderChrome = vi.fn();
    const renderPage = vi.fn();
    const scheduler = createPageRenderScheduler({
      pageIds: PAGES,
      getActivePage: () => active,
      renderChrome,
      renderPage
    });

    scheduler.invalidateAll();

    expect(renderChrome).toHaveBeenCalledTimes(1);
    expect(renderPage).toHaveBeenCalledTimes(1);
    expect(renderPage).toHaveBeenCalledWith("home");
    expect(scheduler.isDirty("home")).toBe(false);
    expect(scheduler.isDirty("words")).toBe(true);
    expect(scheduler.isDirty("notes")).toBe(true);
  });

  it("flushes a hidden page once when activated and skips redundant renders when clean", () => {
    let active = "home";
    const renderChrome = vi.fn();
    const renderPage = vi.fn();
    const scheduler = createPageRenderScheduler({
      pageIds: PAGES,
      getActivePage: () => active,
      renderChrome,
      renderPage
    });

    scheduler.invalidateAll();
    renderPage.mockClear();

    active = "words";
    expect(scheduler.activatePage("words")).toBe(true);
    expect(renderPage).toHaveBeenCalledTimes(1);
    expect(renderPage).toHaveBeenCalledWith("words");
    expect(scheduler.isDirty("words")).toBe(false);

    // Switching back to home (still clean) skips re-rendering home.
    active = "home";
    expect(scheduler.activatePage("home")).toBe(false);
    expect(renderPage).toHaveBeenCalledTimes(1);

    // Explicit force re-renders even when clean.
    expect(scheduler.activatePage("home", { force: true })).toBe(true);
    expect(renderPage).toHaveBeenCalledTimes(2);
    expect(renderPage).toHaveBeenLastCalledWith("home");
  });

  it("dirties only specified pages on invalidatePages and leaves clean pages untouched", () => {
    let active = "settings";
    const renderChrome = vi.fn();
    const renderPage = vi.fn();
    const scheduler = createPageRenderScheduler({
      pageIds: PAGES,
      getActivePage: () => active,
      renderChrome,
      renderPage
    });

    scheduler.invalidateAll();
    active = "words";
    scheduler.activatePage("words");
    active = "settings";
    scheduler.activatePage("settings");
    renderPage.mockClear();

    // Updating a words-only setting from settings marks words dirty without re-rendering words or settings.
    scheduler.invalidatePages(["words"]);
    expect(scheduler.isDirty("words")).toBe(true);
    expect(scheduler.isDirty("settings")).toBe(false);
    expect(renderPage).not.toHaveBeenCalled();

    // Navigating to words flushes it on demand.
    active = "words";
    expect(scheduler.activatePage("words")).toBe(true);
    expect(renderPage).toHaveBeenCalledWith("words");
  });
});
