import "@nihongo-study/ui/styles";
import * as core from "@nihongo-study/core";
import { createIdbStorage } from "@nihongo-study/storage-idb";
import { Capacitor } from "@capacitor/core";
import { TextToSpeech } from "@capacitor-community/text-to-speech";
import {
  applyPagePatch as applySharedPagePatch,
  badgeClassByKind,
  kindLabels,
  entryFormatHelp,
  manualEntryPlaceholders,
  sentenceEntryExample,
  paginate,
  paginationControls,
  partOptions,
  renderCalendarPage,
  renderHomePage,
  renderHomeSentencePanel,
  renderKanjiPage,
  renderMarkdown,
  renderNotesPage,
  renderNoteLinkEditor,
  noteCardPopover,
  renderKanjiQuizPage,
  renderLearnedSectionsPage,
  renderQuickFiltersPage,
  renderQuizSettingsPage,
  renderReviewPage,
  renderSentenceQuizPage,
  renderSentencesPage,
  safeSourceUrl,
  renderSourcesPage,
  renderStatsPage,
  renderStudyCardsPage,
  renderTasksPage,
  renderTodayPage,
  renderWordQuizPage,
  renderWordsPage,
  kanjiMemo,
  noteFormFields,
  wordFormFields,
  reviewOptions,
  scheduledReviewOptions,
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

const baseStore = createIdbStorage({
  seedState: () => createSampleState(todayKey)
});
const desktopApp = isDesktopApp();
// Desktop has no account/sync: use a permanently disabled sync and the plain
// idb storage (no syncing wrapper), so nothing ever reaches Supabase.
const sync = desktopApp
  ? createDisabledSync()
  : createSync({ storage: baseStore, mergeSnapshots: (current, imported) => core.mergeBackupData(current, imported, selectedDate || todayKey()) });
let syncCoordinator;
const store = desktopApp
  ? baseStore
  : createSyncingStorage(baseStore, {
    scheduleSync: () => syncCoordinator?.schedule()
  });
const backupFormat = "nihongo-study-web-backup";
const backupVersion = 1;

const aiSentenceAnalysisPlaceholder = "한국어 또는 일본어 문장을 입력하세요 *AI 문장 분석 사용";
// core.AI_ANALYSIS_LIMITS is the single client-reachable copy of the
// server-enforced AI usage limits (rate/day/length) - reused here instead
// of a separate literal so this and the checkbox's limits message can't
// drift apart.
const aiSentenceAnalysisMaxLength = core.AI_ANALYSIS_LIMITS.maxChars;
const aiSentenceAnalysisTooLongMessage = "문장은 300자 이내로 입력해 주세요.";

// Client-side pagination: per-view page sizes default to
// core.DEFAULT_LIST_PAGE_SIZES (chosen from typical card/row heights so
// each page stays short without feeling choppy), but the user can override
// any single view from 설정 > 목록 표시. See pageSizeFor() below and
// packages/ui/components/pagination.js for the shared
// paginate()/paginationControls() helpers.
//
// Persistence: neither this setting nor the quiz display settings
// (quizQuestionFontSize/quizReviewOnCorrect/quizCorrectReview below) have
// any existing persisted-settings mechanism to reuse - there's no
// state.settings field, and storage-idb's "meta" object store is only
// ever used for the one-time "initialized" flag (see
// packages/storage-idb/src/index.js). So this uses a dedicated
// localStorage key, which is the simplest option that survives reloads
// (though unlike state.dailyEntries/items it won't ride along in
// JSON backups/sync - those only cover study data).
const LIST_PAGE_SIZE_STORAGE_KEY = "nihongo-study.listPageSizes";

// 한자 카드 단어 표시 수: page-size와 같은 방식(전용 localStorage 키, 백업 제외).
const KANJI_WORD_LIMIT_STORAGE_KEY = "nihongo-study.kanjiWordLimit";

// The note being written, kept outside IndexedDB until 저장 is pressed so a
// reload or a closed tab does not lose it. Device-local on purpose: an
// unsaved draft is not study data and must not ride along in backups/sync.
const NOTE_DRAFT_STORAGE_KEY = "nihongo-study.noteDraft";
// 노트 목록 정렬: a per-device view preference, like the page sizes above.
const NOTE_SORT_STORAGE_KEY = "nihongo-study.noteSort";
// 퀴즈 설정(문제 글자 크기, 정답 시 복습 상태 변경 여부/값): 같은 방식의 전용 키.
const QUIZ_SETTINGS_STORAGE_KEY = "nihongo-study.quizSettings";

let state = createSampleState(todayKey);
let aiSentenceAnalysisInProgress = false;
let aiSentenceAnalysisEnabled = false;
let dailyEntryInputDefaultPlaceholder = "";
let accountSession = null;
let currentPage = "home";
let selectedDate = state.selectedDate;
let calendarMonth = selectedDate.slice(0, 7);
let calendarCollapsed = false;
let entryMode = "sentence";
let sentenceStatusFilter = "all";
let sentencePeriodFilter = "all";
let searchTerm = "";
let searchComposing = false;
let searchTimer = 0;
const SEARCH_DEBOUNCE_MS = 150;
let wordSort = { key: "", direction: "" };
// 약한 항목 filters (단어/한자 tabs) and the quiz "약한 항목만 풀기" option are
// session-only view state: never persisted, default off.
const weakOnly = { word: false, kanji: false };
let quizWeakOnly = false;
let wordQuizMode = "random";
let kanjiQuizMode = "random";
let wordQuiz = emptyQuiz();
let kanjiQuiz = emptyQuiz();
let sentenceQuiz = emptySentenceQuiz();
const REVIEW_HIDE_MEANING_STORAGE_KEY = "nihongo-study.reviewHideMeaning";
// 복습 큐 view state: kind tab, 뜻 가리기 pref (default ON, localStorage like the
// other small UI prefs), rows revealed one by one, and the one undoable save.
let reviewKindFilter = "";
let reviewHideMeaning = loadReviewHideMeaning();
let reviewRevealedIds = new Set();
let reviewSaving = false;
let reviewUndo = null;
let deleteUndoToken = null;
const REVIEW_UNDO_MS = 5000;
const DELETE_UNDO_MS = 6000;
const initialQuizSettings = loadQuizSettings();
let quizQuestionFontSize = initialQuizSettings.questionFontSize;
let quizReflectInReview = initialQuizSettings.reflectInReview;
let quizSessionSize = initialQuizSettings.sessionSize;
let storageStatus = "";
let homeSentenceEntryId = null;
// 노트 tab. `notesView` is "list" | "read" | "edit"; `activeNoteId` is the note
// being read or edited (a freshly minted id while a new note is being
// written, so the saved note can be opened straight away).
let notesView = "list";
let activeNoteId = null;
let noteEditorIsNew = false;
let noteSort = loadNoteSort();
// Card links of the note in the editor: the ones added by hand and the
// auto-detected ones switched off, both as { kind, title }.
let noteEditorLinks = [];
let noteEditorExcluded = [];
// Headings of the note being read, offered as the sidebar 목차.
let noteHeadings = [];
// Current page (1-based) per paginated list tab. Reset to 1 wherever that
// tab's filter/search/sort changes (see resetPageIndex callers below);
// paginate() itself also falls back to 1 if data shrinks below the
// previously-stored page.
let pageIndex = {
  sentences: 1,
  words: 1,
  grammar: 1,
  expression: 1,
  kanji: 1,
  notes: 1
};
// Per-view page-size override (null/undefined = 기본값, i.e. this view's
// entry in core.DEFAULT_LIST_PAGE_SIZES). Loaded once at startup from
// localStorage; see LIST_PAGE_SIZE_STORAGE_KEY above.
let listPageSizeOverrides = loadListPageSizeOverrides();
// Stored as the select's string value ("0".."5" or "all"); see
// core.resolveKanjiWordLimit() for validation/default handling.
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
    // Guards against a stale/foreign value under this key (e.g. a single
    // number rather than the per-view map shape) by only reading it when
    // it's a plain object - anything else just falls back to defaults.
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      Object.keys(overrides).forEach(view => {
        const value = Number(parsed[view]);
        overrides[view] = core.LIST_PAGE_SIZE_OPTIONS.includes(value) ? value : null;
      });
    }
  } catch {
    // localStorage unavailable (privacy mode, etc.) or malformed JSON -
    // fall back to defaults for every view.
  }
  return overrides;
}

function saveListPageSizeOverrides() {
  try {
    localStorage.setItem(LIST_PAGE_SIZE_STORAGE_KEY, JSON.stringify(listPageSizeOverrides));
  } catch {
    // Ignore write failures (quota, privacy mode, etc.) - the setting just
    // won't survive a reload in that case.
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
    // Ignore write failures - the setting just won't survive a reload.
  }
}

function loadNoteSort() {
  try {
    return core.normalizeNoteSort(localStorage.getItem(NOTE_SORT_STORAGE_KEY));
  } catch {
    return core.DEFAULT_NOTE_SORT;
  }
}

