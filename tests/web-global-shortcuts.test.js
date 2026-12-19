import { describe, expect, it, vi } from "vitest";
import {
  createGlobalKeydownHandler,
  isGlobalSearchShortcut
} from "../apps/web/src/globalShortcuts.js";
import { renderAppShell } from "../apps/web/src/templates.js";

function makeKeyEvent(overrides = {}) {
  return {
    key: "",
    code: "",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    defaultPrevented: false,
    target: null,
    preventDefault: vi.fn(),
    ...overrides
  };
}

describe("isGlobalSearchShortcut", () => {
  it("matches Ctrl+F and Cmd+F regardless of letter case", () => {
    expect(isGlobalSearchShortcut(makeKeyEvent({ ctrlKey: true, key: "f", code: "KeyF" }))).toBe(true);
    expect(isGlobalSearchShortcut(makeKeyEvent({ ctrlKey: true, key: "F", code: "KeyF" }))).toBe(true);
    expect(isGlobalSearchShortcut(makeKeyEvent({ metaKey: true, key: "f", code: "KeyF" }))).toBe(true);
  });

  it("matches non-Latin IME keys on physical KeyF without misfiring on Dvorak/Colemak", () => {
    expect(isGlobalSearchShortcut(makeKeyEvent({ ctrlKey: true, key: "ㄹ", code: "KeyF" }))).toBe(true);
    expect(isGlobalSearchShortcut(makeKeyEvent({ ctrlKey: true, key: "Process", code: "KeyF" }))).toBe(true);
    expect(isGlobalSearchShortcut(makeKeyEvent({ ctrlKey: true, key: "は", code: "KeyF" }))).toBe(true);
    expect(isGlobalSearchShortcut(makeKeyEvent({ ctrlKey: true, key: "u", code: "KeyF" }))).toBe(false);
  });

  it("rejects Ctrl+K, bare F, and modified Ctrl+Shift+F / Ctrl+Alt+F", () => {
    expect(isGlobalSearchShortcut(makeKeyEvent({ ctrlKey: true, key: "k", code: "KeyK" }))).toBe(false);
    expect(isGlobalSearchShortcut(makeKeyEvent({ key: "f", code: "KeyF" }))).toBe(false);
    expect(isGlobalSearchShortcut(makeKeyEvent({ ctrlKey: true, shiftKey: true, key: "F", code: "KeyF" }))).toBe(false);
    expect(isGlobalSearchShortcut(makeKeyEvent({ ctrlKey: true, altKey: true, key: "f", code: "KeyF" }))).toBe(false);
  });
});

describe("createGlobalKeydownHandler", () => {
  it("focuses and selects the global search input on Ctrl+F and Cmd+F", () => {
    const searchInput = { value: "食べる", focus: vi.fn(), select: vi.fn() };
    const handler = createGlobalKeydownHandler({
      getSearchInput: () => searchInput
    });

    const ctrlF = makeKeyEvent({ ctrlKey: true, key: "f", code: "KeyF" });
    handler(ctrlF);
    expect(ctrlF.preventDefault).toHaveBeenCalledTimes(1);
    expect(searchInput.focus).toHaveBeenCalledTimes(1);
    expect(searchInput.select).toHaveBeenCalledTimes(1);

    const cmdF = makeKeyEvent({ metaKey: true, key: "f", code: "KeyF" });
    handler(cmdF);
    expect(cmdF.preventDefault).toHaveBeenCalledTimes(1);
    expect(searchInput.focus).toHaveBeenCalledTimes(2);
    expect(searchInput.select).toHaveBeenCalledTimes(2);
  });

  it("does not intercept Ctrl+K and ignores Ctrl+F while a modal dialog is open", () => {
    const searchInput = { value: "", focus: vi.fn(), select: vi.fn() };
    let dialogOpen = false;
    const handler = createGlobalKeydownHandler({
      hasOpenDialog: () => dialogOpen,
      getSearchInput: () => searchInput
    });

    const ctrlK = makeKeyEvent({ ctrlKey: true, key: "k", code: "KeyK" });
    handler(ctrlK);
    expect(ctrlK.preventDefault).not.toHaveBeenCalled();
    expect(searchInput.focus).not.toHaveBeenCalled();

    dialogOpen = true;
    const ctrlFInDialog = makeKeyEvent({ ctrlKey: true, key: "f", code: "KeyF" });
    handler(ctrlFInDialog);
    expect(ctrlFInDialog.preventDefault).not.toHaveBeenCalled();
    expect(searchInput.focus).not.toHaveBeenCalled();
    expect(searchInput.select).not.toHaveBeenCalled();
  });

  it("keeps Escape search clear, Ctrl+Z undo, and Ctrl+N add-word behavior", () => {
    const searchInput = { value: "먹다", focus: vi.fn(), select: vi.fn() };
    const clearSearch = vi.fn();
    const undoReview = vi.fn();
    const openAddWordDialog = vi.fn();
    const handler = createGlobalKeydownHandler({
      getSearchInput: () => searchInput,
      getSearchTerm: () => "먹다",
      clearSearch,
      canUndoReview: () => true,
      undoReview,
      openAddWordDialog
    });

    const esc = makeKeyEvent({ key: "Escape", target: searchInput });
    handler(esc);
    expect(esc.preventDefault).toHaveBeenCalledTimes(1);
    expect(clearSearch).toHaveBeenCalledTimes(1);
    expect(searchInput.focus).toHaveBeenCalledTimes(1);

    const ctrlZ = makeKeyEvent({ ctrlKey: true, key: "z" });
    handler(ctrlZ);
    expect(ctrlZ.preventDefault).toHaveBeenCalledTimes(1);
    expect(undoReview).toHaveBeenCalledTimes(1);

    const ctrlN = makeKeyEvent({ ctrlKey: true, key: "n" });
    handler(ctrlN);
    expect(ctrlN.preventDefault).toHaveBeenCalledTimes(1);
    expect(openAddWordDialog).toHaveBeenCalledTimes(1);
  });
});

describe("app shell search shortcut badge", () => {
  it("displays Ctrl F next to globalSearch", () => {
    const appEl = { innerHTML: "" };
    renderAppShell(id => (id === "app" ? appEl : null));
    expect(appEl.innerHTML).toContain('id="globalSearch"');
    expect(appEl.innerHTML).toContain('<span class="shortcut">Ctrl F</span>');
    expect(appEl.innerHTML).not.toContain("Ctrl K");
  });
});
