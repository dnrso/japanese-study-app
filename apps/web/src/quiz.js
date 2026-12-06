import * as core from "@nihongo-study/core";

// Quiz session logic. These functions close over mutable quiz state that
// lives in quizController (wordQuiz/kanjiQuiz/grammarQuiz/expressionQuiz/
// sentenceQuiz), so callers pass a small `ctx` object exposing getters/setters.
//
// A quiz run is a session (see core's createQuizSession): each quiz state
// object carries `session` ({index,total,correct,missed,seenIds,finished}),
// null when no run is active. When session.finished the result view shows.

export function emptyQuiz() {
  return {
    question: null,
    stage: "main",
    answered: false,
    selectedAnswer: "",
    stage1Correct: null,
    readingSelectedAnswer: "",
    readingCorrect: null,
    result: null,
    session: null
  };
}

export function emptySentenceQuiz() {
  return { question: null, answered: false, selectedAnswer: "", result: null, session: null };
}

function allEntries(ctx) {
  const state = ctx.getState();
  return state.allDailyEntries || state.dailyEntries || [];
}

function sentenceModeOf(kind) {
  return kind === "sentence-listen" ? "listen" : "meaning";
}

function modeFor(kind, ctx) {
  if (kind === "kanji") {
    return ctx.kanjiQuizMode || "random";
  }
  if (kind === "grammar") {
    return ctx.grammarQuizMode || "auto";
  }
  if (kind === "expression") {
    return ctx.expressionQuizMode || "auto";
  }
  return ctx.wordQuizMode || "random";
}

// Builds one question for `kind` (word | kanji | grammar | expression |
// sentence-meaning | sentence-listen), skipping items already asked in the
// session. `itemId` is the item the session plan wants asked next.
// `questionIds` (null = whole pool) limits what may be asked; choices always
// come from the full pool.
function buildQuestion(kind, ctx, excludeIds, questionIds = null, itemId = "") {
  const entries = allEntries(ctx);
  if (kind === "sentence-meaning" || kind === "sentence-listen") {
    return core.buildSentenceQuizQuestion({ entries, mode: sentenceModeOf(kind), excludeIds, questionIds, itemId });
  }
  const isKanji = kind === "kanji";
  return core.buildQuizQuestion({
    items: ctx.getState().items,
    entries,
    kind,
    mode: modeFor(kind, ctx),
    forwardMode: isKanji ? "kanjiToMeaning" : "jpToMeaning",
    reverseMode: isKanji ? "meaningToKanji" : "meaningToJp",
    excludeIds,
    questionIds,
    itemId
  });
}

// The session's question ids, planned once at session start (weak / new /
// stale buckets, see core.planQuizQuestionIds) from the current item stats.
// Sentence entries use the stats of their registered sentence item.
// `size` defaults to the 퀴즈 문제 수 setting; a scoped run passes its own.
function planFor(kind, ctx, questionIds, size = ctx.quizSessionSize) {
  const { items } = ctx.getState();
  const entries = allEntries(ctx);
  const isSentence = kind === "sentence-meaning" || kind === "sentence-listen";
  return core.planQuizQuestionIds({
    candidates: isSentence
      ? core.sentenceQuizPlanCandidates({ items, entries })
      : core.quizCandidates(items, kind, { mode: modeFor(kind, ctx), entries }),
    size,
    questionIds
  });
}

// Weak-only: the ids askable in this run, computed once at session start from
// the CURRENT items (so a replay recomputes the pool) and kept on the quiz
// state; null when the run draws from the whole pool.
function questionIdsFor(kind, ctx) {
  if (!ctx.quizWeakOnly) {
    return null;
  }
  return core.weakQuizQuestionIds({
    items: ctx.getState().items,
    entries: allEntries(ctx),
    quizKind: kind
  });
}

function panelIdFor(kind) {
  if (kind === "kanji") return "kanjiQuizPanel";
  if (kind === "word") return "wordQuizPanel";
  if (kind === "grammar") return "grammarQuizPanel";
  if (kind === "expression") return "expressionQuizPanel";
  return "sentenceQuizPanel";
}

