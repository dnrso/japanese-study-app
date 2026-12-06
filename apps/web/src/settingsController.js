import * as core from "@nihongo-study/core";
import { renderQuizSettingsPage } from "@nihongo-study/ui";

// Client-side pagination / display preferences stored in device-local
// localStorage keys (excluded from study-data JSON backups and sync).
const LIST_PAGE_SIZE_STORAGE_KEY = "nihongo-study.listPageSizes";
const KANJI_WORD_LIMIT_STORAGE_KEY = "nihongo-study.kanjiWordLimit";
const QUIZ_SETTINGS_STORAGE_KEY = "nihongo-study.quizSettings";

const VIEW_TO_PAGE_ID = {
  sentences: "sentences",
  words: "words",
  grammar: "grammar",
  expression: "expressions",
  kanji: "kanji",
  notes: "notes"
};

function loadListPageSizeOverrides(storage) {
  const overrides = {};
  Object.keys(core.DEFAULT_LIST_PAGE_SIZES).forEach(view => {
    overrides[view] = null;
  });
  try {
    const raw = storage?.getItem(LIST_PAGE_SIZE_STORAGE_KEY);
    if (!raw) {
      return overrides;
    }
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      Object.keys(overrides).forEach(view => {
        const value = Number(parsed[view]);
        overrides[view] = core.LIST_PAGE_SIZE_OPTIONS.includes(value) ? value : null;
      });
    }
  } catch {
    // localStorage unavailable or malformed JSON - fall back to defaults.
  }
  return overrides;
}

function loadKanjiWordLimitSetting(storage) {
  let raw = null;
  try {
    raw = storage?.getItem(KANJI_WORD_LIMIT_STORAGE_KEY);
  } catch {
    // localStorage unavailable - use the default.
  }
  const limit = core.resolveKanjiWordLimit(raw);
  return limit === Infinity ? "all" : String(limit);
}

function loadQuizSettings(storage) {
  let raw = null;
  try {
    raw = storage?.getItem(QUIZ_SETTINGS_STORAGE_KEY);
  } catch {
    // localStorage unavailable - use defaults.
  }
  return core.resolveQuizSettings(raw);
}

