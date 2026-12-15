import "@nihongo-study/ui/styles";
import * as core from "@nihongo-study/core";
import { createIdbStorage } from "@nihongo-study/storage-idb";
import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";
import { TextToSpeech } from "@capacitor-community/text-to-speech";
import {
  applyPagePatch as applySharedPagePatch,
  badgeClassByKind,
  kindLabels,
  renderHomePage,
  renderHomeSentencePanel,
  renderQuickFiltersPage,
  renderStatsPage,
  renderTasksPage,
  reviewOptions,
  safeSourceUrl,
  tocByPage
} from "@nihongo-study/ui";
import { createSampleState, todayKey } from "@nihongo-study/storage-core";
import { escapeHtml, renderAppShell } from "./templates.js";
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
  wireAuthCallback,
  wireAuthChange,
  wireAutoSyncTriggers
} from "./syncSetup.js";
import {
  createConfirmDialog,
  createItemDialog,
  createSentenceDialog,
  createTaskDialog,
  createToastController,
  formatDeleteUndoMessage
} from "./feedback.js";
import { createPageRenderScheduler } from "./renderScheduler.js";
import { createRouter } from "./router.js";
import { createSettingsController } from "./settingsController.js";
import { createNotesController } from "./notesController.js";
import { createTodayController } from "./todayController.js";
import { createReviewController } from "./reviewController.js";
import { createBackupController } from "./backupController.js";
import { createSentencesController } from "./sentencesController.js";
import { createWordsController } from "./wordsController.js";
import { createStudyCardsController, wordsUsingKanji } from "./studyCardsController.js";
import { createQuizController } from "./quizController.js";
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

const SEARCH_DEBOUNCE_MS = 150;
const DELETE_UNDO_MS = 6000;
const SYNC_DEBOUNCE_MS = 1500;
const CARD_LABELS = { grammar: "문법", expression: "표현", kanji: "한자" };
const NOTE_DIALOG_KINDS = ["grammar", "expression", "kanji"];
const REVIEW_AFFECTED_PAGES = ["home", "words", "grammar", "expressions", "kanji", "sentences", "quiz", "review"];

let state = createSampleState(todayKey);
let accountSession = null;
let selectedDate = state.selectedDate;
let calendarMonth = selectedDate.slice(0, 7);
let searchTerm = "";
let searchComposing = false;
let searchTimer = 0;
let deleteUndoToken = null;
let homeSentenceEntryId = null;
const pageIndex = {
  sentences: 1,
  words: 1,
  grammar: 1,
  expression: 1,
  kanji: 1,
  notes: 1
};

