import * as core from "@nihongo-study/core";
import {
  renderExpressionQuizPage,
  renderGrammarQuizPage,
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
  retryMissedQuiz as retryMissedQuizImpl,
  startQuiz as startQuizSession,
  submitQuizChoice as submitQuizChoiceImpl,
  submitSentenceQuizChoice as submitSentenceQuizChoiceImpl
} from "./quiz.js";

const QUIZ_UNIT_LABELS = {
  word: "단어",
  kanji: "한자",
  grammar: "문법",
  expression: "표현",
  "sentence-meaning": "문장",
  "sentence-listen": "문장"
};
const QUIZ_UNIT_SUBJECT = {
  word: "단어가",
  kanji: "한자가",
  grammar: "문법이",
  expression: "표현이",
  "sentence-meaning": "문장이",
  "sentence-listen": "문장이"
};
const QUIZ_AFFECTED_PAGES = ["home", "words", "grammar", "expressions", "kanji", "sentences", "quiz", "review"];

function noteQuizBlockedMessage(kind, availability) {
  const unit = QUIZ_UNIT_LABELS[kind];
  const detail = availability.reason === "count"
    ? `등록된 ${QUIZ_UNIT_SUBJECT[kind]} ${availability.required}개 이상 필요합니다 (현재 ${availability.poolSize}개)`
    : availability.reason === "distinct"
      ? `서로 다른 보기가 ${availability.required}개 이상 필요합니다 (현재 ${availability.distinctCount}개)`
      : availability.reason === "cloze"
        ? `연결된 문장이 있는 ${unit} 카드가 없습니다. 다른 출제 유형을 선택해 보세요.`
        : availability.reason === "weak"
          ? `이 노트의 ${unit} 중 약한 항목이 없습니다. '약한 항목만 풀기'를 끄면 풀 수 있습니다.`
          : `이 노트에는 출제할 수 있는 ${unit} 카드가 없습니다. 뜻이 있는 ${unit} 카드를 연결해 보세요.`;
  return `${unit} 퀴즈를 시작할 수 없습니다.\n${detail}`;
}

