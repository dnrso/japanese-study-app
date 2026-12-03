import { describe, expect, it, vi } from "vitest";
import { createBackupController } from "../apps/web/src/backupController.js";
import { createItemDialogsController, sourceProgressInputValue } from "../apps/web/src/dialogs.js";

describe("createBackupController", () => {
  it("does not reset data when confirmation is cancelled, and resets + notifies when confirmed", async () => {
    let state = { items: [{ id: "w1" }] };
    const store = { resetSampleData: vi.fn(async () => ({ items: [] })) };
    const toast = { show: vi.fn() };
    const confirmModal = {
      confirm: vi.fn()
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true)
    };
    const resetTransientUiState = vi.fn();
    const renderAll = vi.fn();
    const applyPagePatch = vi.fn();

    const controller = createBackupController({
      byId: () => null,
      store,
      toast,
      confirmModal,
      getSelectedDate: () => "2026-12-03",
      setState: next => { state = next; },
      applyPagePatch,
      resetTransientUiState,
      renderAll
    });

    await controller.resetSampleData();
    expect(store.resetSampleData).not.toHaveBeenCalled();
    expect(renderAll).not.toHaveBeenCalled();

    await controller.resetSampleData();
    expect(store.resetSampleData).toHaveBeenCalledTimes(1);
    expect(state.items).toEqual([]);
    expect(resetTransientUiState).toHaveBeenCalledTimes(1);
    expect(renderAll).toHaveBeenCalledTimes(1);
    expect(toast.show).toHaveBeenCalledWith(expect.stringContaining("초기화"), { tone: "success" });

    controller.renderStorageStatus();
    expect(applyPagePatch).toHaveBeenCalledWith({
      text: { storageStatus: expect.stringContaining("초기화") }
    });
  });
});

describe("createItemDialogsController", () => {
  it("formats source progress and triggers deleteItem with undo restoration", async () => {
    expect(sourceProgressInputValue({ kind: "source", kanji: "45" })).toBe("45");
    expect(sourceProgressInputValue({ kind: "source", kanji: "" })).toBe("");

    let state = { items: [{ id: "src-1", kind: "source", title: "NHK" }] };
    let undoCallback = null;
    const store = {
      upsertItem: vi.fn(async item => ({ items: [item] })),
      deleteItem: vi.fn(async () => ({ items: [] })),
      restoreItem: vi.fn(async () => ({ items: [{ id: "src-1", kind: "source", title: "NHK" }] }))
    };
    const itemModal = { open: vi.fn() };
    const renderAll = vi.fn();

    const controller = createItemDialogsController({
      byId: () => null,
      store,
      itemModal,
      cardLabels: { grammar: "문법", expression: "표현", kanji: "한자" },
      noteDialogKinds: ["grammar", "expression", "kanji"],
      getState: () => state,
      setState: next => { state = next; },
      getSelectedDate: () => "2026-12-03",
      wordsUsingKanji: () => [],
      nextId: prefix => `${prefix}-new`,
      pageForKind: kind => `${kind}s`,
      openPage: vi.fn(),
      renderAll,
      showDeleteUndoToast: ({ onUndo }) => { undoCallback = onUndo; }
    });

    controller.openAddItemDialog("source");
    expect(itemModal.open).toHaveBeenCalledWith(expect.objectContaining({ kind: "source" }));

    expect(await controller.deleteItem("src-1")).toBe(true);
    expect(store.deleteItem).toHaveBeenCalledWith("src-1", "2026-12-03");
    expect(state.items).toEqual([]);
    expect(typeof undoCallback).toBe("function");

    await undoCallback();
    expect(store.restoreItem).toHaveBeenCalledWith("src-1", "2026-12-03");
    expect(state.items).toHaveLength(1);
    expect(renderAll).toHaveBeenCalledTimes(2);
  });
});
