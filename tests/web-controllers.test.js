import { describe, expect, it, vi } from "vitest";
import { createBackupController } from "../apps/web/src/backupController.js";
import { createItemDialogsController, sourceProgressInputValue } from "../apps/web/src/dialogs.js";
import { createSettingsController } from "../apps/web/src/settingsController.js";
import { wordsUsingKanji } from "../apps/web/src/studyCardsController.js";
import { createTodayController } from "../apps/web/src/todayController.js";
import { createReviewController } from "../apps/web/src/reviewController.js";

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

  it("uses targeted invalidatePages for source deletion instead of dirtying unrelated tabs", async () => {
    let state = { items: [{ id: "src-1", kind: "source", title: "NHK" }] };
    const invalidatePages = vi.fn();
    const renderAll = vi.fn();
    const controller = createItemDialogsController({
      byId: () => null,
      store: { deleteItem: vi.fn(async () => ({ items: [] })) },
      itemModal: { open: vi.fn() },
      cardLabels: { grammar: "문법", expression: "표현", kanji: "한자" },
      noteDialogKinds: ["grammar", "expression", "kanji"],
      getState: () => state,
      setState: next => { state = next; },
      getSelectedDate: () => "2026-12-03",
      wordsUsingKanji: () => [],
      nextId: () => "id",
      pageForKind: () => "sources",
      openPage: vi.fn(),
      renderAll,
      invalidatePages,
      showDeleteUndoToast: vi.fn()
    });

    await controller.deleteItem("src-1");
    expect(invalidatePages).toHaveBeenCalledWith(["sources", "stats"]);
    expect(renderAll).not.toHaveBeenCalled();
  });
});

describe("createSettingsController", () => {
  it("loads/persists preferences via storage and applies CSS quiz font size variable", () => {
    const store = new Map([
      ["nihongo-study.listPageSizes", JSON.stringify({ words: 50, sentences: 999 })],
      ["nihongo-study.kanjiWordLimit", "all"],
      ["nihongo-study.quizSettings", JSON.stringify({ questionFontSize: 40, reflectInReview: false, sessionSize: 20, hideReading: true })]
    ]);
    const storage = {
      getItem: key => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, value)
    };
    const styleSet = vi.fn();
    const fakeDocument = {
      documentElement: { style: { setProperty: styleSet } },
      querySelectorAll: () => []
    };
    const elements = new Map([
      ["quizReflectInReviewCheckbox", { checked: true }],
      ["quizHideReadingCheckbox", { checked: false }],
      ["kanjiWordLimit", { value: "" }],
      ["listPageSize-words", { value: "" }],
      ["listPageSize-sentences", { value: "" }]
    ]);
    const applyPagePatch = vi.fn();

    const controller = createSettingsController({
      storage,
      document: fakeDocument,
      byId: id => elements.get(id) || null,
      applyPagePatch,
      resetPageIndex: vi.fn(),
      markDirtyAndFlushIfActive: vi.fn()
    });

    expect(controller.pageSizeFor("words")).toBe(50);
    expect(controller.pageSizeFor("sentences")).toBe(10); // invalid 999 fell back to default
    expect(controller.resolvedKanjiWordLimit()).toBe(Infinity);
    expect(controller.getQuizQuestionFontSize()).toBe(40);
    expect(controller.getQuizReflectInReview()).toBe(false);
    expect(controller.getQuizSessionSize()).toBe(20);
    expect(controller.getQuizHideReading()).toBe(true);

    controller.renderQuizSettings();
    expect(styleSet).toHaveBeenCalledWith("--quiz-question-font-size", "40px");
    expect(elements.get("quizReflectInReviewCheckbox").checked).toBe(false);
    expect(elements.get("quizHideReadingCheckbox").checked).toBe(true);

    controller.setQuizHideReading(false);
    expect(controller.getQuizHideReading()).toBe(false);
    expect(elements.get("quizHideReadingCheckbox").checked).toBe(false);

    controller.renderListPageSizeSettings();
    expect(elements.get("kanjiWordLimit").value).toBe("all");
    expect(elements.get("listPageSize-words").value).toBe("50");
    expect(elements.get("listPageSize-sentences").value).toBe("");
  });
});