// Controller for 퀴즈 tab: owns quiz modes, weak-only & hide-reading toggles,
// active quiz sessions (word / kanji / grammar / expression / sentence),
// note-scoped quizzes, missed-only retries and keyboard shortcuts.
export function createQuizController(ctx) {
  let quizWeakOnly = false;
  let wordQuizMode = "random";
  let kanjiQuizMode = "random";
  let grammarQuizMode = "auto";
  let expressionQuizMode = "auto";
  let wordQuiz = emptyQuiz();
  let kanjiQuiz = emptyQuiz();
  let grammarQuiz = emptyQuiz();
  let expressionQuiz = emptyQuiz();
  let sentenceQuiz = emptySentenceQuiz();

  function currentItemById(id) {
    return ctx.getState().items.find(item => item.id === id) || null;
  }

  function modeFor(quizKind) {
    if (quizKind === "kanji") return kanjiQuizMode;
    if (quizKind === "grammar") return grammarQuizMode;
    if (quizKind === "expression") return expressionQuizMode;
    return wordQuizMode;
  }

  function hideReadingEnabled() {
    return Boolean(ctx.getQuizHideReading?.());
  }

  function updateQuizSessionView() {
    const grid = ctx.byId("quizSelectGrid");
    const header = ctx.byId("quizSelectHeader");
    if (!grid || !header) {
      return;
    }
    const sessionActive = Boolean(
      wordQuiz.session || kanjiQuiz.session || grammarQuiz.session || expressionQuiz.session || sentenceQuiz.session
    );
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
      hideReading: hideReadingEnabled(),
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

  function renderGrammarQuiz() {
    ctx.applyPagePatch(renderGrammarQuizPage({
      quiz: grammarQuiz,
      itemById: currentItemById,
      showReviewChanges: ctx.getQuizReflectInReview(),
      reviewOptions,
      helpers: ctx.renderHelpers({ marks: false })
    }));
    updateQuizSessionView();
  }

  function renderExpressionQuiz() {
    ctx.applyPagePatch(renderExpressionQuizPage({
      quiz: expressionQuiz,
      itemById: currentItemById,
      showReviewChanges: ctx.getQuizReflectInReview(),
      hideReading: hideReadingEnabled(),
      reviewOptions,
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
      hideReading: hideReadingEnabled(),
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
      summaryEl.textContent = `단어 ${weak.word} · 한자 ${weak.kanji} · 문법 ${weak.grammar} · 표현 ${weak.expression} · 문장 ${weak.sentence}`;
    }
    const checkbox = ctx.byId("quizWeakOnlyCheckbox");
    if (checkbox) {
      checkbox.checked = quizWeakOnly;
    }
    const hideReadingQuick = ctx.byId("quizHideReadingQuickCheckbox");
    if (hideReadingQuick) {
      hideReadingQuick.checked = hideReadingEnabled();
    }
    Object.keys(QUIZ_UNIT_LABELS).forEach(quizKind => {
      const pool = ctx.byId(`quizPool-${quizKind}`);
      const startBtn = document.querySelector(`.quiz-start-btn[data-quiz-kind="${quizKind}"]`);
      if (!pool || !startBtn) {
        return;
      }
      const mode = modeFor(quizKind);
      const isReading = core.isReadingQuizMode(mode);
      const isClozeOnly = (quizKind === "grammar" || quizKind === "expression") && mode === "cloze";
      const availability = core.quizAvailability({
        items: state.items,
        entries,
        quizKind,
        mode,
        onlyWeak: quizWeakOnly
      });
      const warning = availability.canStart ? "" : availability.reason === "weak"
        ? "약한 항목이 없습니다"
        : availability.reason === "cloze"
          ? "문장과 연결된 항목이 없습니다"
          : availability.reason === "count"
            ? `${isReading ? "읽기가 있는 " : ""}${QUIZ_UNIT_SUBJECT[quizKind]} ${availability.required}개 이상 필요합니다 (현재 ${availability.poolSize}개)`
            : `서로 다른 보기가 ${availability.required}개 이상 필요합니다 (현재 ${availability.distinctCount}개)`;
      const countText = quizWeakOnly
        ? `약한 ${QUIZ_UNIT_LABELS[quizKind]} ${availability.questionCount}개`
        : isClozeOnly
          ? `빈칸 출제 ${availability.questionCount}개 / 전체 ${availability.poolSize}개`
          : `${isReading ? "읽기 가능 " : ""}${QUIZ_UNIT_LABELS[quizKind]} ${availability.poolSize}개`;
      pool.innerHTML = `<span>${countText}</span>${warning ? `<p class="quiz-card-warn">${escapeHtml(warning)}</p>` : ""}`;
      startBtn.disabled = !availability.canStart;
    });
  }

  function renderQuizPage() {
    renderWordQuiz();
    renderKanjiQuiz();
    renderGrammarQuiz();
    renderExpressionQuiz();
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
      grammarQuizMode,
      expressionQuizMode,
      quizReflectInReview: ctx.getQuizReflectInReview(),
      quizSessionSize: ctx.getQuizSessionSize(),
      quizWeakOnly,
      today: todayKey(),
      getWordQuiz: () => wordQuiz,
      setWordQuiz: nextQuiz => { wordQuiz = nextQuiz; },
      getKanjiQuiz: () => kanjiQuiz,
      setKanjiQuiz: nextQuiz => { kanjiQuiz = nextQuiz; },
      getGrammarQuiz: () => grammarQuiz,
      setGrammarQuiz: nextQuiz => { grammarQuiz = nextQuiz; },
      getExpressionQuiz: () => expressionQuiz,
      setExpressionQuiz: nextQuiz => { expressionQuiz = nextQuiz; },
      getSentenceQuiz: () => sentenceQuiz,
      setSentenceQuiz: nextQuiz => { sentenceQuiz = nextQuiz; },
      speak: ctx.speak,
      renderWordQuiz,
      renderKanjiQuiz,
      renderGrammarQuiz,
      renderExpressionQuiz,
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
      mode: modeFor(kind),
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
        return;
      }
      if (scope.kind !== "missed") {
        startQuizSession(kind, quizCtx(), { scope });
        return;
      }
    }
    startQuiz(kind);
  }

  function retryMissedQuiz(kind) {
    const started = retryMissedQuizImpl(kind, quizCtx());
    if (!started) {
      ctx.toast.show("다시 풀 틀린 문제가 없습니다.", { tone: "info" });
    }
  }

  function openNoteFromQuiz(noteId) {
    exitQuizSessionImpl(quizCtx());
    ctx.selectNoteForReturn(noteId);
    ctx.markDirty("notes");
    ctx.openPage("notes");
  }

  async function submitChoice(kind, selectedAnswer) {
    const quiz = kind === "kanji"
      ? kanjiQuiz
      : kind === "grammar"
        ? grammarQuiz
        : kind === "expression"
          ? expressionQuiz
          : wordQuiz;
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
    return Boolean(
      wordQuiz.session || kanjiQuiz.session || grammarQuiz.session || expressionQuiz.session || sentenceQuiz.session
    );
  }

  function resetTransientState() {
    wordQuiz = emptyQuiz();
    kanjiQuiz = emptyQuiz();
    grammarQuiz = emptyQuiz();
    expressionQuiz = emptyQuiz();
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
    const panels = [
      ["word", "wordQuizPanel", wordQuiz],
      ["kanji", "kanjiQuizPanel", kanjiQuiz],
      ["grammar", "grammarQuizPanel", grammarQuiz],
      ["expression", "expressionQuizPanel", expressionQuiz],
      ["sentence", "sentenceQuizPanel", sentenceQuiz]
    ];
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
    ctx.byId("quizHideReadingQuickCheckbox")?.addEventListener("change", event => {
      ctx.setQuizHideReading?.(event.target.checked);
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
    document.querySelectorAll("input[name='grammarQuizMode']").forEach(input => {
      input.addEventListener("change", event => {
        grammarQuizMode = event.target.value;
        grammarQuiz = emptyQuiz();
        renderGrammarQuiz();
        renderQuizAvailability();
      });
    });
    document.querySelectorAll("input[name='expressionQuizMode']").forEach(input => {
      input.addEventListener("change", event => {
        expressionQuizMode = event.target.value;
        expressionQuiz = emptyQuiz();
        renderExpressionQuiz();
        renderQuizAvailability();
      });
    });
    document.addEventListener("keydown", handleQuizKeydown);
  }

  return {
    renderQuizPage,
    renderWordQuiz,
    renderKanjiQuiz,
    renderGrammarQuiz,
    renderExpressionQuiz,
    renderSentenceQuiz,
    renderQuizAvailability,
    startQuiz,
    startNoteQuiz,
    startOrReplayQuiz,
    retryMissedQuiz,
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
