import "@nihongo-study/ui/styles";
import * as core from "@nihongo-study/core";
import { createIdbStorage } from "@nihongo-study/storage-idb";
import { Capacitor } from "@capacitor/core";
import { TextToSpeech } from "@capacitor-community/text-to-speech";
import {
  applyPagePatch as applySharedPagePatch,
  badgeClassByKind,
  kindLabels,
  paginate,
  paginationControls,
  partOptions,
  renderHomePage,
  renderHomeSentencePanel,
  renderKanjiPage,
  renderKanjiQuizPage,
  renderQuickFiltersPage,
  renderQuizSettingsPage,
  renderSentenceQuizPage,
  renderSentencesPage,
  safeSourceUrl,
  renderSourcesPage,
  renderStatsPage,
  renderStudyCardsPage,
  renderTasksPage,
  renderWordQuizPage,
  renderWordsPage,
  reviewOptions,
  scriptOptions,
  tocByPage
} from "@nihongo-study/ui";
import { createSampleState, dateKey as toDateKey, todayKey } from "@nihongo-study/storage-core";
import { escapeHtml, renderAppShell } from "./templates.js";
import {
  emptyQuiz,
  emptySentenceQuiz,
  startQuiz as startQuizSession,
  nextQuizQuestion as nextQuizQuestionImpl,
  exitQuizSession as exitQuizSessionImpl,
  quizScopeOf,
  submitQuizChoice as submitQuizChoiceImpl,
  submitSentenceQuizChoice as submitSentenceQuizChoiceImpl
} from "./quiz.js";
import { isDesktopApp } from "./platform.js";
import { applyAppStorageWording, applyDesktopGating, filterTocForPlatform } from "./desktopGating.js";
import {
  createBrowserProvider,
  createCapacitorProvider,
  createDesktopVoicevoxProvider,
  createSpeechChain,
  selectSpeechProviders
} from "./ttsProviders.js";
import { initVoicevoxSettings, loadVoicevoxPrefs } from "./voicevoxSettings.js";
import {
  applySyncResult,
  createDisabledSync,
  createSync,
  createSyncCoordinator,
  createSyncingStorage,
  renderAccountStatus as renderAccountStatusImpl,
  retrySync as retrySyncImpl,
  signInWithGoogle as signInWithGoogleImpl,
  signOutOfAccount as signOutOfAccountImpl,
  wireAuthChange,
  wireAuthCallback
} from "./syncSetup.js";
import {
  createConfirmDialog,
  createItemDialog,
  createTaskDialog,
  createToastController,
  formatDeleteUndoMessage
} from "./feedback.js";
import { createPageRenderScheduler } from "./renderScheduler.js";
import { createNotesController } from "./notesController.js";
import { createTodayController } from "./todayController.js";
import { createReviewController } from "./reviewController.js";
import { createBackupController } from "./backupController.js";
import { createItemDialogsController, sourceProgressInputValue } from "./dialogs.js";

const baseStore = createIdbStorage({
  seedState: () => createSampleState(todayKey)
});
const desktopApp = isDesktopApp();
// Desktop has no account/sync: use a permanently disabled sync and the plain
// idb storage (no syncing wrapper), so nothing ever reaches Supabase.
const sync = desktopApp
  ? createDisabledSync()
  : createSync({
    storage: baseStore,
    mergeSnapshots: (current, imported) => core.mergeBackupData(current, imported, selectedDate || todayKey())
  });
let syncCoordinator;
const store = desktopApp
  ? baseStore
  : createSyncingStorage(baseStore, {
    scheduleSync: () => syncCoordinator?.schedule()
  });

// Client-side pagination / display preferences stored in device-local
// localStorage keys (excluded from study-data JSON backups and sync).
const LIST_PAGE_SIZE_STORAGE_KEY = "nihongo-study.listPageSizes";
const KANJI_WORD_LIMIT_STORAGE_KEY = "nihongo-study.kanjiWordLimit";
const QUIZ_SETTINGS_STORAGE_KEY = "nihongo-study.quizSettings";

const SEARCH_DEBOUNCE_MS = 150;
const DELETE_UNDO_MS = 6000;
const WORD_FILTER_IDS = ["wordPartFilter", "wordScriptFilter", "wordReviewFilter", "wordSourceFilter"];
const CARD_KINDS = ["grammar", "expression"];
const CARD_TARGETS = { grammar: "grammarCards", expression: "expressionCards" };
const CARD_LABELS = { grammar: "문법", expression: "표현", kanji: "한자" };
const NOTE_DIALOG_KINDS = [...CARD_KINDS, "kanji"];
const KANJI_FILTER_IDS = ["kanjiReviewFilter", "kanjiMeaningFilter"];
const QUIZ_UNIT_LABELS = { word: "단어", kanji: "한자", "sentence-meaning": "문장", "sentence-listen": "문장" };
const QUIZ_UNIT_SUBJECT = { word: "단어가", kanji: "한자가", "sentence-meaning": "문장이", "sentence-listen": "문장이" };
const VIEW_TO_PAGE_ID = {
  sentences: "sentences",
  words: "words",
  grammar: "grammar",
  expression: "expressions",
  kanji: "kanji",
  notes: "notes"
};

let state = createSampleState(todayKey);
let accountSession = null;
let currentPage = "home";
let selectedDate = state.selectedDate;
let calendarMonth = selectedDate.slice(0, 7);
let sentenceStatusFilter = "all";
let sentencePeriodFilter = "all";
let searchTerm = "";
let searchComposing = false;
let searchTimer = 0;
let wordSort = { key: "", direction: "" };
const weakOnly = { word: false, kanji: false };
let quizWeakOnly = false;
let wordQuizMode = "random";
let kanjiQuizMode = "random";
let wordQuiz = emptyQuiz();
let kanjiQuiz = emptyQuiz();
let sentenceQuiz = emptySentenceQuiz();
let deleteUndoToken = null;
const initialQuizSettings = loadQuizSettings();
let quizQuestionFontSize = initialQuizSettings.questionFontSize;
let quizReflectInReview = initialQuizSettings.reflectInReview;
let quizSessionSize = initialQuizSettings.sessionSize;
let homeSentenceEntryId = null;
const cardFilters = {
  grammar: { review: "", source: "" },
  expression: { review: "", source: "" }
};
const cardSort = { grammar: "recent", expression: "recent" };
const pageIndex = {
  sentences: 1,
  words: 1,
  grammar: 1,
  expression: 1,
  kanji: 1,
  notes: 1
};
const listPageSizeOverrides = loadListPageSizeOverrides();
let kanjiWordLimitSetting = loadKanjiWordLimitSetting();

syncCoordinator = createSyncCoordinator({
  sync,
  onStateChange: () => renderAccountStatus(),
  onSyncSuccess: result => applySyncResult(syncCtx(), result),
  onError: error => {
    console.error("데이터 동기화 실패:", error);
  }
});

function byId(id) {
  return document.getElementById(id);
}

const toast = createToastController({ byId });
const confirmModal = createConfirmDialog({ byId });
const taskModal = createTaskDialog({ byId });
const itemModal = createItemDialog({
  byId,
  kindLabels,
  safeSourceUrl,
  sourceProgressInputValue,
  escapeHtml
});

function showDeleteUndoToast({ kind, label, onUndo }) {
  const token = { onUndo };
  deleteUndoToken = token;
  toast.show(formatDeleteUndoMessage(kind, label), {
    tone: "info",
    durationMs: DELETE_UNDO_MS,
    actionLabel: "실행 취소",
    onAction: async () => {
      if (deleteUndoToken === token) {
        deleteUndoToken = null;
      }
      await onUndo();
    },
    onDismiss: ({ reason }) => {
      if (reason !== "action" && deleteUndoToken === token) {
        deleteUndoToken = null;
      }
    }
  });
}

const reviewController = createReviewController({
  byId,
  store,
  toast,
  getState: () => state,
  setState: nextState => { state = nextState; },
  getSelectedDate: () => selectedDate,
  getSearchTerm: () => searchTerm,
  applyPagePatch,
  renderHelpers,
  renderAll
});

const notesController = createNotesController({
  byId,
  store,
  confirmModal,
  getState: () => state,
  setState: nextState => { state = nextState; },
  getSelectedDate: () => selectedDate,
  getCurrentPage: () => currentPage,
  getSearchTerm: () => searchTerm,
  getPageIndex: name => pageIndex[name],
  setPageIndex: (name, value) => { pageIndex[name] = value; },
  resetPageIndex,
  pageSizeFor,
  applyPagePatch,
  renderHelpers,
  renderToc,
  renderAll,
  wordsUsingKanji,
  nextId,
  showDeleteUndoToast
});