syncCoordinator = createSyncCoordinator({
  sync,
  debounceMs: SYNC_DEBOUNCE_MS,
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
const sentenceModal = createSentenceDialog({ byId });
const itemModal = createItemDialog({
  byId,
  kindLabels,
  safeSourceUrl,
  sourceProgressInputValue,
  escapeHtml
});

function showDeleteUndoToast({ kind, label, message, onUndo }) {
  const token = { onUndo };
  deleteUndoToken = token;
  toast.show(message || formatDeleteUndoMessage(kind, label), {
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

function resetPageIndex(...names) {
  names.forEach(name => {
    pageIndex[name] = 1;
  });
}

function invalidatePages(pages) {
  renderScheduler.invalidatePages(pages);
}

function markDirtyAndFlushIfActive(...pages) {
  const targets = pages.flat();
  renderScheduler.markDirty(targets);
  if (targets.includes(currentPage())) {
    renderScheduler.flushPage(currentPage());
  }
}

const router = createRouter({
  pageIds: Object.keys(tocByPage),
  defaultPage: "home",
  onRouteChange: (pageId, { force }) => {
    activatePageView(pageId, { force });
  }
});

function currentPage() {
  return router.getCurrentPage();
}

const settingsController = createSettingsController({
  byId,
  applyPagePatch,
  resetPageIndex,
  markDirtyAndFlushIfActive
});

const reviewController = createReviewController({
  byId,
  store,
  toast,
  getState: () => state,
  setState: nextState => { state = nextState; },
  getSelectedDate: () => selectedDate,
  getCurrentPage: currentPage,
  getSearchTerm: () => searchTerm,
  speak,
  applyPagePatch,
  renderHelpers,
  renderAll,
  invalidatePages
});

const notesController = createNotesController({
  byId,
  store,
  confirmModal,
  getState: () => state,
  setState: nextState => { state = nextState; },
  getSelectedDate: () => selectedDate,
  getCurrentPage: currentPage,
  getSearchTerm: () => searchTerm,
  getPageIndex: name => pageIndex[name],
  setPageIndex: (name, value) => { pageIndex[name] = value; },
  resetPageIndex,
  pageSizeFor: view => settingsController.pageSizeFor(view),
  applyPagePatch,
  renderHelpers,
  renderToc,
  renderAll,
  invalidatePages,
  wordsUsingKanji,
  nextId,
  showDeleteUndoToast
});

const todayController = createTodayController({
  byId,
  store,
  sync,
  toast,
  confirmModal,
  taskModal,
  sentenceModal,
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
  invalidatePages,
  refreshState,
  nextId,
  showDeleteUndoToast
});

const sentencesController = createSentencesController({
  byId,
  toast,
  getState: () => state,
  getSelectedDate: () => selectedDate,
  setSelectedDate: date => { selectedDate = date; },
  setCalendarMonth: month => { calendarMonth = month; },
  getSearchTerm: () => searchTerm,
  setSearch,
  getPageIndex: name => pageIndex[name],
  setPageIndex: (name, value) => { pageIndex[name] = value; },
  resetPageIndex,
  pageSizeFor: view => settingsController.pageSizeFor(view),
  linkedEntriesForAnySentence,
  registerEntries: (ids, opts) => todayController.registerEntries(ids, opts),
  applyPagePatch,
  renderHelpers,
  markDirty: (...pages) => renderScheduler.markDirty(...pages),
  markDirtyAndFlushIfActive,
  openPage
});

const wordsController = createWordsController({
  byId,
  getState: () => state,
  getSearchTerm: () => searchTerm,
  items,
  getPageIndex: name => pageIndex[name],
  setPageIndex: (name, value) => { pageIndex[name] = value; },
  resetPageIndex,
  pageSizeFor: view => settingsController.pageSizeFor(view),
  renderSelectOptions,
  applyPagePatch,
  renderHelpers
});

const studyCardsController = createStudyCardsController({
  byId,
  getState: () => state,
  getSearchTerm: () => searchTerm,
  items,
  getPageIndex: name => pageIndex[name],
  setPageIndex: (name, value) => { pageIndex[name] = value; },
  resetPageIndex,
  pageSizeFor: view => settingsController.pageSizeFor(view),
  getKanjiWordLimit: () => settingsController.resolvedKanjiWordLimit(),
  renderSelectOptions,
  applyPagePatch,
  renderHelpers
});

const quizController = createQuizController({
  byId,
  store,
  toast,
  getState: () => state,
  setState: nextState => { state = nextState; },
  getSelectedDate: () => selectedDate,
  getCurrentPage: currentPage,
  getQuizReflectInReview: () => settingsController.getQuizReflectInReview(),
  getQuizSessionSize: () => settingsController.getQuizSessionSize(),
  getQuizHideReading: () => settingsController.getQuizHideReading(),
  setQuizHideReading: value => settingsController.setQuizHideReading(value),
  getKanjiWordLimit: () => settingsController.resolvedKanjiWordLimit(),
  wordsUsingKanji,
  linkedEntriesForAnySentence,
  noteById: id => notesController.noteById(id),
  selectNoteForReturn: id => notesController.selectNoteForReturn(id),
  speak,
  applyPagePatch,
  renderHelpers,
  markDirty: (...pages) => renderScheduler.markDirty(...pages),
  invalidatePages,
  openPage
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
  invalidatePages,
  showDeleteUndoToast
});

// Active-tab lazy rendering: state mutations mark affected pages dirty, while
// only shared chrome and the currently visible page re-render immediately.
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
  sources: () => studyCardsController.renderSources(),
  sentences: () => sentencesController.renderSentences(),
  words: () => {
    wordsController.renderWordFilters();
    wordsController.renderWords();
  },
  grammar: () => studyCardsController.renderCards("grammar", "grammarCards"),
  expressions: () => studyCardsController.renderCards("expression", "expressionCards"),
  kanji: () => {
    studyCardsController.renderKanjiFilters();
    studyCardsController.renderKanji();
  },
  quiz: () => quizController.renderQuizPage(),
  review: () => reviewController.renderReview(),
  notes: () => notesController.renderNotes(),
  stats: () => renderStats(),
  settings: () => {
    settingsController.renderQuizSettings();
    settingsController.renderListPageSizeSettings();
    backupController.renderStorageStatus();
    renderAccountStatus();
  }
};

const renderScheduler = createPageRenderScheduler({
  pageIds: Object.keys(tocByPage),
  getActivePage: currentPage,
  renderChrome: () => {
    updatePageVisibility();
    renderDate();
    renderToc(currentPage());
    renderQuickFilters();
    renderSearchStatus();
  },
  renderPage: pageId => {
    PAGE_RENDERERS[pageId]?.();
  }
});

const PAGINATED_LIST_RENDERERS = {
  sentences: () => sentencesController.renderSentences(),
  words: () => wordsController.renderWords(),
  grammar: () => studyCardsController.renderCards("grammar", "grammarCards"),
  expression: () => studyCardsController.renderCards("expression", "expressionCards"),
  kanji: () => studyCardsController.renderKanji(),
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

  document.body.addEventListener("click", handleBodyClick);
  document.body.addEventListener("change", async event => {
    const reviewSelect = event.target.closest("[data-review-select]");
    if (reviewSelect) {
      state = await store.updateItemReview(reviewSelect.dataset.reviewSelect, reviewSelect.value, selectedDate);
      invalidatePages(REVIEW_AFFECTED_PAGES);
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

  toast.bind();
  confirmModal.bind();
  taskModal.bind();
  sentenceModal.bind();
  itemModal.bind();
  itemDialogs.bindEvents();
  reviewController.bindEvents();
  notesController.bindEvents();
  todayController.bindEvents();
  sentencesController.bindEvents();
  wordsController.bindEvents();
  studyCardsController.bindEvents();
  quizController.bindEvents();
  settingsController.bindEvents();
  backupController.bindEvents();

  byId("homeSentenceRefreshBtn").addEventListener("click", () => renderHomeSentence({ reroll: true }));
  byId("googleSignInBtn").addEventListener("click", () => signInWithGoogleImpl(syncCtx()));
  byId("googleSignOutBtn").addEventListener("click", () => signOutOfAccountImpl(syncCtx()));
  byId("syncRetryBtn").addEventListener("click", () => retrySyncImpl(syncCtx()));

  document.addEventListener("keydown", handleGlobalKeydown);
}

async function handleBodyClick(event) {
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

  const editTaskTarget = event.target.closest("[data-edit-task]");
  if (editTaskTarget) {
    todayController.editTask(editTaskTarget.dataset.editTask);
    return;
  }

  const deleteTaskTarget = event.target.closest("[data-delete-task]");
  if (deleteTaskTarget) {
    await todayController.deleteTask(deleteTaskTarget.dataset.deleteTask);
    return;
  }

  const weakToggle = event.target.closest("[data-weak-toggle]");
  if (weakToggle) {
    if (weakToggle.dataset.weakToggle === "word") {
      wordsController.toggleWeak();
    } else if (weakToggle.dataset.weakToggle === "kanji") {
      studyCardsController.toggleKanjiWeak();
    }
    return;
  }

  const wordSortTarget = event.target.closest("[data-word-sort]");
  if (wordSortTarget) {
    wordsController.cycleSort(wordSortTarget.dataset.wordSort);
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
    studyCardsController.setCardFilter(cardKind, cardFilter, cardValue);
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

  const reviewRowTarget = event.target.closest("#reviewCards .review-row");
  if (reviewRowTarget) {
    reviewController.setActiveReviewId(reviewRowTarget.dataset.itemId);
  }

  const kanjiWordsTarget = event.target.closest("[data-show-kanji-words]");
  if (kanjiWordsTarget) {
    wordsController.clearFilterSelects();
    setSearch(kanjiWordsTarget.dataset.showKanjiWords);
    openPage("words");
    return;
  }

  const jumpTarget = event.target.closest("[data-jump-sentence]");
  if (jumpTarget) {
    sentencesController.jumpToSentence(jumpTarget.dataset.jumpSentence, jumpTarget.dataset.sourceDate || selectedDate);
    return;
  }

  const registerSentenceTarget = event.target.closest("[data-register-sentence]");
  if (registerSentenceTarget) {
    await sentencesController.registerSentenceById(registerSentenceTarget.dataset.registerSentence);
    return;
  }

  const sentenceFilterTarget = event.target.closest("[data-sentence-status], [data-sentence-period]");
  if (sentenceFilterTarget) {
    const name = sentenceFilterTarget.dataset.sentenceStatus ? "status" : "period";
    sentencesController.setSentenceFilter(name, sentenceFilterTarget.dataset.sentenceStatus || sentenceFilterTarget.dataset.sentencePeriod);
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

  const editDailyTarget = event.target.closest("[data-edit-daily-entry]");
  if (editDailyTarget) {
    todayController.editDailyEntry(editDailyTarget.dataset.editDailyEntry);
    return;
  }

  const deleteDailyTarget = event.target.closest("[data-delete-daily-entry]");
  if (deleteDailyTarget) {
    await todayController.deleteDailyEntry(deleteDailyTarget.dataset.deleteDailyEntry);
    return;
  }

  const noteQuizTarget = event.target.closest("[data-note-quiz-kind]");
  if (noteQuizTarget) {
    quizController.startNoteQuiz(noteQuizTarget.dataset.noteQuizNote, noteQuizTarget.dataset.noteQuizKind);
    return;
  }

  const openQuizNoteTarget = event.target.closest("[data-quiz-open-note]");
  if (openQuizNoteTarget) {
    quizController.openNoteFromQuiz(openQuizNoteTarget.dataset.quizOpenNote);
    return;
  }

  const retryMissedTarget = event.target.closest("[data-quiz-retry-missed]");
  if (retryMissedTarget) {
    quizController.retryMissedQuiz(retryMissedTarget.dataset.quizRetryMissed);
    return;
  }

  const quizTarget = event.target.closest("[data-quiz-kind]");
  if (quizTarget) {
    quizController.startOrReplayQuiz(quizTarget.dataset.quizKind, {
      replay: Boolean(quizTarget.closest(".word-quiz-panel"))
    });
    return;
  }

  const wordChoice = event.target.closest("[data-word-quiz-choice]");
  if (wordChoice) {
    await quizController.submitChoice("word", wordChoice.dataset.wordQuizChoice);
    return;
  }

  const kanjiChoice = event.target.closest("[data-kanji-quiz-choice]");
  if (kanjiChoice) {
    await quizController.submitChoice("kanji", kanjiChoice.dataset.kanjiQuizChoice);
    return;
  }

  const grammarChoice = event.target.closest("[data-grammar-quiz-choice]");
  if (grammarChoice) {
    await quizController.submitChoice("grammar", grammarChoice.dataset.grammarQuizChoice);
    return;
  }

  const expressionChoice = event.target.closest("[data-expression-quiz-choice]");
  if (expressionChoice) {
    await quizController.submitChoice("expression", expressionChoice.dataset.expressionQuizChoice);
    return;
  }

  const sentenceChoice = event.target.closest("[data-sentence-quiz-choice]");
  if (sentenceChoice) {
    await quizController.submitSentenceChoice(sentenceChoice.dataset.sentenceQuizChoice);
    return;
  }

  const nextQuizTarget = event.target.closest("[data-quiz-next]");
  if (nextQuizTarget) {
    quizController.nextQuestion(nextQuizTarget.dataset.quizNext);
    return;
  }

  if (event.target.closest("[data-quiz-exit]")) {
    quizController.exitQuizSession();
  }
}

function handleGlobalKeydown(event) {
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
    && !(currentPage() === "notes" && notesController.getView() === "edit")
    && !event.target?.closest?.("input, textarea, select, [contenteditable='true']")) {
    if (currentPage() === "review" && reviewController.hasUndo()) {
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

function renderAccountStatus() {
  renderAccountStatusImpl(syncCtx());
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

function updatePageVisibility() {
  const activePage = currentPage();
  document.querySelectorAll(".page").forEach(page => {
    page.classList.toggle("hidden-page", page.id !== activePage);
  });
  document.querySelectorAll(".tab").forEach(tab => {
    const active = tab.dataset.page === activePage;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-current", active ? "page" : "false");
  });
  document.querySelector(".tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function activatePageView(pageId, { force = false } = {}) {
  notesController.hideNoteCardPopover();
  renderScheduler.activatePage(pageId, { force });
  // 검색 중에는 페이지 위의 검색 상태 칩이 가려지지 않게 그쪽으로 맞춘다.
  (searchTerm ? byId("searchStatus") : byId(pageId))?.scrollIntoView({ block: "start" });
}

function openPage(pageId, { force = false, replace = false } = {}) {
  if (!byId(pageId)) {
    return;
  }
  router.navigate(pageId, { force, replace });
}

// "○○ 탭에서 보기" in the card preview: that kind's tab, searched for the card.
function openCardPage(kind, title) {
  notesController.hideNoteCardPopover();
  if (kind === "word") {
    wordsController.clearFilterSelects();
  }
  setSearch(title);
  openPage(pageForKind(kind));
}

function applyQuickFilter(filter) {
  if (filter === "review") {
    setSearch("");
    openPage("review");
    return;
  }
  if (filter === "source") {
    setSearch("");
    wordsController.applySourceFilter("sentence");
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

function resetTransientUiState() {
  selectedDate = state.selectedDate;
  calendarMonth = selectedDate.slice(0, 7);
  searchTerm = "";
  wordsController.resetTransientState();
  quizController.resetTransientState();
  reviewController.resetTransientState();
  deleteUndoToken = null;
  toast.hide("manual");
  byId("globalSearch").value = "";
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
  switch (currentPage()) {
    case "sources": return items("source").length;
    case "sentences": return sentencesController.sentenceNoteEntries().filtered.length;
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
    html = currentPage() === "home"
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

function wireNativeBackButton() {
  if (!isNativePlatform()) {
    return;
  }
  App.addListener("backButton", ({ canGoBack }) => {
    const openDialog = document.querySelector("dialog[open]");
    if (openDialog) {
      openDialog.close("cancel");
      return;
    }
    if (currentPage() === "notes") {
      if (notesController.getView() === "edit") {
        void notesController.cancelNoteEdit();
        return;
      }
      if (notesController.getView() === "read") {
        notesController.showNotesList();
        return;
      }
    }
    if (currentPage() === "quiz" && quizController.hasActiveSession()) {
      quizController.exitQuizSession();
      return;
    }
    if (canGoBack && currentPage() !== "home") {
      window.history.back();
      return;
    }
    if (currentPage() !== "home") {
      openPage("home");
      return;
    }
    App.exitApp();
  });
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
  settingsController.applyQuizQuestionFontSize();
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
  router.bind();
  wireNativeBackButton();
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
  wireAutoSyncTriggers(syncCtx());
}

start();