// Slot for the quiz state of a given panel family (word | kanji | grammar |
// expression | sentence). Grammar/expression default safely so legacy unit-test
// contexts without those setters keep working.
function slot(family, ctx) {
  if (family === "kanji") {
    return { get: ctx.getKanjiQuiz, set: ctx.setKanjiQuiz };
  }
  if (family === "word") {
    return { get: ctx.getWordQuiz, set: ctx.setWordQuiz };
  }
  if (family === "grammar") {
    return {
      get: ctx.getGrammarQuiz || (() => emptyQuiz()),
      set: ctx.setGrammarQuiz || (() => {})
    };
  }
  if (family === "expression") {
    return {
      get: ctx.getExpressionQuiz || (() => emptyQuiz()),
      set: ctx.setExpressionQuiz || (() => {})
    };
  }
  return { get: ctx.getSentenceQuiz, set: ctx.setSentenceQuiz };
}

function familyOf(kind) {
  if (kind === "word" || kind === "kanji" || kind === "grammar" || kind === "expression") {
    return kind;
  }
  return "sentence";
}

function clearAllQuizzes(ctx) {
  ctx.setWordQuiz?.(emptyQuiz());
  ctx.setKanjiQuiz?.(emptyQuiz());
  ctx.setGrammarQuiz?.(emptyQuiz());
  ctx.setExpressionQuiz?.(emptyQuiz());
  ctx.setSentenceQuiz?.(emptySentenceQuiz());
}

function renderAllQuizzes(ctx) {
  ctx.renderWordQuiz?.();
  ctx.renderKanjiQuiz?.();
  ctx.renderGrammarQuiz?.();
  ctx.renderExpressionQuiz?.();
  ctx.renderSentenceQuiz?.();
}

function preferredScrollBehavior() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
    ? "auto"
    : "smooth";
}

// Starts a new session of up to ctx.quizSessionSize questions (the 퀴즈 문제 수
// setting), planned up front; "다시 풀기" calls this again and re-plans.
//
// `scope` ({ noteId, title, questionIds, kind }, e.g. a note's cards or a
// missed-only retry) narrows what may be asked, and a scoped run asks every
// askable card in it once, ignoring the 퀴즈 문제 수 setting. A missed-only
// retry (`scope.kind === "missed"`) bypasses quizWeakOnly so every missed
// question from the finished session is always asked.
export function startQuiz(kind, ctx, { scope = null } = {}) {
  const { byId } = ctx;
  const family = familyOf(kind);
  const questionIds = scope?.kind === "missed"
    ? [...(scope.questionIds || [])]
    : core.intersectQuestionIds(questionIdsFor(kind, ctx), scope?.questionIds ?? null);
  const plan = planFor(kind, ctx, questionIds, scope ? (questionIds || []).length : ctx.quizSessionSize);
  const question = plan.length ? buildQuestion(kind, ctx, [], questionIds, plan[0]) : null;
  clearAllQuizzes(ctx);
  if (!question) {
    renderAllQuizzes(ctx);
    return;
  }
  const session = core.createQuizSession(plan.length, plan.length);
  slot(family, ctx).set({
    ...(family === "sentence" ? emptySentenceQuiz() : emptyQuiz()),
    question,
    session,
    questionIds,
    plan,
    ...(scope ? { scope } : {})
  });
  renderAllQuizzes(ctx);
  window.setTimeout(() => {
    byId(panelIdFor(kind))?.scrollIntoView({ behavior: preferredScrollBehavior(), block: "start" });
  }, 0);
  if (question.mode === "listen") {
    ctx.speak(question.item.title);
  }
}

// Re-runs only the unique missed items from the finished quiz of `kind`.
export function retryMissedQuiz(kind, ctx) {
  const family = familyOf(kind);
  const finishedQuiz = slot(family, ctx).get();
  if (!finishedQuiz?.session?.missed?.length) {
    return false;
  }
  const isSentence = family === "sentence";
  const liveIds = new Set(
    isSentence
      ? allEntries(ctx).map(entry => entry.id)
      : ctx.getState().items.map(item => item.id)
  );
  const seen = new Set();
  const missedIds = [];
  finishedQuiz.session.missed.forEach(entry => {
    if (entry?.id && !seen.has(entry.id) && liveIds.has(entry.id)) {
      seen.add(entry.id);
      missedIds.push(entry.id);
    }
  });
  if (!missedIds.length) {
    return false;
  }
  const originScope = finishedQuiz.scope;
  const scope = {
    kind: "missed",
    title: `${missedIds.length}문제`,
    questionIds: missedIds,
    ...(originScope?.noteId ? { noteId: originScope.noteId } : {})
  };
  startQuiz(kind, ctx, { scope });
  return Boolean(slot(family, ctx).get()?.session);
}