const todayController = createTodayController({
  byId,
  store,
  sync,
  toast,
  taskModal,
  getState: () => state,
  setState: nextState => { state = nextState; },
  getSelectedDate: () => selectedDate,
  setSelectedDate: date => { selectedDate = date; },
  getCalendarMonth: () => calendarMonth,
  setCalendarMonth: month => { calendarMonth = month; },
  getAccountSession: () => accountSession,
  dailyEntriesForSelectedDate,
  dailyEntriesByKind,
  linkedEntriesForSentence,
  applyPagePatch,
  renderHelpers,
  renderAll,
  refreshState,
  nextId,
  showDeleteUndoToast
});

const backupController = createBackupController({
  byId,
  store,
  toast,
  confirmModal,
  getSelectedDate: () => selectedDate,
  setState: nextState => { state = nextState; },
  applyPagePatch,
  resetTransientUiState,
  renderAll
});

const itemDialogs = createItemDialogsController({
  byId,
  store,
  itemModal,
  cardLabels: CARD_LABELS,
  noteDialogKinds: NOTE_DIALOG_KINDS,
  getState: () => state,
  setState: nextState => { state = nextState; },
  getSelectedDate: () => selectedDate,
  wordsUsingKanji,
  nextId,
  pageForKind,
  openPage,
  renderAll,
  showDeleteUndoToast
});

// Active-tab lazy rendering: state mutations mark every page dirty, but only
// shared chrome and the currently visible page re-render immediately. Hidden
// pages stay untouched until the user opens them (preserving scroll / <details>).
const PAGE_RENDERERS = {
  home: () => {
    renderHome();
    renderTasks();
  },
  today: () => {
    todayController.renderCalendar();
    todayController.renderToday();
    todayController.renderLearnedSections();
  },
  sources: () => {
    renderSources();
  },
  sentences: () => {
    renderSentences();
  },
  words: () => {
    renderWordFilters();
    renderWords();
  },
  grammar: () => {
    renderCards("grammar", "grammarCards");
  },
  expressions: () => {
    renderCards("expression", "expressionCards");
  },
  kanji: () => {
    renderKanjiFilters();
    renderKanji();
  },
  quiz: () => {
    renderWordQuiz();
    renderKanjiQuiz();
    renderSentenceQuiz();
    renderQuizAvailability();
  },
  review: () => {
    reviewController.renderReview();
  },
  notes: () => {
    notesController.renderNotes();
  },
  stats: () => {
    renderStats();
  },
  settings: () => {
    renderQuizSettings();
    renderListPageSizeSettings();
    backupController.renderStorageStatus();
    renderAccountStatus();
  }
};

const renderScheduler = createPageRenderScheduler({
  pageIds: Object.keys(tocByPage),
  getActivePage: () => currentPage,
  renderChrome: () => {
    updatePageVisibility();
    renderDate();
    renderToc(currentPage);
    renderQuickFilters();
    renderSearchStatus();
  },
  renderPage: pageId => {
    PAGE_RENDERERS[pageId]?.();
  }
});

function resetPageIndex(...names) {
  names.forEach(name => {
    pageIndex[name] = 1;
  });
}