describe("targeted page invalidation and kanji helpers", () => {
  it("matches words using a kanji via kanji field or title", () => {
    const words = [
      { id: "w1", title: "大雨", kanji: "大, 雨" },
      { id: "w2", title: "雨天", kanji: "" },
      { id: "w3", title: "天気", kanji: "天, 気" }
    ];
    expect(wordsUsingKanji({ title: "雨" }, words).map(w => w.id)).toEqual(["w1", "w2"]);
    expect(wordsUsingKanji({ title: "" }, words)).toEqual([]);
  });

  it("invalidates only home on task toggle and only review-related pages on review completion", async () => {
    const taskInvalidate = vi.fn();
    const todayCtrl = createTodayController({
      byId: () => null,
      store: { updateTaskDone: vi.fn(async () => ({ tasks: [{ id: "t1", done: true }] })) },
      sync: {},
      toast: { show: vi.fn() },
      taskModal: { open: vi.fn() },
      getState: () => ({ tasks: [{ id: "t1", done: false }] }),
      setState: vi.fn(),
      getSelectedDate: () => "2026-12-04",
      setSelectedDate: vi.fn(),
      getCalendarMonth: () => "2026-12",
      setCalendarMonth: vi.fn(),
      getAccountSession: () => null,
      dailyEntriesForSelectedDate: () => [],
      dailyEntriesByKind: () => [],
      linkedEntriesForSentence: () => [],
      applyPagePatch: vi.fn(),
      renderHelpers: () => ({}),
      renderAll: vi.fn(),
      invalidatePages: taskInvalidate,
      refreshState: vi.fn(),
      nextId: () => "task-1",
      showDeleteUndoToast: vi.fn()
    });
    await todayCtrl.toggleTask("t1");
    expect(taskInvalidate).toHaveBeenCalledWith(["home"]);

    const reviewInvalidate = vi.fn();
    const origDoc = globalThis.document;
    globalThis.document = { querySelectorAll: () => [], querySelector: () => null };
    try {
      const reviewCtrl = createReviewController({
        byId: () => null,
        store: { completeReview: vi.fn(async () => ({ items: [] })) },
        toast: { show: vi.fn(), hide: vi.fn() },
        getState: () => ({ items: [{ id: "w1", kind: "word", title: "雨", review: "오늘" }] }),
        setState: vi.fn(),
        getSelectedDate: () => "2026-12-04",
        getSearchTerm: () => "",
        applyPagePatch: vi.fn(),
        renderHelpers: () => ({}),
        renderAll: vi.fn(),
        invalidatePages: reviewInvalidate
      });
      await reviewCtrl.saveReviewInterval("w1", "일주일");
      expect(reviewInvalidate).toHaveBeenCalledWith(expect.arrayContaining(["home", "words", "review"]));
      expect(reviewInvalidate.mock.calls[0][0]).not.toContain("notes");
      expect(reviewInvalidate.mock.calls[0][0]).not.toContain("settings");
    } finally {
      globalThis.document = origDoc;
    }
  });

  it("supports task edit/delete+undo and sentence edit in todayController", async () => {
    let state = {
      tasks: [{ id: "t1", title: "단어 복습", tag: "단어", note: "10분", done: false }],
      allDailyEntries: [{ id: "s1", kind: "sentence", title: "今日疲れた", reading: "きょう つかれた", meaning: "오늘 피곤했어" }],
      dailyEntries: [{ id: "s1", kind: "sentence", title: "今日疲れた", reading: "きょう つかれた", meaning: "오늘 피곤했어" }]
    };
    let taskModalSession = null;
    let sentenceModalSession = null;
    let undoCb = null;
    const store = {
      updateTask: vi.fn(async (_id, patch) => ({ ...state, tasks: [{ ...state.tasks[0], ...patch }] })),
      deleteTask: vi.fn(async () => ({ ...state, tasks: [] })),
      restoreTask: vi.fn(async () => ({ ...state, tasks: [{ id: "t1", title: "수정됨", tag: "단어", note: "", done: false }] })),
      updateDailyEntry: vi.fn(async (_id, patch) => ({ ...state, allDailyEntries: [{ ...state.allDailyEntries[0], ...patch }] }))
    };
    const invalidate = vi.fn();
    const ctrl = createTodayController({
      byId: () => null,
      store,
      sync: {},
      toast: { show: vi.fn() },
      taskModal: { open: session => { taskModalSession = session; } },
      sentenceModal: { open: session => { sentenceModalSession = session; } },
      getState: () => state,
      setState: next => { state = next; },
      getSelectedDate: () => "2026-12-05",
      setSelectedDate: vi.fn(),
      getCalendarMonth: () => "2026-12",
      setCalendarMonth: vi.fn(),
      getAccountSession: () => null,
      dailyEntriesForSelectedDate: () => state.dailyEntries,
      dailyEntriesByKind: () => [],
      linkedEntriesForSentence: () => [],
      applyPagePatch: vi.fn(),
      renderHelpers: () => ({}),
      renderAll: vi.fn(),
      invalidatePages: invalidate,
      refreshState: vi.fn(),
      nextId: () => "id",
      showDeleteUndoToast: ({ onUndo }) => { undoCb = onUndo; }
    });

    ctrl.editTask("t1");
    expect(taskModalSession.task.id).toBe("t1");
    await taskModalSession.onSave({ title: "수정됨", tag: "단어", note: "" });
    expect(store.updateTask).toHaveBeenCalledWith("t1", { title: "수정됨", tag: "단어", note: "" }, "2026-12-05");
    expect(invalidate).toHaveBeenCalledWith(["home"]);

    await ctrl.deleteTask("t1");
    expect(store.deleteTask).toHaveBeenCalledWith("t1", "2026-12-05");
    expect(state.tasks).toEqual([]);
    await undoCb();
    expect(store.restoreTask).toHaveBeenCalledWith("t1", "2026-12-05");
    expect(state.tasks).toHaveLength(1);

    ctrl.editDailyEntry("s1");
    expect(sentenceModalSession.entry.id).toBe("s1");
    await sentenceModalSession.onSave({ title: "今日は疲れた", reading: "きょうは つかれた", meaning: "오늘은 피곤했어" });
    expect(store.updateDailyEntry).toHaveBeenCalledWith(
      "s1",
      { title: "今日は疲れた", reading: "きょうは つかれた", meaning: "오늘은 피곤했어" },
      "2026-12-05"
    );
  });

  it("handles review queue keyboard shortcuts (Space reveal, 1 다시 defer, Enter recommended, 7 마스터, S speak)", async () => {
    let state = {
      items: [
        { id: "w1", kind: "word", title: "天気", meaning: "날씨", review: "오늘", reviewStep: "3일 후" },
        { id: "w2", kind: "word", title: "卒業", meaning: "졸업", review: "오늘", reviewStep: "한달" }
      ]
    };
    const store = {
      updateItemReview: vi.fn(async (id, review) => {
        state = { items: state.items.map(item => item.id === id ? { ...item, review, reviewStep: "" } : item) };
        return state;
      }),
      completeReview: vi.fn(async targets => {
        const [{ id, review }] = targets;
        state = { items: state.items.map(item => item.id === id ? { ...item, review, reviewStep: review === "마스터" ? "" : review } : item) };
        return state;
      }),
      restoreItemReview: vi.fn(async () => state)
    };
    const speak = vi.fn();
    const applyPagePatch = vi.fn();
    const origDoc = globalThis.document;
    globalThis.document = { querySelectorAll: () => [], querySelector: () => null };
    try {
      const reviewCtrl = createReviewController({
        byId: () => null,
        store,
        toast: { show: vi.fn(), hide: vi.fn() },
        getState: () => state,
        setState: next => { state = next; },
        getSelectedDate: () => "2026-12-05",
        getCurrentPage: () => "review",
        getSearchTerm: () => "",
        speak,
        applyPagePatch,
        renderHelpers: () => ({
          core: { groupReviewItemsByKind: items => [{ kind: "word", items }], reviewQueueDueDate: () => "2026-12-12", reviewRecommendation: () => ({ previousStep: "3일 후", recommendedReview: "일주일" }) },
          escapeHtml: v => String(v),
          highlight: v => String(v),
          kindLabels: { word: "단어" }
        }),
        renderAll: vi.fn(),
        invalidatePages: vi.fn()
      });

      const keyEvt = (key, extra = {}) => ({
        key,
        code: key === " " ? "Space" : "",
        defaultPrevented: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        isComposing: false,
        repeat: false,
        target: {},
        preventDefault: vi.fn(),
        ...extra
      });

      // S speaks active item
      const sEvt = keyEvt("s");
      reviewCtrl.handleReviewKeydown(sEvt);
      expect(speak).toHaveBeenCalledWith("天気");

      // 1 triggers "다시" (updateItemReview("오늘")) and defers w1 behind w2
      const againEvt = keyEvt("1");
      reviewCtrl.handleReviewKeydown(againEvt);
      await Promise.resolve();
      expect(store.updateItemReview).toHaveBeenCalledWith("w1", "오늘", "2026-12-05");
      expect(reviewCtrl.getActiveReviewId()).toBe("w2");

      // Space reveals active item w2, then Enter triggers recommended interval (마스터 after 한달)
      reviewCtrl.handleReviewKeydown(keyEvt(" "));
      reviewCtrl.handleReviewKeydown(keyEvt("Enter"));
      await Promise.resolve();
      expect(store.completeReview).toHaveBeenCalledWith([{ id: "w2", review: "마스터" }], "2026-12-05");
    } finally {
      globalThis.document = origDoc;
    }
  });
});
