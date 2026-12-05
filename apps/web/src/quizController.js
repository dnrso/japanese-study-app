import * as core from "@nihongo-study/core";
import {
  renderKanjiQuizPage,
  renderSentenceQuizPage,
  renderWordQuizPage,
  reviewOptions
} from "@nihongo-study/ui";
import { todayKey } from "@nihongo-study/storage-core";
import { escapeHtml } from "./templates.js";
import {
  emptyQuiz,
  emptySentenceQuiz,
  exitQuizSession as exitQuizSessionImpl,
  nextQuizQuestion as nextQuizQuestionImpl,
  quizScopeOf,
  startQuiz as startQuizSession,
  submitQuizChoice as submitQuizChoiceImpl,
  submitSentenceQuizChoice as submitSentenceQuizChoiceImpl
} from "./quiz.js";

const QUIZ_UNIT_LABELS = { word: "단어", kanji: "한자", "sentence-meaning": "문장", "sentence-listen": "문장" };
const QUIZ_UNIT_SUBJECT = { word: "단어가", kanji: "한자가", "sentence-meaning": "문장이", "sentence-listen": "문장이" };
const QUIZ_AFFECTED_PAGES = ["home", "words", "kanji", "sentences", "quiz", "review"];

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

// Controller for 퀴즈 tab: owns quiz modes, weak-only toggle, active quiz
// sessions (word / kanji / sentence), note-scoped quizzes and keyboard shortcuts.
export function createQuizController(ctx) {
  let quizWeakOnly = false;
  let wordQuizMode = "random";
  let kanjiQuizMode = "random";
  let wordQuiz = emptyQuiz();
  let kanjiQuiz = emptyQuiz();
  let sentenceQuiz = emptySentenceQuiz();

  function currentItemById(id) {
    return ctx.getState().items.find(item => item.id === id) || null;
  }

  function updateQuizSessionView() {
    const grid = ctx.byId("quizSelectGrid");
    const header = ctx.byId("quizSelectHeader");
    if (!grid || !header) {
      return;
    }
    const sessionActive = Boolean(wordQuiz.session || kanjiQuiz.session || sentenceQuiz.session);
    grid.hidden = sessionActive;
    header.hidden = sessionActive;
    const weakOption = ctx.byId("quizWeakOption");
    if (weakOption) {
      weakOption.hidden = sessionActive;
    }
  }

  function renderWordQuiz() {
    ctx.applyPagePatch(renderWordQuizPage({
      quiz: wordQuiz,
      itemById: currentItemById,
      showReviewChanges: ctx.getQuizReflectInReview(),
      reviewOptions,
      helpers: ctx.renderHelpers({ marks: false })
    }));
    updateQuizSessionView();
  }

  function renderKanjiQuiz() {
    const words = core.itemsByKind(ctx.getState().items, "word");
    ctx.applyPagePatch(renderKanjiQuizPage({
      quiz: kanjiQuiz,
      itemById: currentItemById,
      showReviewChanges: ctx.getQuizReflectInReview(),
      reviewOptions,
      wordsFor: item => ctx.wordsUsingKanji(item, words),
      wordLimit: ctx.getKanjiWordLimit(),
      helpers: ctx.renderHelpers({ marks: false })
    }));
    updateQuizSessionView();
  }

  function renderSentenceQuiz() {
    const state = ctx.getState();
    const entries = state.allDailyEntries || state.dailyEntries || [];
    ctx.applyPagePatch(renderSentenceQuizPage({
      quiz: sentenceQuiz,
      itemById: id => entries.find(entry => entry.id === id) || null,
      showReviewChanges: ctx.getQuizReflectInReview(),
      helpers: { ...ctx.renderHelpers({ marks: false }), linkedEntriesForSentence: ctx.linkedEntriesForAnySentence }
    }));
    updateQuizSessionView();
  }

  function renderQuizAvailability() {
    const state = ctx.getState();
    const entries = state.allDailyEntries || state.dailyEntries || [];
    const weak = core.weakQuizCounts({ items: state.items, entries });
    const summaryEl = ctx.byId("quizWeakSummary");
    if (summaryEl) {
      summaryEl.textContent = `단어 ${weak.word} · 한자 ${weak.kanji} · 문장 ${weak.sentence}`;
    }
    const checkbox = ctx.byId("quizWeakOnlyCheckbox");
    if (checkbox) {
      checkbox.checked = quizWeakOnly;
    }
    Object.keys(QUIZ_UNIT_LABELS).forEach(quizKind => {
      const pool = ctx.byId(`quizPool-${quizKind}`);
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

  function renderQuizPage() {
    renderWordQuiz();
    renderKanjiQuiz();
    renderSentenceQuiz();
    renderQuizAvailability();
  }

  function quizCtx() {
    return {
      byId: ctx.byId,
      getState: ctx.getState,
      setState: ctx.setState,
      store: ctx.store,
      selectedDate: ctx.getSelectedDate(),
      wordQuizMode,
      kanjiQuizMode,
      quizReflectInReview: ctx.getQuizReflectInReview(),
      quizSessionSize: ctx.getQuizSessionSize(),
      quizWeakOnly,
      today: todayKey(),
      getWordQuiz: () => wordQuiz,
      setWordQuiz: nextQuiz => { wordQuiz = nextQuiz; },
      getKanjiQuiz: () => kanjiQuiz,
      setKanjiQuiz: nextQuiz => { kanjiQuiz = nextQuiz; },
      getSentenceQuiz: () => sentenceQuiz,
      setSentenceQuiz: nextQuiz => { sentenceQuiz = nextQuiz; },
      speak: ctx.speak,
      renderWordQuiz,
      renderKanjiQuiz,
      renderSentenceQuiz,
      renderAll: () => ctx.invalidatePages(QUIZ_AFFECTED_PAGES)
    };
  }

  function startQuiz(kind) {
    startQuizSession(kind, quizCtx());
  }

  function startNoteQuiz(noteId, kind) {
    const note = ctx.noteById(noteId);
    if (!note || !core.NOTE_QUIZ_KINDS.includes(kind)) {
      return;
    }
    const state = ctx.getState();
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
      ctx.toast.show(noteQuizBlockedMessage(kind, availability), { tone: "info" });
      return;
    }
    if (ctx.getCurrentPage() !== "quiz") {
      ctx.openPage("quiz");
    }
    startQuizSession(kind, quizCtx(), {
      scope: { noteId: note.id, title: core.noteDisplayTitle(note), questionIds }
    });
  }

  function startOrReplayQuiz(kind, { replay = false } = {}) {
    const scope = replay ? quizScopeOf(kind, quizCtx()) : null;
    if (scope) {
      if (scope.noteId && ctx.noteById(scope.noteId)) {
        startNoteQuiz(scope.noteId, kind);
      } else {
        startQuizSession(kind, quizCtx(), { scope });
      }
      return;
    }
    startQuiz(kind);
  }

  function openNoteFromQuiz(noteId) {
    exitQuizSessionImpl(quizCtx());
    ctx.selectNoteForReturn(noteId);
    ctx.markDirty("notes");
    ctx.openPage("notes");
  }

  async function submitChoice(kind, selectedAnswer) {
    const quiz = kind === "kanji" ? kanjiQuiz : wordQuiz;
    if (!quiz.question || quiz.answered) {
      return;
    }
    await submitQuizChoiceImpl(kind, selectedAnswer, quizCtx());
  }

  async function submitSentenceChoice(selectedAnswer) {
    if (!sentenceQuiz.question || sentenceQuiz.answered) {
      return;
    }
    await submitSentenceQuizChoiceImpl(selectedAnswer, quizCtx());
  }

  function nextQuestion(family) {
    nextQuizQuestionImpl(family, quizCtx());
  }

  function exitQuizSession() {
    exitQuizSessionImpl(quizCtx());
  }

  function hasActiveSession() {
    return Boolean(wordQuiz.session || kanjiQuiz.session || sentenceQuiz.session);
  }

  function resetTransientState() {
    wordQuiz = emptyQuiz();
    kanjiQuiz = emptyQuiz();
    sentenceQuiz = emptySentenceQuiz();
  }

  // Quiz shortcuts: 1-4 pick a choice, Enter goes to the next question.
  function handleQuizKeydown(event) {
    if (ctx.getCurrentPage() !== "quiz" || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) {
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
    const panel = ctx.byId(panelId);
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

  function bindEvents() {
    ctx.byId("quizWeakOnlyCheckbox")?.addEventListener("change", event => {
      quizWeakOnly = event.target.checked;
      renderQuizAvailability();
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
    document.addEventListener("keydown", handleQuizKeydown);
  }

  return {
    renderQuizPage,
    renderWordQuiz,
    renderKanjiQuiz,
    renderSentenceQuiz,
    renderQuizAvailability,
    startQuiz,
    startNoteQuiz,
    startOrReplayQuiz,
    openNoteFromQuiz,
    submitChoice,
    submitSentenceChoice,
    nextQuestion,
    exitQuizSession,
    hasActiveSession,
    resetTransientState,
    bindEvents
  };
}