function loadListPageSizeOverrides() {
  const overrides = {};
  Object.keys(core.DEFAULT_LIST_PAGE_SIZES).forEach(view => {
    overrides[view] = null;
  });
  try {
    const raw = localStorage.getItem(LIST_PAGE_SIZE_STORAGE_KEY);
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

function saveListPageSizeOverrides() {
  try {
    localStorage.setItem(LIST_PAGE_SIZE_STORAGE_KEY, JSON.stringify(listPageSizeOverrides));
  } catch {
    // Ignore write failures.
  }
}

function loadKanjiWordLimitSetting() {
  let raw = null;
  try {
    raw = localStorage.getItem(KANJI_WORD_LIMIT_STORAGE_KEY);
  } catch {
    // localStorage unavailable - use the default.
  }
  const limit = core.resolveKanjiWordLimit(raw);
  return limit === Infinity ? "all" : String(limit);
}

function saveKanjiWordLimitSetting() {
  try {
    localStorage.setItem(KANJI_WORD_LIMIT_STORAGE_KEY, kanjiWordLimitSetting);
  } catch {
    // Ignore write failures.
  }
}

function loadQuizSettings() {
  let raw = null;
  try {
    raw = localStorage.getItem(QUIZ_SETTINGS_STORAGE_KEY);
  } catch {
    // localStorage unavailable - use defaults.
  }
  return core.resolveQuizSettings(raw);
}

function saveQuizSettings() {
  try {
    localStorage.setItem(QUIZ_SETTINGS_STORAGE_KEY, JSON.stringify({
      questionFontSize: quizQuestionFontSize,
      reflectInReview: quizReflectInReview,
      sessionSize: quizSessionSize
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

const PAGINATED_LIST_RENDERERS = {
  sentences: () => renderSentences(),
  words: () => renderWords(),
  grammar: () => renderCards("grammar", "grammarCards"),
  expression: () => renderCards("expression", "expressionCards"),
  kanji: () => renderKanji(),
  notes: () => notesController.renderNotes()
};

function changePage(pageName, direction) {
  if (!pageName || !(pageName in pageIndex)) {
    return;
  }
  pageIndex[pageName] = (pageIndex[pageName] || 1) + (direction === "next" ? 1 : -1);
  PAGINATED_LIST_RENDERERS[pageName]?.();
}

function bindEvents() {
  document.querySelectorAll(".tab").forEach(tab => {
    tab.addEventListener("click", () => openPage(tab.dataset.page));
  });

  document.body.addEventListener("click", async event => {
    const speakTarget = event.target.closest("[data-speak-text]");
    if (speakTarget) {
      if (speakTarget.closest("summary")) {
        // Don't also toggle the 문장 노트 row the button sits in.
        event.preventDefault();
      }
      speak(speakTarget.dataset.speakText);
      return;
    }

    const openTarget = event.target.closest("[data-open-page]");
    if (openTarget) {
      openPage(openTarget.dataset.openPage);
      return;
    }

    const filterTarget = event.target.closest("[data-filter]");
    if (filterTarget) {
      applyQuickFilter(filterTarget.dataset.filter);
      return;
    }

    const pageNavTarget = event.target.closest("[data-page-nav]");
    if (pageNavTarget) {
      changePage(pageNavTarget.dataset.pageName, pageNavTarget.dataset.pageNav);
      return;
    }

    const calendarTarget = event.target.closest("[data-calendar-date]");
    if (calendarTarget) {
      selectedDate = calendarTarget.dataset.calendarDate;
      calendarMonth = selectedDate.slice(0, 7);
      await refreshState();
      return;
    }

    const taskTarget = event.target.closest("[data-toggle-task]");
    if (taskTarget) {
      await todayController.toggleTask(taskTarget.dataset.toggleTask);
      return;
    }

    const weakToggle = event.target.closest("[data-weak-toggle]");
    if (weakToggle) {
      const kind = weakToggle.dataset.weakToggle;
      if (kind in weakOnly) {
        weakOnly[kind] = !weakOnly[kind];
        resetPageIndex(kind === "word" ? "words" : "kanji");
        if (kind === "word") {
          renderWords();
        } else {
          renderKanji();
        }
      }
      return;
    }

    const wordSortTarget = event.target.closest("[data-word-sort]");
    if (wordSortTarget) {
      wordSort = core.nextWordSort(wordSort, wordSortTarget.dataset.wordSort);
      resetPageIndex("words");
      renderWords();
      return;
    }

    const addTarget = event.target.closest("[data-add-item]");
    if (addTarget) {
      itemDialogs.openAddItemDialog(addTarget.dataset.kind);
      return;
    }

    const editTarget = event.target.closest("[data-edit-item]");
    if (editTarget) {
      itemDialogs.openEditItemDialog(editTarget.dataset.editItem);
      return;
    }

    const cardOpenTarget = event.target.closest("[data-note-card-open-title]");
    if (cardOpenTarget) {
      openCardPage(cardOpenTarget.dataset.noteCardOpenKind, cardOpenTarget.dataset.noteCardOpenTitle);
      return;
    }

    const cardTarget = event.target.closest("[data-note-card-title]");
    if (cardTarget) {
      notesController.toggleNoteCardPopover(cardTarget);
      return;
    }

    // Any other click outside the card preview dismisses it.
    if (!event.target.closest("#noteCardPopover")) {
      notesController.hideNoteCardPopover();
    }

    const linkAddTarget = event.target.closest("[data-note-link-add-title]");
    if (linkAddTarget) {
      notesController.addNoteEditorLink({ kind: linkAddTarget.dataset.noteLinkAddKind, title: linkAddTarget.dataset.noteLinkAddTitle });
      return;
    }

    const linkRemoveTarget = event.target.closest("[data-note-link-remove-title]");
    if (linkRemoveTarget) {
      notesController.removeNoteEditorLink(
        { kind: linkRemoveTarget.dataset.noteLinkRemoveKind, title: linkRemoveTarget.dataset.noteLinkRemoveTitle },
        linkRemoveTarget.dataset.noteLinkOrigin
      );
      return;
    }

    const linkRestoreTarget = event.target.closest("[data-note-link-restore-title]");
    if (linkRestoreTarget) {
      notesController.restoreNoteEditorLink({ kind: linkRestoreTarget.dataset.noteLinkRestoreKind, title: linkRestoreTarget.dataset.noteLinkRestoreTitle });
      return;
    }

    // A row's ⋯ menu closes on any click that is not on its own toggle.
    document.querySelectorAll("details.notebook-menu[open]").forEach(menu => {
      if (!menu.querySelector("summary").contains(event.target)) {
        menu.open = false;
      }
    });

    const pinNoteTarget = event.target.closest("[data-pin-note]");
    if (pinNoteTarget) {
      await notesController.toggleNotePinned(pinNoteTarget.dataset.pinNote);
      return;
    }

    const duplicateNoteTarget = event.target.closest("[data-duplicate-note]");
    if (duplicateNoteTarget) {
      await notesController.duplicateNote(duplicateNoteTarget.dataset.duplicateNote);
      return;
    }

    const openNoteTarget = event.target.closest("[data-open-note]");
    if (openNoteTarget) {
      notesController.openNote(openNoteTarget.dataset.openNote);
      return;
    }

    const editNoteTarget = event.target.closest("[data-edit-note]");
    if (editNoteTarget) {
      notesController.openNoteEditor(editNoteTarget.dataset.editNote);
      return;
    }

    const deleteNoteTarget = event.target.closest("[data-delete-note]");
    if (deleteNoteTarget) {
      await notesController.deleteNote(deleteNoteTarget.dataset.deleteNote);
      return;
    }

    if (event.target.closest("[data-notes-back]")) {
      notesController.showNotesList();
      return;
    }

    const notePaneTarget = event.target.closest("[data-note-pane]");
    if (notePaneTarget) {
      notesController.setNoteEditorPane(notePaneTarget.dataset.notePane);
      return;
    }

    const cardFilterTarget = event.target.closest("[data-card-filter]");
    if (cardFilterTarget) {
      const { cardKind, cardFilter, cardValue } = cardFilterTarget.dataset;
      cardFilters[cardKind][cardFilter] = cardValue;
      resetPageIndex(cardKind);
      renderCards(cardKind, CARD_TARGETS[cardKind]);
      document.querySelector(`[data-card-kind="${cardKind}"][data-card-filter="${cardFilter}"][data-card-value="${cardValue}"]`)?.focus();
      return;
    }

    const deleteTarget = event.target.closest("[data-delete-item]");
    if (deleteTarget) {
      await itemDialogs.deleteItem(deleteTarget.dataset.deleteItem);
      return;
    }

    const reviewKindTarget = event.target.closest("[data-review-kind]");
    if (reviewKindTarget) {
      reviewController.setReviewKindFilter(reviewKindTarget.dataset.reviewKind);
      return;
    }

    const reviewRevealTarget = event.target.closest("[data-review-reveal]");
    if (reviewRevealTarget) {
      reviewController.revealReviewItem(reviewRevealTarget.dataset.reviewReveal);
      return;
    }

    const reviewIntervalTarget = event.target.closest("[data-review-item][data-review-value]");
    if (reviewIntervalTarget) {
      await reviewController.saveReviewInterval(
        reviewIntervalTarget.dataset.reviewItem,
        reviewIntervalTarget.dataset.reviewValue,
        { fromKeyboard: event.detail === 0 }
      );
      return;
    }

    const kanjiWordsTarget = event.target.closest("[data-show-kanji-words]");
    if (kanjiWordsTarget) {
      WORD_FILTER_IDS.forEach(id => { byId(id).value = ""; });
      setSearch(kanjiWordsTarget.dataset.showKanjiWords);
      openPage("words");
      return;
    }

    const jumpTarget = event.target.closest("[data-jump-sentence]");
    if (jumpTarget) {
      jumpToSentence(jumpTarget.dataset.jumpSentence, jumpTarget.dataset.sourceDate || selectedDate);
      return;
    }

    const registerSentenceTarget = event.target.closest("[data-register-sentence]");
    if (registerSentenceTarget) {
      const entry = (state.allDailyEntries || state.dailyEntries).find(candidate => candidate.id === registerSentenceTarget.dataset.registerSentence);
      if (entry) {
        await todayController.registerEntries(sentenceRegistrationTargets(entry).map(target => target.id), { quiet: true });
      }
      return;
    }

    const sentenceFilterTarget = event.target.closest("[data-sentence-status], [data-sentence-period]");
    if (sentenceFilterTarget) {
      const name = sentenceFilterTarget.dataset.sentenceStatus ? "status" : "period";
      setSentenceFilter(name, sentenceFilterTarget.dataset.sentenceStatus || sentenceFilterTarget.dataset.sentencePeriod);
      return;
    }

    const studyDateTarget = event.target.closest("[data-open-study-date]");
    if (studyDateTarget && studyDateTarget.dataset.openStudyDate) {
      selectedDate = studyDateTarget.dataset.openStudyDate;
      calendarMonth = selectedDate.slice(0, 7);
      await refreshState();
      openPage("today");
      return;
    }

    if (event.target.closest("[data-clear-search]")) {
      clearSearch();
      return;
    }

    const revealTarget = event.target.closest("[data-reveal-meaning]");
    if (revealTarget && byId("sentenceCards").classList.contains("hide-meaning")) {
      revealTarget.classList.toggle("revealed");
      return;
    }

    const registerDailyTarget = event.target.closest("[data-register-daily-entry]");
    if (registerDailyTarget) {
      await todayController.registerEntries([registerDailyTarget.dataset.registerDailyEntry], { quiet: true });
      return;
    }

    const deleteDailyTarget = event.target.closest("[data-delete-daily-entry]");
    if (deleteDailyTarget) {
      await todayController.deleteDailyEntry(deleteDailyTarget.dataset.deleteDailyEntry);
      return;
    }

    const noteQuizTarget = event.target.closest("[data-note-quiz-kind]");
    if (noteQuizTarget) {
      startNoteQuiz(noteQuizTarget.dataset.noteQuizNote, noteQuizTarget.dataset.noteQuizKind);
      return;
    }

    const openQuizNoteTarget = event.target.closest("[data-quiz-open-note]");
    if (openQuizNoteTarget) {
      openNoteFromQuiz(openQuizNoteTarget.dataset.quizOpenNote);
      return;
    }

    const quizTarget = event.target.closest("[data-quiz-kind]");
    if (quizTarget) {
      const replay = Boolean(quizTarget.closest(".word-quiz-panel"));
      const scope = replay ? quizScopeOf(quizTarget.dataset.quizKind, quizCtx()) : null;
      if (scope) {
        replayScopedQuiz(scope, quizTarget.dataset.quizKind);
      } else {
        startQuiz(quizTarget.dataset.quizKind);
      }
      return;
    }

    const wordChoice = event.target.closest("[data-word-quiz-choice]");
    if (wordChoice && wordQuiz.question && !wordQuiz.answered) {
      await submitQuizChoice("word", wordChoice.dataset.wordQuizChoice);
      return;
    }

    const kanjiChoice = event.target.closest("[data-kanji-quiz-choice]");
    if (kanjiChoice && kanjiQuiz.question && !kanjiQuiz.answered) {
      await submitQuizChoice("kanji", kanjiChoice.dataset.kanjiQuizChoice);
      return;
    }

    const sentenceChoice = event.target.closest("[data-sentence-quiz-choice]");
    if (sentenceChoice && sentenceQuiz.question && !sentenceQuiz.answered) {
      submitSentenceQuizChoiceImpl(sentenceChoice.dataset.sentenceQuizChoice, quizCtx());
      return;
    }

    const nextQuizTarget = event.target.closest("[data-quiz-next]");
    if (nextQuizTarget) {
      nextQuizQuestionImpl(nextQuizTarget.dataset.quizNext, quizCtx());
      return;
    }

    if (event.target.closest("[data-quiz-exit]")) {
      exitQuizSession();
    }
  });

  // Debounced, and never mid-IME-composition (Japanese/Korean input fires
  // `input` for every uncommitted syllable); compositionend commits it.
  const searchInput = byId("globalSearch");
  searchInput.addEventListener("compositionstart", () => { searchComposing = true; });
  searchInput.addEventListener("compositionend", () => {
    searchComposing = false;
    scheduleSearch(searchInput.value, 0);
  });
  searchInput.addEventListener("input", event => {
    syncSearchClearButton();
    if (searchComposing || event.isComposing) {
      return;
    }
    scheduleSearch(event.target.value, SEARCH_DEBOUNCE_MS);
  });

  WORD_FILTER_IDS.forEach(id => {
    byId(id).addEventListener("change", () => {
      resetPageIndex("words");
      renderWords();
    });
  });
  byId("quizWeakOnlyCheckbox").addEventListener("change", event => {
    quizWeakOnly = event.target.checked;
    renderQuizAvailability();
  });
  byId("wordFilterResetBtn").addEventListener("click", () => {
    weakOnly.word = false;
    WORD_FILTER_IDS.forEach(id => { byId(id).value = ""; });
    resetPageIndex("words");
    renderWords();
  });
  document.body.addEventListener("change", async event => {
    const reviewSelect = event.target.closest("[data-review-select]");
    if (reviewSelect) {
      state = await store.updateItemReview(reviewSelect.dataset.reviewSelect, reviewSelect.value, selectedDate);
      renderAll();
    }
  });
  CARD_KINDS.forEach(kind => {
    byId(`${kind}Sort`).addEventListener("change", event => {
      cardSort[kind] = core.normalizeStudyCardSort(event.target.value);
      resetPageIndex(kind);
      renderCards(kind, CARD_TARGETS[kind]);
    });
  });
  KANJI_FILTER_IDS.forEach(id => {
    byId(id).addEventListener("change", () => {
      resetPageIndex("kanji");
      renderKanji();
    });
  });
  byId("kanjiFilterResetBtn").addEventListener("click", () => {
    weakOnly.kanji = false;
    KANJI_FILTER_IDS.forEach(id => { byId(id).value = ""; });
    resetPageIndex("kanji");
    renderKanji();
  });

  toast.bind();
  confirmModal.bind();
  taskModal.bind();
  itemModal.bind();
  itemDialogs.bindEvents();
  reviewController.bindEvents();
  notesController.bindEvents();
  todayController.bindEvents();
  backupController.bindEvents();

  byId("homeSentenceRefreshBtn").addEventListener("click", () => renderHomeSentence({ reroll: true }));
  byId("registerSentencesBtn").addEventListener("click", registerVisibleSentences);
  byId("sentenceHideMeaning").addEventListener("change", event => {
    byId("sentenceCards").classList.toggle("hide-meaning", event.target.checked);
  });
  document.addEventListener("keydown", handleQuizKeydown);
  byId("googleSignInBtn").addEventListener("click", signInWithGoogle);
  byId("googleSignOutBtn").addEventListener("click", signOutOfAccount);
  byId("syncRetryBtn").addEventListener("click", retrySync);

  document.querySelectorAll("input[name='wordQuizMode']").forEach(input => {
    input.addEventListener("change", event => {
      wordQuizMode = event.target.value;
      wordQuiz = emptyQuiz();
      renderWordQuiz();
      renderQuizAvailability();
    });
  });

  document.querySelectorAll("input[name='kanjiQuizMode']").forEach(input => {
    input.addEventListener("change", event => {
      kanjiQuizMode = event.target.value;
      kanjiQuiz = emptyQuiz();
      renderKanjiQuiz();
      renderQuizAvailability();
    });
  });

  byId("quizQuestionFontSizeRange").addEventListener("input", event => {
    quizQuestionFontSize = core.clampQuizQuestionFontSize(event.target.value);
    saveQuizSettings();
    renderQuizSettings();
    flashSaved(event.target);
  });

  byId("quizSessionSizeInput").addEventListener("change", event => {
    quizSessionSize = core.clampQuizSessionSize(event.target.value);
    saveQuizSettings();
    renderQuizSettings();
    flashSaved(event.target);
  });

  byId("quizReflectInReviewCheckbox").addEventListener("change", event => {
    quizReflectInReview = event.target.checked;
    saveQuizSettings();
    renderScheduler.markDirty("quiz");
    if (currentPage === "quiz") {
      renderScheduler.flushPage("quiz");
    }
    flashSaved(event.target);
  });

  document.querySelectorAll("[data-list-page-size-view]").forEach(select => {
    select.addEventListener("change", event => {
      const view = event.target.dataset.listPageSizeView;
      listPageSizeOverrides[view] = event.target.value ? Number(event.target.value) : null;
      saveListPageSizeOverrides();
      flashSaved(event.target);
      resetPageIndex(view);
      const targetPage = VIEW_TO_PAGE_ID[view];
      if (targetPage) {
        renderScheduler.markDirty(targetPage);
        if (currentPage === targetPage) {
          renderScheduler.flushPage(targetPage);
        }
      }
    });
  });

  byId("kanjiWordLimit").addEventListener("change", event => {
    kanjiWordLimitSetting = event.target.value;
    saveKanjiWordLimitSetting();
    flashSaved(event.target);
    renderListPageSizeSettings();
    renderScheduler.markDirty("kanji", "quiz");
    if (currentPage === "kanji" || currentPage === "quiz") {
      renderScheduler.flushPage(currentPage);
    }
  });

  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !document.querySelector("dialog[open]")) {
      const searchInputEl = byId("globalSearch");
      if (event.target === searchInputEl ? searchInputEl.value : searchTerm) {
        event.preventDefault();
        clearSearch();
        searchInputEl.focus();
        return;
      }
    }
    if (event.ctrlKey && event.key.toLowerCase() === "k") {
      event.preventDefault();
      byId("globalSearch").focus();
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z"
      && !document.querySelector("dialog[open]")
      && !(currentPage === "notes" && notesController.getView() === "edit")
      && !event.target?.closest?.("input, textarea, select, [contenteditable='true']")) {
      if (currentPage === "review" && reviewController.hasUndo()) {
        event.preventDefault();
        reviewController.undoReviewInterval();
      } else if (deleteUndoToken) {
        event.preventDefault();
        toast.triggerAction();
      }
    }
    if (event.ctrlKey && event.key.toLowerCase() === "n" && !document.querySelector("dialog[open]")) {
      event.preventDefault();
      itemDialogs.openAddItemDialog("word");
    }
  });
}

function renderAll() {
  renderScheduler.invalidateAll();
}

async function refreshState(studyDate = selectedDate) {
  state = await store.getState(studyDate);
  selectedDate = state.selectedDate;
  calendarMonth = selectedDate.slice(0, 7);
  renderAll();
}

function renderHome() {
  applyPagePatch(renderHomePage({
    overview: core.homeOverview(state),
    reviewOptions,
    helpers: renderHelpers({ marks: false })
  }));
  renderHomeSentence();
}

function renderHomeSentence({ reroll = false } = {}) {
  const entries = state.allDailyEntries || state.dailyEntries;
  const sentence = core.pickRandomSentence(entries, Math.random, reroll ? { excludeId: homeSentenceEntryId } : {});
  homeSentenceEntryId = sentence ? sentence.id : null;
  applyPagePatch(renderHomeSentencePanel({
    sentence,
    helpers: renderHelpers({ marks: false })
  }));
}

function renderTasks() {
  applyPagePatch(renderTasksPage({
    tasks: state.tasks.filter(task => !task.studyDate || task.studyDate === selectedDate),
    helpers: renderHelpers({ marks: false })
  }));
}

function renderSources() {
  applyPagePatch(renderSourcesPage({
    sources: items("source"),
    helpers: renderHelpers()
  }));
}

function renderSentences() {
  const helpers = {
    ...renderHelpers(),
    linkedEntriesForSentence: linkedEntriesForAnySentence
  };
  const { sentenceEntries, pending, filtered } = sentenceNoteEntries();
  const paged = paginate(filtered, pageIndex.sentences, pageSizeFor("sentences"));
  pageIndex.sentences = paged.page;
  applyPagePatch(renderSentencesPage({
    sentences: paged.pageItems,
    summary: {
      total: sentenceEntries.length,
      pending: filtered.filter(entry => pending.has(entry)).length,
      shown: filtered.length
    },
    helpers
  }));
  applyPagePatch({
    html: {
      sentencePagination: paginationControls({ page: paged.page, totalPages: paged.totalPages, pageName: "sentences" })
    }
  });
}

// 문장 노트 list: search-matched sentences, newest study date first (same-date
// sentences keep their stored order), then the status/period filters.
function sentenceNoteEntries() {
  const sentenceEntries = core.rootSentenceEntries(allDailyEntriesForSentences())
    .map((entry, index) => ({ entry, index }))
    .sort((left, right) => String(right.entry.studyDate || "").localeCompare(String(left.entry.studyDate || "")) || left.index - right.index)
    .map(({ entry }) => entry);
  const pending = new Set(sentenceEntries.filter(entry => sentenceRegistrationTargets(entry).length));
  const filtered = sentenceEntries.filter(entry =>
    sentenceMatchesPeriod(entry) &&
    (sentenceStatusFilter === "all" || (sentenceStatusFilter === "pending") === pending.has(entry))
  );
  return { sentenceEntries, pending, filtered };
}

function sentenceRegistrationTargets(entry) {
  const children = ["word", "grammar", "expression"].flatMap(kind => linkedEntriesForAnySentence(kind, entry.id));
  return [entry, ...children].filter(item => core.entryNeedsRegistration(item));
}

function sentenceMatchesPeriod(entry) {
  if (sentencePeriodFilter === "all") {
    return true;
  }
  const studyDate = entry.studyDate || "";
  const today = todayKey();
  if (sentencePeriodFilter === "month") {
    return studyDate.slice(0, 7) === today.slice(0, 7);
  }
  const weekStart = new Date(`${today}T00:00:00`);
  weekStart.setDate(weekStart.getDate() - 6);
  return studyDate >= toDateKey(weekStart) && studyDate <= today;
}

function setSentenceFilter(name, value) {
  if (name === "status") {
    sentenceStatusFilter = value;
  } else {
    sentencePeriodFilter = value;
  }
  document.querySelectorAll(`[data-sentence-${name}]`).forEach(button => {
    const active = button.dataset[name === "status" ? "sentenceStatus" : "sentencePeriod"] === value;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  resetPageIndex("sentences");
  if (currentPage === "sentences") {
    renderSentences();
  } else {
    renderScheduler.markDirty("sentences");
  }
}

async function registerVisibleSentences() {
  const targets = sentenceNoteEntries().filtered.flatMap(sentenceRegistrationTargets);
  if (!targets.length) {
    toast.show("등록할 문장이 없습니다.", { tone: "info" });
    return;
  }
  await todayController.registerEntries([...new Set(targets.map(entry => entry.id))]);
}

function renderWordFilters() {
  renderSelectOptions("wordPartFilter", "전체 품사", partOptions);
  renderSelectOptions("wordScriptFilter", "전체 문자", scriptOptions);
  renderSelectOptions("wordReviewFilter", "전체 복습", reviewOptions);
}

function renderKanjiFilters() {
  renderSelectOptions("kanjiReviewFilter", "전체 복습 상태", reviewOptions);
}

function syncWeakToggle(kind) {
  const count = core.weakItems(state.items, kind).length;
  if (!count) {
    weakOnly[kind] = false;
  }
  const label = kind === "word" ? "약한 단어" : "약한 한자";
  const button = byId(`${kind}WeakToggle`);
  if (button) {
    button.textContent = `${label} ${count}`;
    button.disabled = !count;
    button.setAttribute("aria-pressed", String(weakOnly[kind]));
    button.classList.toggle("active", weakOnly[kind]);
  }
  return count;
}

function renderWords() {
  const part = byId("wordPartFilter").value;
  const script = byId("wordScriptFilter").value;
  const review = byId("wordReviewFilter").value;
  const source = byId("wordSourceFilter").value;
  const words = items("word");
  syncWeakToggle("word");
  const rows = core.sortWords(words.filter(item => {
    const fromSentence = core.uniqueSourceSentences(item.sourceSentences).length > 0;
    return (!weakOnly.word || core.isWeakItem(item)) &&
      (!part || item.part === part) &&
      (!script || item.script === script) &&
      (!review || (item.review || "대기") === review) &&
      (!source || (source === "sentence") === fromSentence);
  }), wordSort);
  const paged = paginate(rows, pageIndex.words, pageSizeFor("words"));
  pageIndex.words = paged.page;
  const filtering = weakOnly.word || WORD_FILTER_IDS.some(id => byId(id).value);
  renderWordSortHeaders();
  applyPagePatch(renderWordsPage({
    rows: paged.pageItems,
    reviewOptions,
    emptyMessage: words.length
      ? "조건에 맞는 단어가 없습니다."
      : "아직 등록된 단어가 없습니다. 오늘 공부에서 문장을 등록하거나 + 단어 추가로 직접 넣어 보세요.",
    helpers: renderHelpers()
  }));
  applyPagePatch({
    text: {
      wordTotalCount: `${words.length}개`,
      wordFilterSummary: [
        filtering || searchTerm ? `${rows.length}개 표시` : "",
        wordSort.key || !rows.length ? "" : "최근 등록순"
      ].filter(Boolean).join(" · ")
    },
    hidden: {
      wordFilterResetBtn: !filtering
    },
    html: {
      wordsPagination: paginationControls({ page: paged.page, totalPages: paged.totalPages, pageName: "words" })
    }
  });
}

function segmentedGroup(kind, filter, options, selected) {
  return options.map(([value, label, count]) => {
    const active = selected === value;
    const empty = count === 0 && !active;
    return `<button class="segmented-btn ${active ? "active" : ""} ${empty ? "is-empty" : ""}" type="button" data-card-kind="${kind}" data-card-filter="${filter}" data-card-value="${value}" aria-pressed="${active}">${label}${count === undefined ? "" : ` <span class="count">${count}</span>`}</button>`;
  }).join("");
}

function renderCards(kind, targetId) {
  const { review, source } = cardFilters[kind];
  const filtering = Boolean(review || source);
  const visible = items(kind);
  const counts = core.studyCardFilterCounts(visible);
  const rows = core.sortStudyCards(
    visible.filter(item => core.matchesStudyCardFilters(item, { review, source })),
    cardSort[kind]
  );
  const paged = paginate(rows, pageIndex[kind], pageSizeFor(kind));
  pageIndex[kind] = paged.page;
  const total = core.itemsByKind(state.items, kind).length;
  applyPagePatch(renderStudyCardsPage({
    targetId,
    list: paged.pageItems,
    reviewOptions,
    emptyMessage: total
      ? `조건에 맞는 ${CARD_LABELS[kind]}이 없습니다.`
      : kind === "grammar"
        ? "아직 등록된 문법이 없습니다. 오늘 공부에서 문장과 함께 등록하거나 + 문법 추가로 직접 넣어 보세요."
        : "아직 등록된 표현이 없습니다. 오늘 공부에서 문장과 함께 등록하거나 + 표현 추가로 직접 넣어 보세요.",
    helpers: renderHelpers()
  }));
  applyPagePatch({
    text: {
      [`${kind}TotalCount`]: `${total}개`,
      [`${kind}FilterSummary`]: filtering || searchTerm ? `${rows.length}개 표시` : ""
    },
    html: {
      [`${kind}ReviewTabs`]: segmentedGroup(kind, "review", [
        ["", "전체", counts.review.all],
        ["due", "복습 필요", counts.review.due],
        ["scheduled", "예정", counts.review.scheduled]
      ], review),
      [`${kind}SourceTabs`]: segmentedGroup(kind, "source", [
        ["", "전체", undefined],
        ["sentence", "문장", counts.source.sentence],
        ["manual", "직접 추가", counts.source.manual]
      ], source),
      [`${kind}Pagination`]: paginationControls({ page: paged.page, totalPages: paged.totalPages, pageName: kind })
    }
  });
  const sortSelect = byId(`${kind}Sort`);
  if (sortSelect.value !== cardSort[kind]) {
    sortSelect.value = cardSort[kind];
  }
}

// Word items that use `kanjiItem`, newest first (state.items is kept newest
// first): the word's `kanji` field names the character, falling back to the
// word title itself.
function wordsUsingKanji(kanjiItem, words) {
  const char = kanjiItem.title;
  if (!char) {
    return [];
  }
  return words.filter(word => String(word.kanji || "").includes(char) || String(word.title || "").includes(char));
}

function renderKanji() {
  const review = byId("kanjiReviewFilter").value;
  const meaningFilter = byId("kanjiMeaningFilter").value;
  const filtering = Boolean(review || meaningFilter || weakOnly.kanji);
  const words = core.itemsByKind(state.items, "word");
  const total = core.itemsByKind(state.items, "kanji").length;
  syncWeakToggle("kanji");
  const rows = items("kanji").filter(item =>
    (!weakOnly.kanji || core.isWeakItem(item)) &&
    (!review || (item.review || "대기") === review) &&
    (!meaningFilter || (meaningFilter === "empty") === !String(item.meaning || "").trim()));
  const paged = paginate(rows, pageIndex.kanji, pageSizeFor("kanji"));
  pageIndex.kanji = paged.page;
  applyPagePatch(renderKanjiPage({
    kanji: paged.pageItems,
    reviewOptions,
    wordsFor: item => wordsUsingKanji(item, words),
    wordLimit: core.resolveKanjiWordLimit(kanjiWordLimitSetting),
    emptyMessage: total
      ? "조건에 맞는 한자가 없습니다."
      : "아직 등록된 한자가 없습니다. 오늘 공부에서 단어에 한자=雨(비 우)를 적어 등록하면 자동으로 모이고, + 한자 추가로 직접 넣을 수도 있습니다.",
    helpers: renderHelpers()
  }));
  applyPagePatch({
    text: {
      kanjiTotalCount: `${total}개`,
      kanjiFilterSummary: [
        filtering || searchTerm ? `${rows.length}개 표시` : "",
        rows.length ? "최근 등록순" : ""
      ].filter(Boolean).join(" · ")
    },
    hidden: {
      kanjiFilterResetBtn: !filtering
    },
    html: {
      kanjiPagination: paginationControls({ page: paged.page, totalPages: paged.totalPages, pageName: "kanji" })
    }
  });
}

function currentItemById(id) {
  return state.items.find(item => item.id === id) || null;
}

function renderWordQuiz() {
  applyPagePatch(renderWordQuizPage({
    quiz: wordQuiz,
    itemById: currentItemById,
    showReviewChanges: quizReflectInReview,
    reviewOptions,
    helpers: renderHelpers({ marks: false })
  }));
  updateQuizSessionView();
}

function renderKanjiQuiz() {
  const words = core.itemsByKind(state.items, "word");
  applyPagePatch(renderKanjiQuizPage({
    quiz: kanjiQuiz,
    itemById: currentItemById,
    showReviewChanges: quizReflectInReview,
    reviewOptions,
    wordsFor: item => wordsUsingKanji(item, words),
    wordLimit: core.resolveKanjiWordLimit(kanjiWordLimitSetting),
    helpers: renderHelpers({ marks: false })
  }));
  updateQuizSessionView();
}

function renderSentenceQuiz() {
  const entries = state.allDailyEntries || state.dailyEntries || [];
  applyPagePatch(renderSentenceQuizPage({
    quiz: sentenceQuiz,
    itemById: id => entries.find(entry => entry.id === id) || null,
    showReviewChanges: quizReflectInReview,
    helpers: { ...renderHelpers({ marks: false }), linkedEntriesForSentence: linkedEntriesForAnySentence }
  }));
  updateQuizSessionView();
}

function updateQuizSessionView() {
  const grid = byId("quizSelectGrid");
  const header = byId("quizSelectHeader");
  if (!grid || !header) {
    return;
  }
  const sessionActive = Boolean(wordQuiz.session || kanjiQuiz.session || sentenceQuiz.session);
  grid.hidden = sessionActive;
  header.hidden = sessionActive;
  const weakOption = byId("quizWeakOption");
  if (weakOption) {
    weakOption.hidden = sessionActive;
  }
}

function renderQuizAvailability() {
  const entries = state.allDailyEntries || state.dailyEntries || [];
  const weak = core.weakQuizCounts({ items: state.items, entries });
  byId("quizWeakSummary").textContent = `단어 ${weak.word} · 한자 ${weak.kanji} · 문장 ${weak.sentence}`;
  byId("quizWeakOnlyCheckbox").checked = quizWeakOnly;
  Object.keys(QUIZ_UNIT_LABELS).forEach(quizKind => {
    const pool = byId(`quizPool-${quizKind}`);
    const startBtn = document.querySelector(`.quiz-start-btn[data-quiz-kind="${quizKind}"]`);
    if (!pool || !startBtn) {
      return;
    }
    const availability = core.quizAvailability({
      items: state.items,
      entries,
      quizKind,
      mode: quizKind === "kanji" ? kanjiQuizMode : wordQuizMode,
      onlyWeak: quizWeakOnly
    });
    const warning = availability.canStart ? "" : availability.reason === "weak"
      ? "약한 항목이 없습니다"
      : availability.reason === "count"
      ? `${QUIZ_UNIT_SUBJECT[quizKind]} ${availability.required}개 이상 필요합니다 (현재 ${availability.poolSize}개)`
      : `서로 다른 보기가 ${availability.required}개 이상 필요합니다 (현재 ${availability.distinctCount}개)`;
    pool.innerHTML = `<span>${quizWeakOnly ? "약한 " : ""}${QUIZ_UNIT_LABELS[quizKind]} ${quizWeakOnly ? availability.questionCount : availability.poolSize}개</span>${warning ? `<p class="quiz-card-warn">${escapeHtml(warning)}</p>` : ""}`;
    startBtn.disabled = !availability.canStart;
  });
}

// Quiz shortcuts: 1-4 pick a choice, Enter goes to the next question.
function handleQuizKeydown(event) {
  if (currentPage !== "quiz" || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) {
    return;
  }
  const target = event.target;
  if (target?.closest?.("input, textarea, select, [contenteditable='true']") || document.querySelector("dialog[open]")) {
    return;
  }
  const panels = [["word", "wordQuizPanel", wordQuiz], ["kanji", "kanjiQuizPanel", kanjiQuiz], ["sentence", "sentenceQuizPanel", sentenceQuiz]];
  const active = panels.find(([, , quiz]) => quiz.session && !quiz.session.finished && quiz.question);
  if (!active) {
    return;
  }
  const [, panelId, quiz] = active;
  const panel = byId(panelId);
  if (/^[1-4]$/.test(event.key) && !quiz.answered) {
    const choice = panel.querySelectorAll(".word-quiz-choice")[Number(event.key) - 1];
    if (choice && !choice.disabled) {
      event.preventDefault();
      choice.click();
    }
  } else if (event.key === "Enter" && quiz.answered && !event.repeat && !target?.closest?.("button, a")) {
    const next = panel.querySelector("[data-quiz-next]");
    if (next) {
      event.preventDefault();
      next.click();
    }
  }
}

function exitQuizSession() {
  exitQuizSessionImpl(quizCtx());
}

// "○○ 탭에서 보기" in the card preview: that kind's tab, searched for the card.
function openCardPage(kind, title) {
  notesController.hideNoteCardPopover();
  if (kind === "word") {
    WORD_FILTER_IDS.forEach(id => { byId(id).value = ""; });
  }
  setSearch(title);
  openPage(pageForKind(kind));
}

function renderStats() {
  applyPagePatch(renderStatsPage({
    stats: core.studyStats(state)
  }));
}

function renderQuickFilters() {
  applyPagePatch(renderQuickFiltersPage({
    counts: core.quickFilterCounts(state)
  }));
}

function renderQuizSettings() {
  applyQuizQuestionFontSize();
  applyPagePatch(renderQuizSettingsPage({ quizQuestionFontSize, quizSessionSize }));
  byId("quizReflectInReviewCheckbox").checked = quizReflectInReview;
}

function renderListPageSizeSettings() {
  const limitSelect = byId("kanjiWordLimit");
  if (limitSelect) {
    limitSelect.value = kanjiWordLimitSetting;
  }
  Object.keys(listPageSizeOverrides).forEach(view => {
    const select = byId(`listPageSize-${view}`);
    if (select) {
      select.value = listPageSizeOverrides[view] ? String(listPageSizeOverrides[view]) : "";
    }
  });
}

function renderAccountStatus() {
  renderAccountStatusImpl(syncCtx());
}

async function signInWithGoogle() {
  await signInWithGoogleImpl(syncCtx());
}

async function signOutOfAccount() {
  await signOutOfAccountImpl(syncCtx());
}

async function retrySync() {
  await retrySyncImpl(syncCtx());
}

function renderDate() {
  byId("todayDate").textContent = new Intl.DateTimeFormat("ko-KR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short"
  }).format(new Date());
}

function renderToc(pageId) {
  const noteToc = pageId === "notes" && notesController.getView() === "read"
    ? notesController.getNoteHeadings()
      .filter(heading => heading.level <= 3 && heading.text)
      .map(heading => [heading.id, heading.text, ""])
    : [];
  const tocItems = noteToc.length ? noteToc : filterTocForPlatform(tocByPage[pageId] || [], desktopApp);
  byId("tocList").innerHTML = tocItems.map((item, index) => `
    <a class="toc-item ${index === 0 ? "active" : ""}" href="#${escapeHtml(item[0])}">
      <span>${escapeHtml(item[1])}</span>
      ${item[2] ? `<span class="count">${item[2]}</span>` : ""}
    </a>
  `).join("");
}

function renderSelectOptions(selectId, allLabel, options) {
  const select = byId(selectId);
  const currentValue = select.value;
  select.innerHTML = [
    `<option value="">${allLabel}</option>`,
    ...options.map(option => `<option value="${escapeHtml(option)}">${escapeHtml(option)}</option>`)
  ].join("");
  select.value = options.includes(currentValue) ? currentValue : "";
}

function renderWordSortHeaders() {
  document.querySelectorAll("[data-word-sort]").forEach(button => {
    const isActive = button.dataset.wordSort === wordSort.key;
    button.classList.toggle("active", isActive && Boolean(wordSort.direction));
    button.setAttribute("aria-sort", isActive && wordSort.direction ? (wordSort.direction === "asc" ? "ascending" : "descending") : "none");
  });
  document.querySelectorAll("[data-word-sort-indicator]").forEach(indicator => {
    const isActive = indicator.dataset.wordSortIndicator === wordSort.key;
    indicator.textContent = isActive && wordSort.direction === "asc" ? "▲" : isActive && wordSort.direction === "desc" ? "▼" : "↕";
  });
}

function updatePageVisibility() {
  document.querySelectorAll(".page").forEach(page => {
    page.classList.toggle("hidden-page", page.id !== currentPage);
  });
  document.querySelectorAll(".tab").forEach(tab => {
    const active = tab.dataset.page === currentPage;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-current", active ? "page" : "false");
  });
  document.querySelector(".tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function openPage(pageId, { force = false } = {}) {
  if (!byId(pageId)) {
    return;
  }
  currentPage = pageId;
  notesController.hideNoteCardPopover();
  renderScheduler.activatePage(pageId, { force });
  // 검색 중에는 페이지 위의 검색 상태 칩이 가려지지 않게 그쪽으로 맞춘다.
  (searchTerm ? byId("searchStatus") : byId(pageId)).scrollIntoView({ block: "start" });
}

function applyQuickFilter(filter) {
  if (filter === "review") {
    setSearch("");
    openPage("review");
    return;
  }
  if (filter === "source") {
    setSearch("");
    WORD_FILTER_IDS.forEach(id => { byId(id).value = ""; });
    byId("wordSourceFilter").value = "sentence";
    renderScheduler.markDirty("words");
    openPage("words");
    return;
  }
  if (filter === "pending") {
    setSearch("");
    openPage("home");
    byId("home-today").scrollIntoView({ block: "start" });
  }
}

function startQuiz(kind) {
  startQuizSession(kind, quizCtx());
}

function noteQuizBlockedMessage(kind, availability) {
  const unit = QUIZ_UNIT_LABELS[kind];
  const detail = availability.reason === "count"
    ? `등록된 ${QUIZ_UNIT_SUBJECT[kind]} ${availability.required}개 이상 필요합니다 (현재 ${availability.poolSize}개)`
    : availability.reason === "distinct"
    ? `서로 다른 보기가 ${availability.required}개 이상 필요합니다 (현재 ${availability.distinctCount}개)`
    : availability.reason === "weak"
    ? `이 노트의 ${unit} 중 약한 항목이 없습니다. '약한 항목만 풀기'를 끄면 풀 수 있습니다.`
    : `이 노트에는 출제할 수 있는 ${unit} 카드가 없습니다. 뜻이 있는 ${unit} 카드를 연결해 보세요.`;
  return `${unit} 퀴즈를 시작할 수 없습니다.\n${detail}`;
}

function startNoteQuiz(noteId, kind) {
  const note = notesController.noteById(noteId);
  if (!note || !core.NOTE_QUIZ_KINDS.includes(kind)) {
    return;
  }
  const questionIds = core.noteQuizQuestionIds(note, state.items, kind);
  const availability = core.quizAvailability({
    items: state.items,
    entries: state.allDailyEntries || state.dailyEntries || [],
    quizKind: kind,
    mode: kind === "kanji" ? kanjiQuizMode : wordQuizMode,
    onlyWeak: quizWeakOnly,
    questionIds
  });
  if (!availability.canStart) {
    toast.show(noteQuizBlockedMessage(kind, availability), { tone: "info" });
    return;
  }
  if (currentPage !== "quiz") {
    openPage("quiz");
  }
  startQuizSession(kind, quizCtx(), {
    scope: { noteId: note.id, title: core.noteDisplayTitle(note), questionIds }
  });
}

function replayScopedQuiz(scope, kind) {
  if (scope.noteId && notesController.noteById(scope.noteId)) {
    startNoteQuiz(scope.noteId, kind);
  } else {
    startQuizSession(kind, quizCtx(), { scope });
  }
}

function openNoteFromQuiz(noteId) {
  exitQuizSessionImpl(quizCtx());
  notesController.selectNoteForReturn(noteId);
  renderScheduler.markDirty("notes");
  openPage("notes");
}

async function submitQuizChoice(kind, selectedAnswer) {
  await submitQuizChoiceImpl(kind, selectedAnswer, quizCtx());
}

function resetTransientUiState() {
  selectedDate = state.selectedDate;
  calendarMonth = selectedDate.slice(0, 7);
  searchTerm = "";
  wordSort = { key: "", direction: "" };
  wordQuiz = emptyQuiz();
  kanjiQuiz = emptyQuiz();
  reviewController.resetTransientState();
  deleteUndoToken = null;
  toast.hide("manual");
  byId("globalSearch").value = "";
}

// 원본 문장 링크: 문장 탭에서 해당 문장 카드를 펼쳐 보여 준다.
function jumpToSentence(id, sourceDate) {
  setSearch("");
  if (sentenceStatusFilter !== "all") {
    setSentenceFilter("status", "all");
  }
  if (sentencePeriodFilter !== "all") {
    setSentenceFilter("period", "all");
  }
  const index = sentenceNoteEntries().filtered.findIndex(entry => entry.id === id);
  if (index < 0) {
    selectedDate = sourceDate || selectedDate;
    calendarMonth = selectedDate.slice(0, 7);
    renderScheduler.markDirty("today");
    openPage("today");
    window.setTimeout(() => {
      byId(`daily-entry-${id}`)?.scrollIntoView({ block: "center" });
    }, 0);
    return;
  }
  pageIndex.sentences = Math.floor(index / pageSizeFor("sentences")) + 1;
  renderScheduler.markDirty("sentences");
  openPage("sentences");
  window.setTimeout(() => {
    const card = byId(`sentence-card-${id}`);
    if (!card) {
      return;
    }
    card.open = true;
    card.scrollIntoView({ block: "center" });
    card.classList.add("is-jump-target");
    window.setTimeout(() => card.classList.remove("is-jump-target"), 1600);
  }, 0);
}

function isNativePlatform() {
  return Boolean(Capacitor?.isNativePlatform?.());
}

function showSpeechNotice(message) {
  toast.show(message, { tone: "info", durationMs: 4200 });
}

const voicevoxProvider = createDesktopVoicevoxProvider(window.desktopBridge?.tts, {
  getSettings: () => loadVoicevoxPrefs()
});
const speechChain = createSpeechChain(selectSpeechProviders({
  desktopTts: desktopApp && Boolean(window.desktopBridge?.tts),
  isNative: isNativePlatform(),
  voicevox: voicevoxProvider,
  capacitor: createCapacitorProvider(TextToSpeech, { isNative: isNativePlatform }),
  browser: createBrowserProvider({ onMissingVoice: showSpeechNotice })
}), { onNotice: showSpeechNotice });

function speak(text) {
  return speechChain.speak(text);
}

function applyQuizQuestionFontSize() {
  document.documentElement.style.setProperty("--quiz-question-font-size", `${quizQuestionFontSize}px`);
}

function setSearch(value) {
  window.clearTimeout(searchTimer);
  searchTerm = String(value || "").trim();
  byId("globalSearch").value = searchTerm;
  resetPageIndex("sentences", "words", "grammar", "expression", "kanji", "notes");
  renderScheduler.markAllDirty();
  syncSearchClearButton();
}

function scheduleSearch(value, delay) {
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => {
    const next = String(value || "").trim();
    if (next === searchTerm) {
      return;
    }
    searchTerm = next;
    resetPageIndex("sentences", "words", "grammar", "expression", "kanji", "notes");
    renderAll();
  }, delay);
}

function clearSearch() {
  setSearch("");
  renderAll();
}

function syncSearchClearButton() {
  const button = byId("searchClearBtn");
  if (button) {
    button.hidden = !byId("globalSearch").value;
  }
}

function searchResultCount() {
  switch (currentPage) {
    case "sources": return items("source").length;
    case "sentences": return sentenceNoteEntries().filtered.length;
    case "words": return items("word").length;
    case "grammar": return items("grammar").length;
    case "expressions": return items("expression").length;
    case "kanji": return items("kanji").length;
    case "review": return core.reviewItems(state.items, searchTerm, reviewController.getKindFilter()).length;
    case "notes": return core.visibleNotes(notesController.allNotes(), searchTerm).length;
    default: return null;
  }
}

function renderSearchStatus() {
  syncSearchClearButton();
  let html = "";
  if (searchTerm) {
    const term = escapeHtml(searchTerm);
    const count = searchResultCount();
    html = currentPage === "home"
      ? `<span class="search-chip">'${term}' 검색 중 <button type="button" data-clear-search aria-label="검색 지우기">✕</button></span><span class="search-status-hint">단어·문장·문법·표현·한자 탭에서 결과를 확인하세요</span>`
      : `<span class="search-chip">'${term}' 검색 중${count === null ? "" : ` · ${count}건`} <button type="button" data-clear-search aria-label="검색 지우기">✕</button></span>`;
  }
  applyPagePatch({ html: { searchStatus: html }, hidden: { searchStatus: !searchTerm } });
}

function applyPagePatch(patch) {
  applySharedPagePatch(patch, { document });
}

// marks: false for tabs that search never filters (home, today, quiz), so
// they don't show stale search highlights.
function renderHelpers({ marks = true } = {}) {
  return {
    badgeClassByKind,
    core,
    escapeHtml,
    highlight: marks ? highlight : escapeHtml,
    isWeakItem: core.isWeakItem,
    kindLabels,
    reviewStatusText: core.reviewStatusText,
    sentenceMeaning,
    wordInfo: word => core.sentenceWordInfo(word, state.items)
  };
}

let sentenceMeaningIndex = { entries: null, map: new Map() };
function sentenceMeaning(id) {
  const entries = state.allDailyEntries || state.dailyEntries || [];
  if (sentenceMeaningIndex.entries !== entries) {
    sentenceMeaningIndex = {
      entries,
      map: new Map(entries.filter(entry => entry.meaning).map(entry => [entry.id, entry.meaning]))
    };
  }
  return sentenceMeaningIndex.map.get(id) || "";
}

function items(kind) {
  return core.itemsByKind(state.items, kind, searchTerm);
}

function dailyEntriesForSelectedDate() {
  return state.dailyEntries.filter(entry => !entry.studyDate || entry.studyDate === selectedDate);
}

function allDailyEntriesForSentences() {
  const entries = state.allDailyEntries || state.dailyEntries;
  if (!searchTerm) {
    return entries;
  }
  return entries.filter(entry => {
    const children = ["word", "grammar", "expression", "kanji"]
      .flatMap(kind => linkedEntriesForAnySentence(kind, entry.id));
    return core.matchesSearchText(
      [entry, ...children].map(row => [row.title, row.reading, row.meaning].join(" ")).join(" "),
      searchTerm
    );
  });
}

function dailyEntriesByKind(kind) {
  return core.dailyEntriesByKind(dailyEntriesForSelectedDate(), kind);
}

function linkedEntriesForSentence(kind, sentenceId) {
  return core.linkedEntriesForSentence(dailyEntriesForSelectedDate(), kind, sentenceId);
}

function linkedEntriesForAnySentence(kind, sentenceId) {
  return core.linkedEntriesForSentence(state.allDailyEntries || state.dailyEntries, kind, sentenceId);
}

function pageForKind(kind) {
  if (kind === "source") {
    return "sources";
  }
  if (kind === "expression") {
    return "expressions";
  }
  return kind === "word" ? "words" : kind;
}

function nextId(prefix) {
  if (globalThis.crypto?.randomUUID) {
    return `${prefix}-${globalThis.crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function highlight(value) {
  const text = String(value ?? "");
  const ranges = searchTerm ? core.searchHighlightRanges(text, searchTerm) : [];
  if (!ranges.length) {
    return escapeHtml(text);
  }
  let html = "";
  let cursor = 0;
  ranges.forEach(([start, end]) => {
    html += escapeHtml(text.slice(cursor, start));
    html += `<mark class="search-hit">${escapeHtml(text.slice(start, end))}</mark>`;
    cursor = end;
  });
  return html + escapeHtml(text.slice(cursor));
}

function quizCtx() {
  return {
    byId,
    getState: () => state,
    setState: nextState => { state = nextState; },
    store,
    selectedDate,
    wordQuizMode,
    kanjiQuizMode,
    quizReflectInReview,
    quizSessionSize,
    quizWeakOnly,
    today: todayKey(),
    getWordQuiz: () => wordQuiz,
    setWordQuiz: nextQuiz => { wordQuiz = nextQuiz; },
    getKanjiQuiz: () => kanjiQuiz,
    setKanjiQuiz: nextQuiz => { kanjiQuiz = nextQuiz; },
    getSentenceQuiz: () => sentenceQuiz,
    setSentenceQuiz: nextQuiz => { sentenceQuiz = nextQuiz; },
    speak,
    renderWordQuiz,
    renderKanjiQuiz,
    renderSentenceQuiz,
    renderAll
  };
}

function syncCtx() {
  return {
    byId,
    sync,
    syncCoordinator,
    getAccountSession: () => accountSession,
    setAccountSession: nextSession => { accountSession = nextSession; },
    getAiSentenceAnalysisEnabled: () => todayController.getAiSentenceAnalysisEnabled(),
    setAiSentenceAnalysisEnabled: enabled => todayController.setAiSentenceAnalysisEnabled(enabled),
    updateDailyEntryPlaceholder: () => todayController.updateDailyEntryPlaceholder(),
    renderAccountStatus,
    getState: () => state,
    setState: nextState => { state = nextState; },
    getSelectedDate: () => selectedDate,
    loadState: date => baseStore.getState(date),
    resetTransientUiState,
    renderAll,
    showToast: (message, options) => toast.show(message, options)
  };
}

function showAdPlaceholderEnabled() {
  try {
    if (typeof import.meta !== "undefined" && import.meta.env) {
      return String(import.meta.env.VITE_SHOW_AD_PLACEHOLDER || "").trim().toLowerCase() === "true";
    }
  } catch {
    // ignore - fall through to disabled
  }
  return false;
}

function applyMobileAdSlotVisibility() {
  byId("mobileAdSlot")?.classList.toggle("mobile-ad-slot--enabled", showAdPlaceholderEnabled());
}

async function start() {
  renderAppShell(byId);
  applyQuizQuestionFontSize();
  if (!desktopApp && isNativePlatform()) {
    applyAppStorageWording();
  }
  if (desktopApp) {
    applyDesktopGating();
    initVoicevoxSettings({
      bridgeTts: window.desktopBridge?.tts,
      testSpeak: text => voicevoxProvider.speak(text)
    });
  }
  applyMobileAdSlotVisibility();
  bindEvents();
  try {
    await store.initDatabase();
    state = await store.getState(selectedDate);
    selectedDate = state.selectedDate;
    calendarMonth = selectedDate.slice(0, 7);
    renderAll();
  } catch (error) {
    byId("app").innerHTML = `
      <main class="main">
        <section class="panel section">
          <h1>IndexedDB 초기화 실패</h1>
          <p class="muted">${escapeHtml(error.message || String(error))}</p>
        </section>
      </main>
    `;
    return;
  }

  if (desktopApp) {
    return;
  }
  wireAuthChange(syncCtx());
  wireAuthCallback(syncCtx());
}

start();