function loadQuizSettings() {
  let raw = null;
  try {
    raw = localStorage.getItem(QUIZ_SETTINGS_STORAGE_KEY);
  } catch {
    // localStorage unavailable - use the defaults.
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
    // Ignore write failures - the setting just won't survive a reload.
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

// Re-renders just the affected list after a pagination prev/next click,
// keyed by the same pageName used in paginationControls()/pageIndex.
const PAGINATED_LIST_RENDERERS = {
  sentences: () => renderSentences(),
  words: () => renderWords(),
  grammar: () => renderCards("grammar", "grammarCards"),
  expression: () => renderCards("expression", "expressionCards"),
  kanji: () => renderKanji(),
  notes: () => renderNotes()
};

function changePage(pageName, direction) {
  if (!pageName || !(pageName in pageIndex)) {
    return;
  }
  pageIndex[pageName] = (pageIndex[pageName] || 1) + (direction === "next" ? 1 : -1);
  PAGINATED_LIST_RENDERERS[pageName]?.();
}

function bindEvents() {
  dailyEntryInputDefaultPlaceholder = byId("dailyEntryInput").placeholder;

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
      await toggleTask(taskTarget.dataset.toggleTask);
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
      openAddItemDialog(addTarget.dataset.kind);
      return;
    }

    const editTarget = event.target.closest("[data-edit-item]");
    if (editTarget) {
      openEditItemDialog(editTarget.dataset.editItem);
      return;
    }

    const cardOpenTarget = event.target.closest("[data-note-card-open-title]");
    if (cardOpenTarget) {
      openCardPage(cardOpenTarget.dataset.noteCardOpenKind, cardOpenTarget.dataset.noteCardOpenTitle);
      return;
    }

    const cardTarget = event.target.closest("[data-note-card-title]");
    if (cardTarget) {
      toggleNoteCardPopover(cardTarget);
      return;
    }

    // Any other click outside the card preview dismisses it.
    if (!event.target.closest("#noteCardPopover")) {
      hideNoteCardPopover();
    }

    const linkAddTarget = event.target.closest("[data-note-link-add-title]");
    if (linkAddTarget) {
      addNoteEditorLink({ kind: linkAddTarget.dataset.noteLinkAddKind, title: linkAddTarget.dataset.noteLinkAddTitle });
      return;
    }

    const linkRemoveTarget = event.target.closest("[data-note-link-remove-title]");
    if (linkRemoveTarget) {
      removeNoteEditorLink(
        { kind: linkRemoveTarget.dataset.noteLinkRemoveKind, title: linkRemoveTarget.dataset.noteLinkRemoveTitle },
        linkRemoveTarget.dataset.noteLinkOrigin
      );
      return;
    }

    const linkRestoreTarget = event.target.closest("[data-note-link-restore-title]");
    if (linkRestoreTarget) {
      restoreNoteEditorLink({ kind: linkRestoreTarget.dataset.noteLinkRestoreKind, title: linkRestoreTarget.dataset.noteLinkRestoreTitle });
      return;
    }

    // A row's ⋯ menu closes on any click that is not on its own toggle
    // (picking one of its items included).
    document.querySelectorAll("details.notebook-menu[open]").forEach(menu => {
      if (!menu.querySelector("summary").contains(event.target)) {
        menu.open = false;
      }
    });

    const pinNoteTarget = event.target.closest("[data-pin-note]");
    if (pinNoteTarget) {
      await toggleNotePinned(pinNoteTarget.dataset.pinNote);
      return;
    }

    const duplicateNoteTarget = event.target.closest("[data-duplicate-note]");
    if (duplicateNoteTarget) {
      await duplicateNote(duplicateNoteTarget.dataset.duplicateNote);
      return;
    }

    const openNoteTarget = event.target.closest("[data-open-note]");
    if (openNoteTarget) {
      openNote(openNoteTarget.dataset.openNote);
      return;
    }

    const editNoteTarget = event.target.closest("[data-edit-note]");
    if (editNoteTarget) {
      openNoteEditor(editNoteTarget.dataset.editNote);
      return;
    }

    const deleteNoteTarget = event.target.closest("[data-delete-note]");
    if (deleteNoteTarget) {
      await deleteNote(deleteNoteTarget.dataset.deleteNote);
      return;
    }

    if (event.target.closest("[data-notes-back]")) {
      showNotesList();
      return;
    }

    const notePaneTarget = event.target.closest("[data-note-pane]");
    if (notePaneTarget) {
      setNoteEditorPane(notePaneTarget.dataset.notePane);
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
      await deleteItem(deleteTarget.dataset.deleteItem);
      return;
    }

    const reviewKindTarget = event.target.closest("[data-review-kind]");
    if (reviewKindTarget) {
      reviewKindFilter = core.normalizeReviewKindFilter(reviewKindTarget.dataset.reviewKind);
      renderReview();
      document.querySelector(`[data-review-kind="${reviewKindFilter}"]`)?.focus();
      return;
    }

    const reviewRevealTarget = event.target.closest("[data-review-reveal]");
    if (reviewRevealTarget) {
      const id = reviewRevealTarget.dataset.reviewReveal;
      reviewRevealedIds.add(id);
      renderReview();
      focusReviewRow(id);
      return;
    }

    const reviewIntervalTarget = event.target.closest("[data-review-item][data-review-value]");
    if (reviewIntervalTarget) {
      await saveReviewInterval(
        reviewIntervalTarget.dataset.reviewItem,
        reviewIntervalTarget.dataset.reviewValue,
        { fromKeyboard: event.detail === 0 }
      );
      return;
    }

    const kanjiWordsTarget = event.target.closest("[data-show-kanji-words]");
    if (kanjiWordsTarget) {
      // Show only the words using this kanji: drop stale word filters first so
      // they cannot hide matches, then search the 단어 tab for the character.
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
        await registerEntries(sentenceRegistrationTargets(entry).map(target => target.id), { quiet: true });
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
      await registerEntries([registerDailyTarget.dataset.registerDailyEntry], { quiet: true });
      return;
    }

    const deleteDailyTarget = event.target.closest("[data-delete-daily-entry]");
    if (deleteDailyTarget) {
      await deleteDailyEntry(deleteDailyTarget.dataset.deleteDailyEntry);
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
      // 다시 풀기 on a result view restarts that run with the same scope.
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
  byId("noteDialogCancel").addEventListener("click", () => byId("noteDialog").close());
  byId("noteDialogDelete").addEventListener("click", async () => {
    const id = noteDialogItemId;
    if (!id) {
      return;
    }
    const deleted = await deleteItem(id);
    if (deleted) {
      byId("noteDialog").close();
    }
  });
  byId("noteDialogForm").addEventListener("submit", saveNoteDialog);
  byId("wordDialogCancel").addEventListener("click", () => byId("wordDialog").close());
  byId("wordDialogForm").addEventListener("submit", saveWordDialog);
  toast.bind();
  confirmModal.bind();
  taskModal.bind();
  itemModal.bind();
  // Only the 복습 큐 needs re-rendering: the sidebar 복습 필요 count and the
  // home 복습 항목 stat intentionally stay whole-queue numbers.
  byId("reviewHideMeaning").addEventListener("change", event => {
    reviewHideMeaning = event.target.checked;
    saveReviewHideMeaning();
    renderReview();
  });

  byId("newNoteBtn").addEventListener("click", () => openNoteEditor(null));
  byId("noteEditBtn").addEventListener("click", () => openNoteEditor(activeNoteId));
  byId("notePinBtn").addEventListener("click", () => toggleNotePinned(activeNoteId));
  byId("noteDuplicateBtn").addEventListener("click", () => duplicateNote(activeNoteId));
  byId("noteSortSelect").addEventListener("change", event => {
    noteSort = core.normalizeNoteSort(event.target.value);
    try {
      localStorage.setItem(NOTE_SORT_STORAGE_KEY, noteSort);
    } catch {
      // The choice just won't survive a reload.
    }
    resetPageIndex("notes");
    renderNotes();
  });
  // <details> toggle events do not bubble, hence the capture listener.
  document.addEventListener("toggle", event => {
    if (event.target instanceof Element && event.target.matches("details.notebook-menu")) {
      positionNoteMenu(event.target);
    }
  }, true);
  byId("noteDeleteBtn").addEventListener("click", () => deleteNote(activeNoteId));
  byId("noteCancelBtn").addEventListener("click", cancelNoteEdit);
  byId("noteDiscardDraftBtn").addEventListener("click", discardNoteDraft);
  byId("notesEditView").addEventListener("submit", saveNoteFromEditor);
  byId("notesEditView").addEventListener("keydown", event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      byId("notesEditView").requestSubmit();
    }
  });
  ["noteTitleInput", "noteBodyInput"].forEach(id => {
    byId(id).addEventListener("input", () => {
      saveNoteDraft();
      if (id === "noteBodyInput") {
        renderNotePreview();
        renderNoteEditorLinks();
      }
    });
  });
  byId("noteLinkSearch").addEventListener("input", renderNoteEditorLinks);
  // Enter in the card search must not submit (save) the note.
  byId("noteLinkSearch").addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      byId("noteLinkResults").querySelector("[data-note-link-add-title]")?.click();
    }
  });
  // The card preview is positioned against the chip that opened it, so it is
  // dismissed rather than left behind when the page moves under it.
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      hideNoteCardPopover();
      closeNoteMenus();
    }
  });
  window.addEventListener("scroll", event => {
    if (!(event.target instanceof Element) || !event.target.closest("#noteCardPopover")) {
      hideNoteCardPopover();
    }
    closeNoteMenus();
  }, true);
  window.addEventListener("resize", () => {
    hideNoteCardPopover();
    closeNoteMenus();
  });

  byId("addTaskBtn").addEventListener("click", addTask);
  byId("prevMonthBtn").addEventListener("click", () => moveCalendarMonth(-1));
  byId("nextMonthBtn").addEventListener("click", () => moveCalendarMonth(1));
  byId("calendarToggleBtn").addEventListener("click", toggleCalendarCollapsed);
  byId("homeSentenceRefreshBtn").addEventListener("click", () => renderHomeSentence({ reroll: true }));
  byId("todayBtn").addEventListener("click", async () => {
    selectedDate = todayKey();
    calendarMonth = selectedDate.slice(0, 7);
    await refreshState();
  });

  byId("addDailyEntryBtn").addEventListener("click", addDailyEntryFromInput);
  byId("aiSentenceAnalysisCheckbox")?.addEventListener("click", event => {
    if (event.target.checked && !accountSession) {
      event.preventDefault();
      event.target.checked = false;
      setAiSentenceAnalysisStatus("로그인 유저만 사용 가능합니다.");
      return;
    }
  });
  byId("aiSentenceAnalysisCheckbox")?.addEventListener("change", event => {
    aiSentenceAnalysisEnabled = event.target.checked;
    updateDailyEntryPlaceholder();
    updateDailyEntryMaxLength();
    // The "click" handler above already blocks turning this on without a
    // session (it prevents the checkbox from ever reaching `checked` in
    // that case), but the accountSession check is kept here too so this
    // info line only ever appears when the toggle is actually on and
    // allowed - not e.g. from a stray "change" event. This message is only
    // set at toggle-on time; per-request status updates (분석 중/오류/etc.
    // in addDailyEntryFromInput) take over during submission as before.
    setAiSentenceAnalysisStatus(aiSentenceAnalysisEnabled && accountSession ? aiAnalysisLimitsMessage() : "");
  });
  byId("addManualEntryBtn").addEventListener("click", addManualEntryFromInput);
  byId("registerLearnedBtn").addEventListener("click", registerLearnedEntries);
  byId("registerSentencesBtn").addEventListener("click", registerVisibleSentences);
  byId("sentenceHideMeaning").addEventListener("change", event => {
    byId("sentenceCards").classList.toggle("hide-meaning", event.target.checked);
  });
  document.addEventListener("keydown", handleQuizKeydown);
  byId("resetDataBtn").addEventListener("click", resetSampleData);
  byId("downloadBackupBtn").addEventListener("click", downloadBackup);
  byId("loadBackupBtn").addEventListener("click", () => byId("backupFileInput").click());
  byId("mergeBackupBtn").addEventListener("click", () => byId("mergeBackupFileInput").click());
  byId("googleSignInBtn").addEventListener("click", signInWithGoogle);
  byId("googleSignOutBtn").addEventListener("click", signOutOfAccount);
  byId("syncRetryBtn").addEventListener("click", retrySync);
  byId("backupFileInput").addEventListener("change", loadBackupFromFile);
  byId("mergeBackupFileInput").addEventListener("change", mergeBackupFromFile);

  byId("entryFormatHelp").innerHTML = entryFormatHelp(entryMode, { escapeHtml });
  document.querySelectorAll("[data-entry-mode]").forEach(tab => {
    tab.addEventListener("click", () => setEntryMode(tab.dataset.entryMode));
  });
  byId("entryHelpToggle").addEventListener("click", event => {
    const expanded = event.currentTarget.getAttribute("aria-expanded") !== "true";
    event.currentTarget.setAttribute("aria-expanded", String(expanded));
    byId("entryFormatHelp").hidden = !expanded;
  });
  byId("entryFormatHelp").addEventListener("click", event => {
    if (!event.target.closest("#insertEntryExampleBtn")) {
      return;
    }
    const input = activeEntryInput();
    input.value = entryMode === "sentence" ? sentenceEntryExample : manualEntryPlaceholders[entryMode];
    input.focus();
  });
  ["dailyEntryInput", "manualEntryInput"].forEach(id => {
    byId(id).addEventListener("keydown", event => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        if (entryMode === "sentence") {
          addDailyEntryFromInput();
        } else {
          addManualEntryFromInput();
        }
      }
    });
  });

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
    // The result view's review line depends on this setting.
    renderAll();
    flashSaved(event.target);
  });

  document.querySelectorAll("[data-list-page-size-view]").forEach(select => {
    select.addEventListener("change", event => {
      const view = event.target.dataset.listPageSizeView;
      listPageSizeOverrides[view] = event.target.value ? Number(event.target.value) : null;
      saveListPageSizeOverrides();
      flashSaved(event.target);
      // Only that tab's page index/list re-renders - a per-view setting
      // shouldn't disturb the other four lists.
      resetPageIndex(view);
      PAGINATED_LIST_RENDERERS[view]?.();
    });
  });

  byId("kanjiWordLimit").addEventListener("change", event => {
    kanjiWordLimitSetting = event.target.value;
    saveKanjiWordLimitSetting();
    flashSaved(event.target);
    renderListPageSizeSettings();
    renderKanji();
  });

  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !document.querySelector("dialog[open]")) {
      const searchInput = byId("globalSearch");
      if (event.target === searchInput ? searchInput.value : searchTerm) {
        event.preventDefault();
        clearSearch();
        searchInput.focus();
        return;
      }
    }
    if (event.ctrlKey && event.key.toLowerCase() === "k") {
      event.preventDefault();
      byId("globalSearch").focus();
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z"
      && !document.querySelector("dialog[open]")
      && !(currentPage === "notes" && notesView === "edit")
      && !event.target?.closest?.("input, textarea, select, [contenteditable='true']")) {
      if (currentPage === "review" && reviewUndo) {
        event.preventDefault();
        undoReviewInterval();
      } else if (deleteUndoToken) {
        event.preventDefault();
        toast.triggerAction();
      }
    }
    if (event.ctrlKey && event.key.toLowerCase() === "n" && !document.querySelector("dialog[open]")) {
      event.preventDefault();
      openAddItemDialog("word");
    }
  });
}