// The scope of the run held in `kind`'s panel (see startQuiz), or null.
export function quizScopeOf(kind, ctx) {
  return slot(familyOf(kind), ctx).get()?.scope || null;
}

export function exitQuizSession(ctx) {
  clearAllQuizzes(ctx);
  renderAllQuizzes(ctx);
  ctx.byId("quiz-select")?.scrollIntoView({ behavior: preferredScrollBehavior(), block: "start" });
}

// "다음 문제" / "결과 보기": advance the session of `family` after an answer.
export function nextQuizQuestion(family, ctx) {
  const { get, set } = slot(family, ctx);
  const quiz = get();
  if (!quiz.session || !quiz.answered || quiz.session.finished) {
    return;
  }
  const session = core.advanceQuizSession(quiz.session);
  if (session.finished) {
    set({ ...quiz, session });
  } else {
    const mode = quiz.question.mode;
    const kind = family === "sentence" ? (mode === "listen" ? "sentence-listen" : "sentence-meaning") : family;
    const question = buildQuestion(kind, ctx, session.seenIds, quiz.questionIds || null, quiz.plan?.[session.index] || "");
    if (!question) {
      set({ ...quiz, session: { ...session, finished: true } });
    } else {
      set({
        ...quiz,
        question,
        stage: "main",
        answered: false,
        selectedAnswer: "",
        stage1Correct: null,
        readingSelectedAnswer: "",
        readingCorrect: null,
        result: null,
        session
      });
      if (question.mode === "listen") {
        ctx.speak(question.item.title);
      }
    }
  }
  renderAllQuizzes(ctx);
}

// Applies one answer to the item's review schedule (core.quizReviewOutcome)
// through the same store calls the review queue uses: "advance" is the interval
// button's completeReview, "reset" is updateItemReview("오늘"), which leaves
// lastReviewedAt alone so a miss never counts as 오늘 복습 완료. Returns the
// action taken ("none" when disabled, unregistered or unchanged) and refreshes
// ctx state; the caller re-renders.
async function applyQuizReview(item, correct, ctx) {
  if (!ctx.quizReflectInReview || !item) {
    return "none";
  }
  const { action, review } = core.quizReviewOutcome(item, correct, { today: ctx.today });
  if (action === "advance") {
    ctx.setState(await ctx.store.completeReview([{ id: item.id, review }], ctx.selectedDate));
  } else if (action === "reset") {
    ctx.setState(await ctx.store.updateItemReview(item.id, review, ctx.selectedDate));
  }
  return action;
}

// A sentence quiz question is a daily entry; its review item is the registered
// sentence item with the same title (registration keys items by kind + title).
// Unregistered sentences have no item, so nothing is applied.
function sentenceReviewItem(entry, ctx) {
  return ctx.getState().items.find(item => item.kind === "sentence" && item.title === entry.title) || null;
}

// One answer at a time: the review write is awaited, so a second click on a
// choice must not run the same answer twice.
let answerInFlight = false;

// A sentence answer is recorded on the registered sentence item (when there is
// one) via store.recordQuizItemStat, then feeds its review schedule. The two
// writes are awaited one after the other, never concurrently.
export async function submitSentenceQuizChoice(selectedAnswer, ctx) {
  const quiz = ctx.getSentenceQuiz();
  if (!quiz.question || quiz.answered || answerInFlight) {
    return;
  }
  answerInFlight = true;
  try {
    const normalizedSelected = core.normalizeQuizAnswer(selectedAnswer);
    const correct = normalizedSelected === core.normalizeQuizAnswer(quiz.question.correctAnswer);
    const reviewItem = sentenceReviewItem(quiz.question.item, ctx);
    if (reviewItem) {
      ctx.setState(await ctx.store.recordQuizItemStat({ itemId: reviewItem.id, correct, studyDate: ctx.selectedDate }));
    }
    const action = await applyQuizReview(reviewItem, correct, ctx);
    if (ctx.getSentenceQuiz().question !== quiz.question) {
      return;
    }
    ctx.setSentenceQuiz({
      ...quiz,
      answered: true,
      selectedAnswer: normalizedSelected,
      result: { correct, correctAnswer: quiz.question.correctAnswer },
      session: core.recordQuizReviewChange(core.recordQuizAnswer(quiz.session, quiz.question, correct, normalizedSelected), action)
    });
    ctx.renderAll();
  } finally {
    answerInFlight = false;
  }
}

