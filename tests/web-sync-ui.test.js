import { afterEach, describe, expect, it, vi } from "vitest";
import { applySyncResult, signInWithGoogle } from "../apps/web/src/syncSetup.js";

afterEach(() => {
  vi.restoreAllMocks();
});

function createCtx() {
  return {
    setState: vi.fn(),
    loadState: vi.fn(async date => ({ selectedDate: date, loaded: true })),
    getSelectedDate: vi.fn(() => "2026-01-02"),
    resetTransientUiState: vi.fn(),
    renderAll: vi.fn()
  };
}

describe("applySyncResult", () => {
  it("reloads the browsed date for a background sync and keeps transient UI state", async () => {
    const ctx = createCtx();

    const applied = await applySyncResult(ctx, { skipped: false, state: { selectedDate: "2026-07-27" } });

    expect(applied).toBe(true);
    expect(ctx.loadState).toHaveBeenCalledWith("2026-01-02");
    expect(ctx.setState).toHaveBeenCalledWith({ selectedDate: "2026-01-02", loaded: true });
    expect(ctx.resetTransientUiState).not.toHaveBeenCalled();
    expect(ctx.renderAll).toHaveBeenCalledTimes(1);
  });

  it("adopts the result state and resets transient UI state when resetUi is set", async () => {
    const ctx = createCtx();
    const state = { selectedDate: "2026-07-27" };

    const applied = await applySyncResult(ctx, { skipped: false, state }, { resetUi: true });

    expect(applied).toBe(true);
    expect(ctx.setState).toHaveBeenCalledWith(state);
    expect(ctx.resetTransientUiState).toHaveBeenCalledTimes(1);
    expect(ctx.loadState).not.toHaveBeenCalled();
    expect(ctx.renderAll).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a skipped result", { skipped: true, reason: "no-session" }],
    ["a result without state", { skipped: false }],
    ["no result", undefined]
  ])("does nothing for %s", async (_label, result) => {
    for (const options of [undefined, { resetUi: true }]) {
      const ctx = createCtx();

      expect(await applySyncResult(ctx, result, options)).toBe(false);

      expect(ctx.setState).not.toHaveBeenCalled();
      expect(ctx.loadState).not.toHaveBeenCalled();
      expect(ctx.resetTransientUiState).not.toHaveBeenCalled();
      expect(ctx.renderAll).not.toHaveBeenCalled();
    }
  });
});

describe("signInWithGoogle notifications", () => {
  it("reports skipped and thrown login errors via ctx.showToast instead of window.alert", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const status = { textContent: "" };
    const showToast = vi.fn();

    await signInWithGoogle({
      byId: id => (id === "accountStatus" ? status : null),
      sync: { signInWithGoogle: async () => ({ skipped: true, reason: "disabled" }) },
      showToast
    });
    expect(showToast).toHaveBeenLastCalledWith("이 환경에서는 로그인을 사용할 수 없습니다.", { tone: "error" });
    expect(status.textContent).toBe("이 환경에서는 로그인을 사용할 수 없습니다.");

    await signInWithGoogle({
      byId: id => (id === "accountStatus" ? status : null),
      sync: {
        signInWithGoogle: async () => {
          throw new Error("popup blocked");
        }
      },
      showToast
    });
    expect(showToast).toHaveBeenLastCalledWith("Google 로그인 실패: popup blocked", { tone: "error" });
    expect(status.textContent).toBe("Google 로그인 실패: popup blocked");
  });
});