function renderAll() {
  updatePageVisibility();
  renderDate();
  renderToc(currentPage);
  renderHome();
  renderTasks();
  renderCalendar();
  renderToday();
  renderLearnedSections();
  renderSources();
  renderSentences();
  renderWordFilters();
  renderWords();
  renderCards("grammar", "grammarCards");
  renderCards("expression", "expressionCards");
  renderKanji();
  renderWordQuiz();
  renderKanjiQuiz();
  renderSentenceQuiz();
  renderQuizAvailability();
  renderReview();
  renderNotes();
  renderStats();
  renderQuickFilters();
  renderQuizSettings();
  renderListPageSizeSettings();
  renderStorageStatus();
  renderAccountStatus();
  renderSearchStatus();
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

function renderToday() {
  updateManualEntryPlaceholder();
  const entries = dailyEntriesForSelectedDate();
  applyPagePatch(renderTodayPage({
    selectedDate,
    sentenceEntries: core.rootSentenceEntries(entries),
    unregisteredCount: entries.filter(entry => core.entryNeedsRegistration(entry)).length,
    helpers: {
      ...renderHelpers({ marks: false }),
      entryToCandidate: core.dailyEntryToCandidate,
      linkedEntriesForSentence
    }
  }));
}

function renderCalendar() {
  applyPagePatch(renderCalendarPage({
    calendarMonth,
    selectedDate,
    todayDate: todayKey(),
    studyDays: state.studyDays,
    toDateKey,
    unregisteredDates: core.unregisteredStudyDates(state.allDailyEntries || state.dailyEntries)
  }));
  applyCalendarCollapsedState();
}

function applyCalendarCollapsedState() {
  const panel = byId("today-calendar");
  const toggleBtn = byId("calendarToggleBtn");
  if (!panel || !toggleBtn) {
    return;
  }
  panel.classList.toggle("calendar-collapsed", calendarCollapsed);
  toggleBtn.setAttribute("aria-expanded", String(!calendarCollapsed));
}

function toggleCalendarCollapsed() {
  calendarCollapsed = !calendarCollapsed;
  applyCalendarCollapsedState();
}

function renderLearnedSections() {
  applyPagePatch(renderLearnedSectionsPage({
    entriesByKind: {
      word: dailyEntriesByKind("word"),
      grammar: dailyEntriesByKind("grammar"),
      expression: dailyEntriesByKind("expression")
    },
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

// Unregistered entries a sentence's 등록 covers: the sentence itself plus its
// linked word/grammar/expression entries (same rollup as its badge).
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
  renderSentences();
}

// 전체 등록 covers every pending sentence that passes the current search and
// filters, not just the page on screen.
async function registerVisibleSentences() {
  const targets = sentenceNoteEntries().filtered.flatMap(sentenceRegistrationTargets);
  if (!targets.length) {
    toast.show("등록할 문장이 없습니다.", { tone: "info" });
    return;
  }
  await registerEntries([...new Set(targets.map(entry => entry.id))]);
}

function renderWordFilters() {
  renderSelectOptions("wordPartFilter", "전체 품사", partOptions);
  renderSelectOptions("wordScriptFilter", "전체 문자", scriptOptions);
  renderSelectOptions("wordReviewFilter", "전체 복습", reviewOptions);
  renderSelectOptions("kanjiReviewFilter", "전체 복습 상태", reviewOptions);
}

// 약한 단어/한자 toggle: label + count (weak items of the kind, ignoring every
// other filter and the search), dimmed and disabled at 0. A toggle left on
// when the count falls to 0 (items stopped being weak) is switched off so the
// list never ends up empty behind a disabled button.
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

const WORD_FILTER_IDS = ["wordPartFilter", "wordScriptFilter", "wordReviewFilter", "wordSourceFilter"];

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

const CARD_KINDS = ["grammar", "expression"];
const CARD_TARGETS = { grammar: "grammarCards", expression: "expressionCards" };
const CARD_LABELS = { grammar: "문법", expression: "표현", kanji: "한자" };
// Kinds that add/edit through the shared note dialog.
const NOTE_DIALOG_KINDS = [...CARD_KINDS, "kanji"];

const cardFilters = {
  grammar: { review: "", source: "" },
  expression: { review: "", source: "" }
};
const cardSort = { grammar: "recent", expression: "recent" };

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

const KANJI_FILTER_IDS = ["kanjiReviewFilter", "kanjiMeaningFilter"];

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
  // The selection grid and its title give way to the session panel (which has
  // its own one-line header) while a run, or its result view, is showing.
  const sessionActive = Boolean(wordQuiz.session || kanjiQuiz.session || sentenceQuiz.session);
  grid.hidden = sessionActive;
  header.hidden = sessionActive;
  const weakOption = byId("quizWeakOption");
  if (weakOption) {
    weakOption.hidden = sessionActive;
  }
}

const QUIZ_UNIT_LABELS = { word: "단어", kanji: "한자", "sentence-meaning": "문장", "sentence-listen": "문장" };
const QUIZ_UNIT_SUBJECT = { word: "단어가", kanji: "한자가", "sentence-meaning": "문장이", "sentence-listen": "문장이" };

// Pool size + startability on each available card, using the same rule the
// question generators use (core.quizAvailability).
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

function loadReviewHideMeaning() {
  try {
    return localStorage.getItem(REVIEW_HIDE_MEANING_STORAGE_KEY) !== "0";
  } catch {
    // localStorage unavailable - use the default (hidden).
    return true;
  }
}

function saveReviewHideMeaning() {
  try {
    localStorage.setItem(REVIEW_HIDE_MEANING_STORAGE_KEY, reviewHideMeaning ? "1" : "0");
  } catch {
    // Ignore write failures - the setting just won't survive a reload.
  }
}

function renderReview() {
  const counts = core.reviewKindCounts(state.items, searchTerm);
  // A kind whose last row was just completed has no tab left to show: fall
  // back to 전체 instead of an empty list.
  reviewKindFilter = core.normalizeReviewKindFilter(reviewKindFilter);
  if (reviewKindFilter && !counts[reviewKindFilter]) {
    reviewKindFilter = "";
  }
  const queueIds = new Set(state.items.map(item => item.id));
  reviewRevealedIds = new Set([...reviewRevealedIds].filter(id => queueIds.has(id)));
  byId("reviewHideMeaning").checked = reviewHideMeaning;
  applyPagePatch(renderReviewPage({
    reviewItems: core.reviewItems(state.items, searchTerm, reviewKindFilter),
    kindFilter: reviewKindFilter,
    kindFilterOptions: core.REVIEW_KIND_FILTER_OPTIONS,
    kindCounts: counts,
    progress: core.reviewQueueProgress(state.items, searchTerm, state.selectedDate || undefined),
    scheduledReviewOptions,
    hideMeaning: reviewHideMeaning,
    revealedIds: reviewRevealedIds,
    helpers: renderHelpers()
  }));
}

function allNotes() {
  return state.notes || [];
}

function noteById(id) {
  return allNotes().find(note => note.id === id) || null;
}

function renderNotes() {
  // The note being read can disappear underneath us (deleted on another
  // device and synced in, or a backup loaded): fall back to the list.
  if (notesView === "read" && !noteById(activeNoteId)) {
    notesView = "list";
    activeNoteId = null;
  }
  const note = notesView === "read" ? noteById(activeNoteId) : null;
  const rendered = note ? renderMarkdown(note.body, { cardKind: wikiLinkKind }) : null;
  noteHeadings = rendered ? rendered.headings : [];
  const matching = core.visibleNotes(allNotes(), searchTerm, noteSort);
  const paged = paginate(matching, pageIndex.notes, pageSizeFor("notes"));
  pageIndex.notes = paged.page;
  applyPagePatch(renderNotesPage({
    view: notesView,
    notes: paged.pageItems,
    total: allNotes().length,
    matched: matching.length,
    sort: noteSort,
    pagination: paginationControls({ page: paged.page, totalPages: paged.totalPages, pageName: "notes" }),
    note,
    rendered,
    searchTerm,
    linksFor: noteLinksFor,
    quizFor: noteQuizFor,
    helpers: renderHelpers()
  }));
  if (notesView === "edit") {
    // Cards may have been registered or deleted since the editor opened.
    renderNoteEditorLinks();
  }
  if (currentPage === "notes") {
    renderToc("notes");
  }
}

// Card links per note, computed once per loaded state: both the note objects
// and state.items are replaced together by every getState().
let noteLinksCache = new WeakMap();

function noteLinksFor(note) {
  let links = noteLinksCache.get(note);
  if (!links) {
    links = core.noteCardLinks(note, state.items);
    noteLinksCache.set(note, links);
  }
  return links;
}

// Per quiz kind, how many of the note's cards a 노트 퀴즈 may ask and how many
// it links to; cached per note object and items array like noteLinksFor.
const noteQuizCache = new WeakMap();

function noteQuizFor(note) {
  const cached = noteQuizCache.get(note);
  if (cached && cached.items === state.items) {
    return cached.counts;
  }
  const counts = core.NOTE_QUIZ_KINDS.map(kind => ({
    kind,
    askable: core.noteQuizQuestionIds(note, state.items, kind).length,
    linked: core.noteQuizLinkedCount(note, state.items, kind)
  }));
  noteQuizCache.set(note, { items: state.items, counts });
  return counts;
}

// The kind a [[제목]] is coloured as: the first registered card with that
// title, in 한자 → 단어 → 문법 → 표현 order.
function wikiLinkKind(title) {
  const cards = core.cardsByTitle(state.items, title);
  return core.NOTE_LINK_KINDS.find(kind => cards.some(card => card.kind === kind)) || "";
}

function hideNoteCardPopover() {
  const popover = byId("noteCardPopover");
  if (popover && !popover.hidden) {
    popover.hidden = true;
    popover.anchor = null;
  }
}

// Shows the card preview under the chip / [[link]] that was clicked (above it
// when there is no room below); clicking the same one again closes it.
function toggleNoteCardPopover(anchor) {
  let popover = byId("noteCardPopover");
  if (popover && !popover.hidden && popover.anchor === anchor) {
    hideNoteCardPopover();
    return;
  }
  if (!popover) {
    popover = document.createElement("div");
    popover.id = "noteCardPopover";
    popover.className = "notebook-popover";
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", "카드 미리보기");
    document.body.appendChild(popover);
  }
  const title = anchor.dataset.noteCardTitle;
  const kind = anchor.dataset.noteCardKind;
  const item = kind ? core.cardByLink(state.items, { kind, title }) : null;
  popover.innerHTML = noteCardPopover({
    title,
    item,
    pageLabel: item ? kindLabels[item.kind] : "",
    meaning: anchor.dataset.noteCardMeaning || "",
    words: "noteCardWord" in anchor.dataset ? kanjiTooltipWords(title, anchor.dataset.noteCardWord) : null,
    helpers: renderHelpers()
  });
  popover.hidden = false;
  popover.anchor = anchor;
  const margin = 8;
  const rect = anchor.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = popover;
  const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));
  const below = rect.bottom + 6;
  const top = below + height + margin <= window.innerHeight ? below : Math.max(margin, rect.top - height - 6);
  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

// The 문장 tab's kanji tooltip lists a couple of other word cards that use the
// kanji; the word the tooltip was opened from is already on screen.
const KANJI_TOOLTIP_WORD_LIMIT = 2;
function kanjiTooltipWords(char, fromWord) {
  return wordsUsingKanji({ title: char }, core.itemsByKind(state.items, "word"))
    .filter(word => String(word.title || "").trim() !== fromWord)
    .slice(0, KANJI_TOOLTIP_WORD_LIMIT);
}

// "○○ 탭에서 보기" in the card preview: that kind's tab, searched for the card.
function openCardPage(kind, title) {
  hideNoteCardPopover();
  if (kind === "word") {
    WORD_FILTER_IDS.forEach(id => { byId(id).value = ""; });
  }
  setSearch(title);
  openPage(pageForKind(kind));
}

function noteEditorDraftNote() {
  return {
    body: byId("noteBodyInput").value,
    links: noteEditorLinks,
    excludedLinks: noteEditorExcluded
  };
}

function renderNoteEditorLinks() {
  const draft = noteEditorDraftNote();
  const links = core.noteCardLinks(draft, state.items);
  const query = byId("noteLinkSearch").value;
  // Only an exclusion that still switches something off is worth showing.
  const excluded = core.normalizeNoteLinks(noteEditorExcluded).filter(link => {
    const item = core.cardByLink(state.items, link);
    const needle = item ? core.autoLinkNeedle(item) : "";
    return Boolean(needle) && draft.body.includes(needle);
  });
  applyPagePatch(renderNoteLinkEditor({
    links,
    excluded,
    query,
    results: core.searchLinkableCards(state.items, query, { exclude: links.filter(link => link.item) }),
    helpers: renderHelpers()
  }));
}

function sameNoteLink(left, right) {
  return core.noteLinkKey(left) === core.noteLinkKey(right);
}

function noteEditorLinksChanged() {
  hideNoteCardPopover();
  saveNoteDraft();
  renderNoteEditorLinks();
}

function addNoteEditorLink(link) {
  noteEditorExcluded = noteEditorExcluded.filter(candidate => !sameNoteLink(candidate, link));
  noteEditorLinks = core.normalizeNoteLinks([...noteEditorLinks, link]);
  byId("noteLinkSearch").value = "";
  noteEditorLinksChanged();
  byId("noteLinkSearch").focus();
}

// A hand-added link is simply dropped; an auto-detected one would come
// straight back, so it is remembered as excluded instead.
function removeNoteEditorLink(link, origin) {
  noteEditorLinks = noteEditorLinks.filter(candidate => !sameNoteLink(candidate, link));
  if (origin === "auto") {
    noteEditorExcluded = core.normalizeNoteLinks([...noteEditorExcluded, link]);
  }
  noteEditorLinksChanged();
}

function restoreNoteEditorLink(link) {
  noteEditorExcluded = noteEditorExcluded.filter(candidate => !sameNoteLink(candidate, link));
  noteEditorLinksChanged();
}

function scrollNotesToTop() {
  byId("notes").scrollIntoView({ block: "start" });
}

function showNotesList() {
  notesView = "list";
  activeNoteId = null;
  renderNotes();
  scrollNotesToTop();
}

function openNote(id) {
  if (!noteById(id)) {
    return;
  }
  notesView = "read";
  activeNoteId = id;
  renderNotes();
  scrollNotesToTop();
}

function loadNoteDraft() {
  try {
    const parsed = JSON.parse(localStorage.getItem(NOTE_DRAFT_STORAGE_KEY) || "null");
    if (parsed && typeof parsed === "object" && typeof parsed.body === "string") {
      return {
        noteId: String(parsed.noteId || ""),
        title: String(parsed.title || ""),
        body: parsed.body,
        links: core.normalizeNoteLinks(parsed.links),
        excludedLinks: core.normalizeNoteLinks(parsed.excludedLinks)
      };
    }
  } catch {
    // localStorage unavailable or a malformed value - there is no draft.
  }
  return null;
}

// `noteId` is "" for a note that has never been saved, so a draft of a new
// note is offered again the next time 새 노트 is pressed.
function saveNoteDraft() {
  if (notesView !== "edit") {
    return;
  }
  try {
    localStorage.setItem(NOTE_DRAFT_STORAGE_KEY, JSON.stringify({
      noteId: noteEditorIsNew ? "" : activeNoteId,
      title: byId("noteTitleInput").value,
      body: byId("noteBodyInput").value,
      links: noteEditorLinks,
      excludedLinks: noteEditorExcluded
    }));
  } catch {
    // Ignore write failures - the draft just won't survive a reload.
  }
}

function clearNoteDraft() {
  try {
    localStorage.removeItem(NOTE_DRAFT_STORAGE_KEY);
  } catch {
    // Nothing to clear.
  }
}

function setNoteEditorStatus(message, { draft = false } = {}) {
  byId("noteEditorStatusText").textContent = message;
  byId("noteDiscardDraftBtn").hidden = !draft;
  byId("noteEditorStatus").hidden = !message;
}

function fillNoteEditor({ title = "", body = "", links = [], excludedLinks = [] }) {
  byId("noteTitleInput").value = title || "";
  byId("noteBodyInput").value = body || "";
  byId("noteLinkSearch").value = "";
  noteEditorLinks = core.normalizeNoteLinks(links);
  noteEditorExcluded = core.normalizeNoteLinks(excludedLinks);
  renderNotePreview();
  renderNoteEditorLinks();
}

function renderNotePreview() {
  const body = byId("noteBodyInput").value;
  byId("notePreview").innerHTML = body.trim()
    ? renderMarkdown(body, { cardKind: wikiLinkKind }).html
    : `<p class="muted">본문을 입력하면 여기에 미리보기가 나타납니다.</p>`;
}

// 편집/미리보기 toggle. Only matters on narrow screens; wide screens show
// both panes side by side regardless of the selected one.
function setNoteEditorPane(pane) {
  const active = pane === "preview" ? "preview" : "write";
  byId("noteEditor").dataset.pane = active;
  document.querySelectorAll("[data-note-pane]").forEach(tab => {
    const selected = tab.dataset.notePane === active;
    tab.classList.toggle("active", selected);
    tab.setAttribute("aria-selected", String(selected));
  });
}

// Opens the editor on an existing note, or on a blank one when `id` matches
// no note. A leftover draft for the same note is restored instead of the
// stored text - that is the whole point of keeping it.
function openNoteEditor(id) {
  const note = id ? noteById(id) : null;
  noteEditorIsNew = !note;
  activeNoteId = note ? note.id : nextId("note");
  const draft = loadNoteDraft();
  const restoreDraft = Boolean(draft)
    && draft.noteId === (note ? note.id : "")
    && core.noteDraftIsDirty(note, draft);
  byId("noteEditorHeading").textContent = note ? "노트 수정" : "새 노트";
  fillNoteEditor(restoreDraft ? draft : (note || {}));
  setNoteEditorStatus(restoreDraft ? "저장하지 않은 초안을 불러왔습니다." : "", { draft: restoreDraft });
  setNoteEditorPane("write");
  notesView = "edit";
  renderNotes();
  scrollNotesToTop();
  byId(note ? "noteBodyInput" : "noteTitleInput").focus();
}

function noteEditorIsDirty() {
  return core.noteDraftIsDirty(noteEditorIsNew ? null : noteById(activeNoteId), {
    title: byId("noteTitleInput").value,
    body: byId("noteBodyInput").value,
    links: noteEditorLinks,
    excludedLinks: noteEditorExcluded
  });
}

function leaveNoteEditor() {
  hideNoteCardPopover();
  clearNoteDraft();
  setNoteEditorStatus("");
  if (noteEditorIsNew || !noteById(activeNoteId)) {
    notesView = "list";
    activeNoteId = null;
  } else {
    notesView = "read";
  }
  renderNotes();
  scrollNotesToTop();
}

async function cancelNoteEdit() {
  if (noteEditorIsDirty()) {
    const confirmed = await confirmModal.confirm({
      title: "변경 내용 버리기",
      message: "저장하지 않은 변경 내용을 버릴까요?",
      confirmLabel: "버리기",
      cancelLabel: "계속 편집",
      tone: "danger"
    });
    if (!confirmed) {
      return;
    }
  }
  leaveNoteEditor();
}

// Throws the restored draft away and goes back to the stored text, staying
// in the editor.
function discardNoteDraft() {
  const note = noteEditorIsNew ? null : noteById(activeNoteId);
  clearNoteDraft();
  fillNoteEditor(note || {});
  setNoteEditorStatus("");
  byId("noteBodyInput").focus();
}

async function saveNoteFromEditor(event) {
  event.preventDefault();
  const title = byId("noteTitleInput").value.trim();
  const body = byId("noteBodyInput").value;
  if (!title && !body.trim()) {
    setNoteEditorStatus("제목이나 본문을 입력한 뒤 저장하세요.");
    byId("noteBodyInput").focus();
    return;
  }
  try {
    state = await store.upsertNote({
      id: activeNoteId,
      title,
      body,
      links: noteEditorLinks,
      excludedLinks: noteEditorExcluded
    }, selectedDate);
  } catch (error) {
    // The draft stays in localStorage, so nothing typed is lost.
    setNoteEditorStatus(`저장하지 못했습니다: ${error?.message || String(error)}`);
    return;
  }
  hideNoteCardPopover();
  clearNoteDraft();
  setNoteEditorStatus("");
  noteEditorIsNew = false;
  notesView = "read";
  renderAll();
  scrollNotesToTop();
}

function closeNoteMenus() {
  document.querySelectorAll("details.notebook-menu[open]").forEach(menu => {
    menu.open = false;
  });
}

// The menu list is position: fixed (the list and .main clip overflow, which
// would cut a menu hanging off the last row): place it under the ⋯ button,
// right-aligned, or above it when there is no room below.
function positionNoteMenu(menu) {
  if (!menu.open) {
    return;
  }
  const list = menu.querySelector(".notebook-menu-list");
  const rect = menu.querySelector("summary").getBoundingClientRect();
  const margin = 8;
  const { offsetWidth: width, offsetHeight: height } = list;
  const below = rect.bottom + 4;
  const top = below + height + margin <= window.innerHeight ? below : Math.max(margin, rect.top - height - 4);
  const left = Math.max(margin, Math.min(rect.right - width, window.innerWidth - width - margin));
  list.style.top = `${Math.round(top)}px`;
  list.style.left = `${Math.round(left)}px`;
}

async function toggleNotePinned(id) {
  const note = noteById(id);
  if (!note) {
    return;
  }
  state = await store.upsertNote({ id, pinned: !note.pinned }, selectedDate);
  renderAll();
}

// Saves a copy and leaves the user where they were: the copy shows up in the
// list (first, under the default sort) rather than opening in the editor.
async function duplicateNote(id) {
  const note = noteById(id);
  if (!note) {
    return;
  }
  state = await store.upsertNote({ id: nextId("note"), ...core.duplicateNoteFields(note) }, selectedDate);
  if (notesView === "read") {
    notesView = "list";
    activeNoteId = null;
  }
  resetPageIndex("notes");
  renderAll();
  scrollNotesToTop();
}

async function deleteNote(id) {
  const note = noteById(id);
  if (!note) {
    return;
  }
  const displayTitle = core.noteDisplayTitle(note);
  const wasReading = activeNoteId === id && notesView === "read";
  state = await store.deleteNote(id, selectedDate);
  if (activeNoteId === id && notesView !== "edit") {
    notesView = "list";
    activeNoteId = null;
  }
  renderAll();
  showDeleteUndoToast({
    kind: "note",
    label: displayTitle,
    onUndo: async () => {
      state = await store.restoreNote(id, selectedDate);
      if (wasReading && currentPage === "notes" && notesView === "list") {
        notesView = "read";
        activeNoteId = id;
      }
      renderAll();
    }
  });
}

function focusReviewRow(id) {
  const row = [...document.querySelectorAll("#reviewCards .review-row")].find(candidate => candidate.dataset.itemId === id);
  row?.querySelector("[data-review-value]")?.focus();
}

// One click on an interval saves that single item through the same
// store.completeReview call "선택 복습 완료" used (review, due date,
// lastReviewedAt), then offers a 5s undo.
async function saveReviewInterval(id, review, { fromKeyboard = false } = {}) {
  const item = state.items.find(candidate => candidate.id === id);
  if (reviewSaving || !item || !scheduledReviewOptions.includes(review)) {
    return;
  }
  reviewSaving = true;
  try {
    const rows = [...document.querySelectorAll("#reviewCards .review-row")];
    const rowIndex = rows.findIndex(row => row.dataset.itemId === id);
    const snapshot = core.reviewSnapshot(item);
    state = await store.completeReview([{ id, review }], selectedDate);
    reviewRevealedIds.delete(id);
    showReviewToast({ id, title: item.title, review, snapshot });
    renderAll();
    if (fromKeyboard) {
      // The saved row just left the list: keep keyboard triage going on
      // whichever row took its place.
      const next = document.querySelectorAll("#reviewCards .review-row")[rowIndex]
        || document.querySelector("#reviewCards .review-row:last-child");
      next?.querySelector("[data-review-value]")?.focus();
    }
  } finally {
    reviewSaving = false;
  }
}

function showReviewToast(undo) {
  reviewUndo = undo;
  toast.show(`${undo.title} → ${undo.review}`, {
    tone: "info",
    durationMs: REVIEW_UNDO_MS,
    actionLabel: "되돌리기",
    onAction: undoReviewInterval,
    onDismiss: ({ reason }) => {
      if (reason !== "action" && reviewUndo === undo) {
        reviewUndo = null;
      }
    }
  });
}

function hideReviewToast() {
  if (reviewUndo) {
    reviewUndo = null;
    toast.hide("manual");
  }
}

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

async function undoReviewInterval() {
  const undo = reviewUndo;
  if (!undo || reviewSaving) {
    return;
  }
  reviewSaving = true;
  try {
    reviewUndo = null;
    toast.hide("action");
    state = await store.restoreItemReview(undo.id, undo.snapshot, selectedDate);
    renderAll();
    focusReviewRow(undo.id);
  } finally {
    reviewSaving = false;
  }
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

function renderStorageStatus() {
  applyPagePatch({
    text: {
      storageStatus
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
  // A note that is being read lists its own headings (h1-h3) instead of the
  // page's fixed sections. Heading text is user input, hence the escaping.
  const noteToc = pageId === "notes" && notesView === "read"
    ? noteHeadings.filter(heading => heading.level <= 3 && heading.text).map(heading => [heading.id, heading.text, ""])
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
  // The tabbar scrolls sideways when it does not fit (narrow windows, the
  // mobile bottom bar): keep the current tab visible. "nearest" on both axes
  // so this never moves the page itself.
  document.querySelector(".tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function updateDailyEntryPlaceholder() {
  const input = byId("dailyEntryInput");
  if (!input) {
    return;
  }
  input.placeholder = aiSentenceAnalysisEnabled
    ? aiSentenceAnalysisPlaceholder
    : dailyEntryInputDefaultPlaceholder;
}

function updateDailyEntryMaxLength() {
  const input = byId("dailyEntryInput");
  if (!input) {
    return;
  }
  if (aiSentenceAnalysisEnabled) {
    input.maxLength = aiSentenceAnalysisMaxLength;
  } else {
    input.removeAttribute("maxlength");
  }
}

function updateManualEntryPlaceholder() {
  if (entryMode !== "sentence") {
    byId("manualEntryInput").placeholder = manualEntryPlaceholders[entryMode];
  }
}

function activeEntryInput() {
  return byId(entryMode === "sentence" ? "dailyEntryInput" : "manualEntryInput");
}

// 오늘 공부 input tabs: 문장 uses the structured sentence box (+ AI analysis);
// 단어/문법/표현 share the single-item box.
function setEntryMode(mode) {
  entryMode = mode;
  const manual = mode !== "sentence";
  document.querySelectorAll("[data-entry-mode]").forEach(tab => {
    const active = tab.dataset.entryMode === mode;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  });
  byId("sentenceEntryFields").hidden = manual;
  byId("manualEntryFields").hidden = !manual;
  byId("addDailyEntryBtn").hidden = manual;
  byId("addManualEntryBtn").hidden = !manual;
  byId("addManualEntryBtn").textContent = `${kindLabels[mode] || "항목"} 추가`;
  byId("aiSentenceAnalysisStatus").hidden = manual;
  updateManualEntryPlaceholder();
  byId("entryFormatHelp").innerHTML = entryFormatHelp(mode, { escapeHtml });
  activeEntryInput().focus();
}

function openPage(pageId) {
  if (!byId(pageId)) {
    return;
  }
  currentPage = pageId;
  hideNoteCardPopover();
  renderAll();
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
    openPage("words");
    return;
  }
  if (filter === "pending") {
    setSearch("");
    openPage("home");
    byId("home-today").scrollIntoView({ block: "start" });
  }
}

function addTask() {
  taskModal.open({
    onSave: async ({ title, tag, note }) => {
      state = await store.addTask({
        id: nextId("task"),
        title,
        note,
        tag,
        done: false,
        studyDate: selectedDate
      });
      renderAll();
      toast.show(`'${title}' 할 일을 추가했습니다.`, { tone: "success" });
    }
  });
}

async function toggleTask(id) {
  const task = state.tasks.find(candidate => candidate.id === id);
  if (!task) {
    return;
  }
  state = await store.updateTaskDone(task.id, !task.done, selectedDate);
  renderAll();
}

async function addDailyEntryFromInput() {
  if (aiSentenceAnalysisInProgress) {
    return;
  }
  const input = byId("dailyEntryInput");
  const rawInput = input.value.trim();
  if (!rawInput) {
    input.focus();
    return;
  }

  let rawText = rawInput;
  if (!aiSentenceAnalysisEnabled && core.looksLikeSentenceBlockAttempt(rawInput)) {
    // Only gate text that actually looks like an attempted structured
    // block (a "#" line, or a 읽기/해석 line) - plain single-line free text
    // is a legitimate existing quick-entry style handled fine by
    // parseDailyEntry (see core.looksLikeSentenceBlockAttempt) and must
    // keep saving as before. The AI path is validated separately below
    // (server + core.hasValidSentenceBlockStructure on the AI's own
    // output), so this only runs for the manual/non-AI path.
    const diagnosis = core.diagnoseSentenceBlockStructure(rawInput);
    if (!diagnosis.valid) {
      setAiSentenceAnalysisStatus(`문장 형식이 올바르지 않습니다. 누락: ${diagnosis.missing.join(", ")}`);
      return;
    }
  }
  if (aiSentenceAnalysisEnabled) {
    if (!accountSession) {
      setAiSentenceAnalysisStatus("로그인 유저만 사용 가능합니다. (설정탭)");
      return;
    }
    if (rawInput.length > aiSentenceAnalysisMaxLength) {
      setAiSentenceAnalysisStatus(aiSentenceAnalysisTooLongMessage);
      return;
    }

    setAiSentenceAnalysisBusy(true);
    setAiSentenceAnalysisStatus("AI 문장 분석 중입니다.");
    try {
      const invokeResult = await sync.invokeFunction("analyze-sentence", { sentence: rawInput });
      if (invokeResult.skipped) {
        const message = invokeResult.reason === "no-session"
          ? "로그인 유저만 사용 가능합니다."
          : invokeResult.reason === "disabled"
            ? "Supabase 환경변수가 설정되지 않았습니다."
            : `AI 분석 요청이 실패했습니다: ${invokeResult.error?.message || invokeResult.reason}`;
        setAiSentenceAnalysisStatus(message);
        return;
      }

      const result = invokeResult.data;
      if (!result?.ok) {
        const reasonMessages = {
          "too-long": aiSentenceAnalysisTooLongMessage,
          "rate-limited-minute": "AI 분석은 1분에 한 번만 사용할 수 있습니다. 잠시 후 다시 시도해 주세요.",
          "rate-limited-daily": "오늘의 AI 분석 사용량(100회)을 모두 사용했습니다."
        };
        setAiSentenceAnalysisStatus(result?.message || reasonMessages[result?.reason] || "AI 분석 요청이 실패했습니다.");
        return;
      }
      if (!core.hasValidSentenceBlockStructure(result.rawText)) {
        setAiSentenceAnalysisStatus("AI 분석 결과가 올바른 형식이 아닙니다. 다시 시도해 주세요.");
        return;
      }
      rawText = result.rawText;
      setAiSentenceAnalysisStatus("AI 분석 결과를 문장 카드에 추가했습니다.");
    } catch (error) {
      const message = error.message || String(error);
      setAiSentenceAnalysisStatus(`AI 분석 요청이 실패했습니다: ${message}`);
      return;
    } finally {
      setAiSentenceAnalysisBusy(false);
    }
  }

  state = await store.addDailyEntry({
    studyDate: selectedDate,
    kind: "sentence",
    rawText
  });
  state = await store.saveStudyLog({
    studyDate: selectedDate,
    minutes: Math.min(90, Number(state.studyLog.minutes || 0) + 10),
    summary: state.studyLog.summary || "오늘 추가한 문장을 복습하세요.",
    note: state.studyLog.note || ""
  });
  input.value = "";
  if (!aiSentenceAnalysisEnabled) {
    setAiSentenceAnalysisStatus("");
  }
  renderAll();
}

function setAiSentenceAnalysisBusy(busy) {
  aiSentenceAnalysisInProgress = busy;
  const addButton = byId("addDailyEntryBtn");
  const checkbox = byId("aiSentenceAnalysisCheckbox");
  if (addButton) {
    addButton.disabled = busy;
    addButton.textContent = busy ? "분석 중" : "문장 추가";
  }
  if (checkbox) {
    checkbox.disabled = busy;
  }
}

function setAiSentenceAnalysisStatus(message) {
  const element = byId("aiSentenceAnalysisStatus");
  if (element) {
    element.textContent = message;
  }
}

function aiAnalysisLimitsMessage() {
  const { perMinute, perDay, maxChars } = core.AI_ANALYSIS_LIMITS;
  return `AI 문장 분석 사용 중 — 제한: 분당 ${perMinute}회 · 하루 ${perDay}회 · 최대 ${maxChars}자`;
}

async function addManualEntryFromInput() {
  const input = byId("manualEntryInput");
  const rawText = input.value.trim();
  const kind = entryMode;
  if (!rawText) {
    input.focus();
    return;
  }
  state = await store.addDailyEntry({
    studyDate: selectedDate,
    kind,
    rawText
  });
  input.value = "";
  renderAll();
}

async function registerLearnedEntries() {
  // Sentences are registerable too (they become 문장 items), so the
  // button collects unregistered entries of every kind, not just the
  // word/grammar/expression children.
  const targets = dailyEntriesForSelectedDate().filter(entry => core.entryNeedsRegistration(entry));
  if (!targets.length) {
    toast.show("등록할 문장, 새 단어, 새 문법, 새 표현이 없습니다.", { tone: "info" });
    return;
  }
  await registerEntries(targets.map(entry => entry.id));
}

// A single row's 등록 button only speaks up when something went wrong; the
// row's own check mark is the success feedback.
async function registerEntries(ids, { quiet = false } = {}) {
  const response = await store.registerDailyEntries(ids, selectedDate);
  state = response.state;
  const registered = response.result.registered || [];
  const linked = response.result.linked || [];
  const duplicates = response.result.duplicates || [];
  // errors was silently dropped here: the adapter reports per-entry failures
  // (a failed write) and a missing entry id, and this toast used to show only the
  // registered/duplicate counts - so a partial failure looked like a success.
  // Desktop already listed all four; the shape now matches.
  const errors = response.result.errors || [];
  if (!quiet || duplicates.length || errors.length) {
    const message = [
      registered.length ? `등록 ${registered.length}개` : "",
      linked.length ? `원본 문장 추가 ${linked.length}개` : "",
      duplicates.length ? `중복 ${duplicates.length}개` : "",
      errors.length ? `오류: ${errors.join(", ")}` : ""
    ].filter(Boolean).join("\n") || "등록된 항목이 없습니다.";
    const tone = errors.length ? "error" : registered.length || linked.length ? "success" : "info";
    toast.show(message, { tone });
  }
  renderAll();
}

function openAddItemDialog(kind) {
  if (kind === "word") {
    openWordDialog();
    return;
  }
  if (NOTE_DIALOG_KINDS.includes(kind)) {
    openNoteDialog(kind);
    return;
  }
  itemModal.open({
    kind,
    onSave: async fields => {
      state = await store.upsertItem({
        id: nextId(kind),
        kind,
        title: fields.title,
        reading: fields.reading,
        meaning: fields.meaning,
        // No `level`: this used to stamp "N3" on every new item and "웹" on every
        // 자료, neither of which the user asked for. 레벨/난이도 is free text the user
        // fills in from the edit dialog, so it starts empty.
        part: "",
        script: "",
        review: kind === "source" ? "" : "대기",
        source: kind === "source" ? fields.source : "웹 미리보기",
        note: "",
        kanji: kind === "source" ? fields.kanji : "",
        studyDate: selectedDate
      });
      renderAll();
      openPage(pageForKind(kind));
    }
  });
}

function openEditItemDialog(id) {
  const item = state.items.find(candidate => candidate.id === id);
  if (!item) {
    return;
  }
  if (item.kind === "word") {
    openWordDialog(item);
    return;
  }
  if (NOTE_DIALOG_KINDS.includes(item.kind)) {
    openNoteDialog(item.kind, item);
    return;
  }
  itemModal.open({
    kind: item.kind,
    item,
    onSave: async fields => {
      const payload = {
        ...item,
        title: fields.title,
        reading: fields.reading,
        meaning: fields.meaning,
        studyDate: selectedDate
      };
      if (item.kind === "source") {
        payload.source = fields.source;
        payload.kanji = fields.kanji;
      }
      state = await store.upsertItem(payload);
      renderAll();
    },
    onDelete: target => deleteItem(target.id)
  });
}

let wordDialogItemId = "";

function openWordDialog(word = null) {
  wordDialogItemId = word?.id || "";
  byId("wordDialogTitle").textContent = word ? "단어 수정" : "단어 추가";
  byId("wordDialogFields").innerHTML = wordFormFields({ word: word || {}, partOptions, scriptOptions, escapeHtml });
  byId("wordDialog").showModal();
  byId("wordDialogForm").elements.title.focus();
}

async function saveWordDialog(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const fields = Object.fromEntries(["title", "reading", "meaning", "kanji", "part", "script"]
    .map(name => [name, String(form.elements[name].value || "").trim()]));
  if (!fields.title || !fields.meaning) {
    form.reportValidity();
    return;
  }
  const existing = state.items.find(item => item.id === wordDialogItemId);
  state = await store.upsertItem(existing
    ? { ...existing, ...fields, studyDate: selectedDate }
    : {
        id: nextId("word"),
        kind: "word",
        ...fields,
        review: "대기",
        source: "웹 미리보기",
        note: "",
        studyDate: selectedDate
      });
  byId("wordDialog").close();
  renderAll();
  if (!existing) {
    openPage("words");
  }
}

let noteDialogItemId = "";
let noteDialogKind = "grammar";

function openNoteDialog(kind, item = null) {
  noteDialogKind = kind;
  noteDialogItemId = item?.id || "";
  byId("noteDialogTitle").textContent = `${CARD_LABELS[kind]} ${item ? "수정" : "추가"}`;
  byId("noteDialogDelete").hidden = !item;
  byId("noteDialogFields").innerHTML = noteFormFields({
    kind,
    item: item || {},
    escapeHtml,
    linkedWords: kind === "kanji" && item ? wordsUsingKanji(item, core.itemsByKind(state.items, "word")) : []
  });
  byId("noteDialog").showModal();
  byId("noteDialogForm").elements.title.focus();
}

async function saveNoteDialog(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const names = noteDialogKind === "grammar" ? ["title", "meaning", "note"] : ["title", "reading", "meaning", "note"];
  const fields = Object.fromEntries(names.map(name => [name, String(form.elements[name].value || "").trim()]));
  // 한자 only needs the character; 뜻/읽기 can be filled in later.
  if (!fields.title || (noteDialogKind !== "kanji" && !fields.meaning)) {
    form.reportValidity();
    return;
  }
  const existing = state.items.find(item => item.id === noteDialogItemId);
  if (existing && noteDialogKind === "kanji" && !fields.note && existing.note) {
    // The auto-generated source-word note is hidden in the form; an empty memo
    // field must not wipe it.
    const linked = wordsUsingKanji(existing, core.itemsByKind(state.items, "word"));
    if (!kanjiMemo(existing, linked)) {
      fields.note = existing.note;
    }
  }
  state = await store.upsertItem(existing
    ? { ...existing, ...fields, studyDate: selectedDate }
    : {
        id: nextId(noteDialogKind),
        kind: noteDialogKind,
        reading: "",
        ...fields,
        part: "",
        script: "",
        review: "대기",
        source: "웹 미리보기",
        kanji: "",
        studyDate: selectedDate
      });
  byId("noteDialog").close();
  renderAll();
  if (!existing) {
    openPage(pageForKind(noteDialogKind));
  }
}

function sourceProgressInputValue(item) {
  const progress = core.sourceProgress(item);
  return progress > 0 ? String(progress) : "";
}

async function deleteItem(id) {
  const item = state.items.find(candidate => candidate.id === id);
  if (!item) {
    return false;
  }
  state = await store.deleteItem(id, selectedDate);
  renderAll();
  showDeleteUndoToast({
    kind: "item",
    label: item.title,
    onUndo: async () => {
      state = await store.restoreItem(id, selectedDate);
      renderAll();
    }
  });
  return true;
}

async function deleteDailyEntry(id) {
  const entry = (state.allDailyEntries || state.dailyEntries).find(candidate => candidate.id === id);
  if (!entry) {
    return;
  }
  state = await store.deleteDailyEntry(id, selectedDate);
  renderAll();
  showDeleteUndoToast({
    kind: "dailyEntry",
    label: entry.title,
    onUndo: async () => {
      state = await store.restoreDailyEntry(id, selectedDate);
      renderAll();
    }
  });
}

function startQuiz(kind) {
  startQuizSession(kind, quizCtx());
}

// Why a 노트 퀴즈 cannot start, for each core.quizAvailability reason.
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

// 노트 퀴즈: every askable card of `kind` linked to the note, asked once. The
// scope rides on the quiz state, so 다음 문제 / 다시 풀기 stay inside the note.
function startNoteQuiz(noteId, kind) {
  const note = noteById(noteId);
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

// 다시 풀기 of a scoped run: re-read the note's cards (they may have changed);
// a note deleted meanwhile keeps the ids the run started with.
function replayScopedQuiz(scope, kind) {
  if (scope.noteId && noteById(scope.noteId)) {
    startNoteQuiz(scope.noteId, kind);
  } else {
    startQuizSession(kind, quizCtx(), { scope });
  }
}

// 노트로 돌아가기 on a scoped run's result: leave the run and read that note
// (the list when it no longer exists; an open editor is left as it is).
function openNoteFromQuiz(noteId) {
  exitQuizSessionImpl(quizCtx());
  if (notesView !== "edit") {
    const note = noteById(noteId);
    notesView = note ? "read" : "list";
    activeNoteId = note ? note.id : null;
  }
  openPage("notes");
}

async function submitQuizChoice(kind, selectedAnswer) {
  await submitQuizChoiceImpl(kind, selectedAnswer, quizCtx());
}

async function resetSampleData() {
  const confirmed = await confirmModal.confirm({
    title: "모든 데이터 초기화",
    message: "저장된 공부 데이터를 모두 지우고 샘플 데이터로 되돌릴까요? 되돌릴 수 없습니다.",
    confirmLabel: "초기화",
    tone: "danger"
  });
  if (!confirmed) {
    return;
  }
  state = await store.resetSampleData();
  resetTransientUiState();
  storageStatus = "모든 데이터를 초기화했습니다. (샘플 데이터)";
  renderAll();
  toast.show("모든 데이터를 샘플 데이터로 초기화했습니다.", { tone: "success" });
}

async function downloadBackup() {
  try {
    const exported = await store.exportData();
    const payload = {
      format: backupFormat,
      version: backupVersion,
      exportedAt: new Date().toISOString(),
      data: exported.data
    };
    const fileName = backupFileName();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    setStorageStatus(`백업 다운로드를 시작했습니다: ${fileName}`);
    toast.show(`백업 다운로드를 시작했습니다: ${fileName}`, { tone: "success" });
  } catch (error) {
    const message = error.message || String(error);
    setStorageStatus(`백업 다운로드 실패: ${message}`);
    toast.show(`백업 다운로드 실패\n${message}`, { tone: "error" });
  }
}

async function loadBackupFromFile(event) {
  const input = event.currentTarget;
  const file = input.files?.[0];
  if (!file) {
    return;
  }

  try {
    const confirmed = await confirmModal.confirm({
      title: "백업으로 교체",
      message: "지금 저장된 일본어 공부 데이터를 지우고 선택한 백업으로 교체할까요?",
      confirmLabel: "교체",
      tone: "danger"
    });
    if (!confirmed) {
      return;
    }
    const backup = core.parseBackupFile(await file.text());
    state = await store.importFullBackup(backup);
    resetTransientUiState();
    storageStatus = `백업 교체 완료: ${file.name}`;
    renderAll();
    toast.show(`백업 교체를 완료했습니다: ${file.name}`, { tone: "success" });
  } catch (error) {
    const message = error.message || String(error);
    setStorageStatus(`백업 교체 실패: ${message}`);
    toast.show(`백업 교체 실패\n${message}`, { tone: "error" });
  } finally {
    input.value = "";
  }
}

async function mergeBackupFromFile(event) {
  const input = event.currentTarget;
  const file = input.files?.[0];
  if (!file) {
    return;
  }

  try {
    const confirmed = await confirmModal.confirm({
      title: "백업 합치기",
      message: "선택한 백업 데이터를 현재 데이터에 합칠까요? 겹치는 항목은 더 최근에 수정된 쪽이 남습니다.",
      confirmLabel: "합치기",
      tone: "primary"
    });
    if (!confirmed) {
      return;
    }
    const backup = core.parseBackupFile(await file.text());
    const current = await store.exportData();
    const result = core.mergeBackupData(core.backupData(current), core.backupData(backup), selectedDate || todayKey());
    state = await store.importFullBackup({ data: result.data });
    resetTransientUiState();
    storageStatus = `백업 합치기 완료: ${file.name} · 추가 ${result.summary.added}개, 갱신 ${result.summary.updated}개, 중복 제외 ${result.summary.skipped}개`;
    renderAll();
    toast.show(storageStatus, { tone: "success" });
  } catch (error) {
    const message = error.message || String(error);
    setStorageStatus(`백업 합치기 실패: ${message}`);
    toast.show(`백업 합치기 실패\n${message}`, { tone: "error" });
  } finally {
    input.value = "";
  }
}

function resetTransientUiState() {
  selectedDate = state.selectedDate;
  calendarMonth = selectedDate.slice(0, 7);
  searchTerm = "";
  wordSort = { key: "", direction: "" };
  wordQuiz = emptyQuiz();
  kanjiQuiz = emptyQuiz();
  reviewRevealedIds = new Set();
  reviewUndo = null;
  deleteUndoToken = null;
  toast.hide("manual");
  byId("globalSearch").value = "";
}

function backupFileName() {
  const stamp = new Date().toISOString().slice(0, 19).replace("T", "-").replaceAll(":", "");
  return `nihongo-study-backup-${stamp}.json`;
}

function setStorageStatus(message) {
  storageStatus = message;
  const element = byId("storageStatus");
  if (element) {
    element.textContent = message;
  }
}

function moveCalendarMonth(offset) {
  const [year, month] = calendarMonth.split("-").map(Number);
  const next = new Date(year, month - 1 + offset, 1);
  calendarMonth = toDateKey(next).slice(0, 7);
  renderCalendar();
}

// 원본 문장 링크: 문장 탭에서 해당 문장 카드를 펼쳐 보여 준다. 검색·필터에
// 가려지지 않도록 풀고, 카드가 있는 쪽으로 넘긴다. 문장 탭에 없는 문장이면
// 예전처럼 그 날짜의 오늘 공부 탭으로 간다.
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
    openPage("today");
    window.setTimeout(() => {
      byId(`daily-entry-${id}`)?.scrollIntoView({ block: "center" });
    }, 0);
    return;
  }
  pageIndex.sentences = Math.floor(index / pageSizeFor("sentences")) + 1;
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

// Same technique as syncSetup.js's isNativePlatform() (used there for the
// Google login flow): Capacitor.isNativePlatform() is true only inside the
// Android app shell, never in a regular browser tab.
function isNativePlatform() {
  return Boolean(Capacitor?.isNativePlatform?.());
}

// Root cause of TTS silently doing nothing in the Android app: the system
// WebView Capacitor runs in doesn't implement the Web Speech synthesis API
// (window.speechSynthesis is undefined there), so the browser branch below
// was always a no-op on native. Native builds now go through the
// @capacitor-community/text-to-speech plugin instead, which wraps each
// platform's real TTS engine (Android TextToSpeech / iOS AVSpeechSynthesizer).
//
// Every current caller ([data-speak-text] click delegation below, and the
// sentence quiz's listen-mode auto-play via quizCtx().speak) only ever
// passes a word/sentence/grammar/expression *title* - see the speakerButton()
// call sites in packages/ui/pages - which is always Japanese in this app's
// data model (only reading/meaning fields ever hold hiragana/Korean text,
// and neither is ever spoken). So a single hardcoded "ja-JP" is correct for
// every call site; there is no Korean text path through speak().
function showSpeechNotice(message) {
  toast.show(message, { tone: "info", durationMs: 4200 });
}

// Provider order: desktop VOICEVOX (falls back to the browser voice when the
// engine is down) -> Capacitor native -> browser speechSynthesis. See
// ttsProviders.js.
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

// Result count for the tab being viewed; null where the tab lists no results.
function searchResultCount() {
  switch (currentPage) {
    case "sources": return items("source").length;
    case "sentences": return sentenceNoteEntries().filtered.length;
    case "words": return items("word").length;
    case "grammar": return items("grammar").length;
    case "expressions": return items("expression").length;
    case "kanji": return items("kanji").length;
    case "review": return core.reviewItems(state.items, searchTerm, reviewKindFilter).length;
    case "notes": return core.visibleNotes(allNotes(), searchTerm).length;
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

// Korean meaning of a daily sentence entry by id (sourceSentences only carry
// id/title/studyDate). Index rebuilt only when the entries array changes.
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

// A sentence matches when every search term appears in its own title/reading/
// meaning plus those of its linked word/grammar/expression/kanji entries.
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
    getAiSentenceAnalysisEnabled: () => aiSentenceAnalysisEnabled,
    setAiSentenceAnalysisEnabled: enabled => { aiSentenceAnalysisEnabled = enabled; },
    updateDailyEntryPlaceholder,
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

// Build-time gate for the temporary #mobileAdSlot placeholder (see
// packages/ui/styles/mobile.css / layout.css) - the element always ships
// in the shell markup, but mobile.css only shows it for
// .mobile-ad-slot--enabled, and that class is only added here when
// VITE_SHOW_AD_PLACEHOLDER=true was set at build time. Absent/false (the
// default, and every release build unless explicitly opted in) leaves the
// slot with layout.css's unconditional `display: none`, i.e. completely
// hidden at every width. Guards access to import.meta.env the same way
// packages/sync/src/config.js's readEnv() does, so this stays safe to call
// in any environment (tests, SSR, etc.) that doesn't define import.meta.env.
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