export async function submitQuizChoice(kind, selectedAnswer, ctx) {
  const targetSlot = slot(kind, ctx);
  const quiz = targetSlot.get();
  if (!quiz?.question || quiz.answered || answerInFlight) {
    return;
  }

  const hasReadingStep = kind === "word" && Boolean(quiz.question.readingStep);
  const currentStage = quiz.stage || "main";
  const normalizedSelected = core.normalizeQuizAnswer(selectedAnswer);

  // Step 1 of a 2-step kanji word: record step 1 locally and immediately show
  // step 2 (reading) before submitting the combined outcome once.
  if (hasReadingStep && currentStage === "main") {
    const stage1Correct = normalizedSelected === core.normalizeQuizAnswer(quiz.question.correctAnswer);
    targetSlot.set({
      ...quiz,
      stage: "reading",
      selectedAnswer: normalizedSelected,
      stage1Correct,
      readingSelectedAnswer: "",
      readingCorrect: null
    });
    renderAllQuizzes(ctx);
    return;
  }

  answerInFlight = true;
  try {
    const isReadingFinish = hasReadingStep && currentStage === "reading";
    const readingCorrect = isReadingFinish
      ? normalizedSelected === core.normalizeQuizAnswer(quiz.question.readingStep.correctAnswer)
      : null;
    // For 2-step kanji words, both steps must be correct. When step 1 was right
    // and step 2 was wrong, submit the reading answer so storage evaluates false;
    // when step 1 was wrong, submit step 1's wrong answer so storage evaluates false.
    const submitAnswerType = isReadingFinish && quiz.stage1Correct
      ? "reading"
      : quiz.question.answerType;
    const submitSelectedAnswer = isReadingFinish && !quiz.stage1Correct
      ? quiz.selectedAnswer
      : normalizedSelected;

    const response = await ctx.store.submitWordQuizAnswer({
      quizKind: kind,
      itemId: quiz.question.item.id,
      selectedAnswer: submitSelectedAnswer,
      answerType: submitAnswerType,
      studyDate: ctx.selectedDate
    });
    ctx.setState(response.state);
    const missing = Boolean(response.result?.missing);
    const correct = missing
      ? false
      : isReadingFinish
        ? Boolean(quiz.stage1Correct) && Boolean(readingCorrect) && Boolean(response.result?.correct)
        : Boolean(response.result?.correct);
    const savedItem = response.state.items.find(candidate => candidate.id === quiz.question.item.id);
    const action = await applyQuizReview(missing ? null : savedItem, correct, ctx);
    const current = targetSlot.get();
    if (current.question !== quiz.question) {
      // The run was exited/restarted while the answer was being saved.
      ctx.renderAll();
      return;
    }
    const item = ctx.getState().items.find(candidate => candidate.id === quiz.question.item.id);
    const question = { ...quiz.question, item: item || quiz.question.item };
    const result = isReadingFinish
      ? {
          ...response.result,
          correct,
          stage1Correct: Boolean(quiz.stage1Correct),
          readingCorrect: Boolean(readingCorrect)
        }
      : response.result;
    const mainSelectedAnswer = isReadingFinish ? quiz.selectedAnswer : normalizedSelected;
    const missedDetails = isReadingFinish
      ? {
          stage1Correct: Boolean(quiz.stage1Correct),
          readingCorrect: Boolean(readingCorrect),
          readingSelectedAnswer: normalizedSelected
        }
      : null;
    const nextQuiz = {
      ...quiz,
      question,
      answered: true,
      selectedAnswer: mainSelectedAnswer,
      readingSelectedAnswer: isReadingFinish ? normalizedSelected : "",
      readingCorrect,
      result,
      session: core.recordQuizReviewChange(
        core.recordQuizAnswer(quiz.session, question, correct, mainSelectedAnswer, missedDetails),
        action
      )
    };
    targetSlot.set(nextQuiz);
    // Full refresh: the review queue, home counts and result cards show the new
    // review values. The quiz panels render from the quiz state set above, so
    // the answer feedback and 다음 문제 button survive it.
    ctx.renderAll();
  } finally {
    answerInFlight = false;
  }
}