// Settings tab controller: owns device-local pagination sizes, kanji word
// limit, quiz preferences (font size, session size, review reflection),
// localStorage persistence and inline "저장됨" feedback.
export function createSettingsController(ctx) {
  const storage = ctx.storage || globalThis.localStorage;
  const documentRef = ctx.document || globalThis.document;
  const listPageSizeOverrides = loadListPageSizeOverrides(storage);
  let kanjiWordLimitSetting = loadKanjiWordLimitSetting(storage);
  const initialQuizSettings = loadQuizSettings(storage);
  let quizQuestionFontSize = initialQuizSettings.questionFontSize;
  let quizReflectInReview = initialQuizSettings.reflectInReview;
  let quizSessionSize = initialQuizSettings.sessionSize;
  let quizHideReading = initialQuizSettings.hideReading;

  function saveListPageSizeOverrides() {
    try {
      storage?.setItem(LIST_PAGE_SIZE_STORAGE_KEY, JSON.stringify(listPageSizeOverrides));
    } catch {
      // Ignore write failures.
    }
  }

  function saveKanjiWordLimitSetting() {
    try {
      storage?.setItem(KANJI_WORD_LIMIT_STORAGE_KEY, kanjiWordLimitSetting);
    } catch {
      // Ignore write failures.
    }
  }

  function saveQuizSettings() {
    try {
      storage?.setItem(QUIZ_SETTINGS_STORAGE_KEY, JSON.stringify({
        questionFontSize: quizQuestionFontSize,
        reflectInReview: quizReflectInReview,
        sessionSize: quizSessionSize,
        hideReading: quizHideReading
      }));
    } catch {
      // Ignore write failures.
    }
  }

  // Shows the "저장됨" status next to the changed control for ~1.5s. The slot
  // always occupies its space (opacity only), so nothing shifts.
  const savedIndicatorTimers = new WeakMap();
  function flashSaved(control) {
    const slot = control?.closest?.(".setting-row")?.querySelector(".setting-saved");
    if (!slot) {
      return;
    }
    slot.textContent = "저장됨";
    slot.classList.add("is-visible");
    window.clearTimeout(savedIndicatorTimers.get(slot));
    savedIndicatorTimers.set(slot, window.setTimeout(() => {
      slot.classList.remove("is-visible");
      slot.textContent = "";
    }, 1500));
  }

  function pageSizeFor(view) {
    return core.resolveListPageSize(view, listPageSizeOverrides[view]);
  }

  function resolvedKanjiWordLimit() {
    return core.resolveKanjiWordLimit(kanjiWordLimitSetting);
  }

  function applyQuizQuestionFontSize() {
    documentRef?.documentElement?.style?.setProperty("--quiz-question-font-size", `${quizQuestionFontSize}px`);
  }

  function renderQuizSettings() {
    applyQuizQuestionFontSize();
    ctx.applyPagePatch(renderQuizSettingsPage({ quizQuestionFontSize, quizSessionSize }));
    const checkbox = ctx.byId("quizReflectInReviewCheckbox");
    if (checkbox) {
      checkbox.checked = quizReflectInReview;
    }
    const hideReadingCheckbox = ctx.byId("quizHideReadingCheckbox");
    if (hideReadingCheckbox) {
      hideReadingCheckbox.checked = quizHideReading;
    }
  }

  function setQuizHideReading(value) {
    quizHideReading = Boolean(value);
    saveQuizSettings();
    const hideReadingCheckbox = ctx.byId("quizHideReadingCheckbox");
    if (hideReadingCheckbox) {
      hideReadingCheckbox.checked = quizHideReading;
    }
    ctx.markDirtyAndFlushIfActive("quiz", "settings");
  }

  function renderListPageSizeSettings() {
    const limitSelect = ctx.byId("kanjiWordLimit");
    if (limitSelect) {
      limitSelect.value = kanjiWordLimitSetting;
    }
    Object.keys(listPageSizeOverrides).forEach(view => {
      const select = ctx.byId(`listPageSize-${view}`);
      if (select) {
        select.value = listPageSizeOverrides[view] ? String(listPageSizeOverrides[view]) : "";
      }
    });
  }

  function bindEvents() {
    ctx.byId("quizQuestionFontSizeRange")?.addEventListener("input", event => {
      quizQuestionFontSize = core.clampQuizQuestionFontSize(event.target.value);
      saveQuizSettings();
      renderQuizSettings();
      flashSaved(event.target);
    });

    ctx.byId("quizSessionSizeInput")?.addEventListener("change", event => {
      quizSessionSize = core.clampQuizSessionSize(event.target.value);
      saveQuizSettings();
      renderQuizSettings();
      flashSaved(event.target);
    });

    ctx.byId("quizReflectInReviewCheckbox")?.addEventListener("change", event => {
      quizReflectInReview = event.target.checked;
      saveQuizSettings();
      ctx.markDirtyAndFlushIfActive("quiz");
      flashSaved(event.target);
    });

    ctx.byId("quizHideReadingCheckbox")?.addEventListener("change", event => {
      setQuizHideReading(event.target.checked);
      flashSaved(event.target);
    });

    documentRef?.querySelectorAll?.("[data-list-page-size-view]")?.forEach(select => {
      select.addEventListener("change", event => {
        const view = event.target.dataset.listPageSizeView;
        listPageSizeOverrides[view] = event.target.value ? Number(event.target.value) : null;
        saveListPageSizeOverrides();
        flashSaved(event.target);
        ctx.resetPageIndex(view);
        const targetPage = VIEW_TO_PAGE_ID[view];
        if (targetPage) {
          ctx.markDirtyAndFlushIfActive(targetPage);
        }
      });
    });

    ctx.byId("kanjiWordLimit")?.addEventListener("change", event => {
      kanjiWordLimitSetting = event.target.value;
      saveKanjiWordLimitSetting();
      flashSaved(event.target);
      renderListPageSizeSettings();
      ctx.markDirtyAndFlushIfActive("kanji", "quiz");
    });
  }

  return {
    pageSizeFor,
    resolvedKanjiWordLimit,
    getQuizQuestionFontSize: () => quizQuestionFontSize,
    getQuizReflectInReview: () => quizReflectInReview,
    getQuizSessionSize: () => quizSessionSize,
    getQuizHideReading: () => quizHideReading,
    setQuizHideReading,
    applyQuizQuestionFontSize,
    renderQuizSettings,
    renderListPageSizeSettings,
    flashSaved,
    bindEvents
  };
}
