const CHOICE_ATTRIBUTES = {
  word: "data-word-quiz-choice",
  kanji: "data-kanji-quiz-choice",
  grammar: "data-grammar-quiz-choice",
  expression: "data-expression-quiz-choice",
  sentence: "data-sentence-quiz-choice"
};

// Renders one quiz run: the question view while the session is in progress,
// or the result view once it is finished. `family` is word | kanji | grammar |
// expression | sentence; `restartKind` is the data-quiz-kind that starts the
// same quiz again.
export function quizPanel({ quiz, family, title, promptText, promptHtml, cumulativeLabel, layout = "grid", restartKind, itemById, missedCard, missedListClass, showReviewChanges = false }, helpers) {
  if (!quiz.question || !quiz.session) {
    return { hidden: true, html: "" };
  }
  // A run limited to a scope (a note's cards or missed-only retry, see apps/web
  // startQuiz) names it above the header; an unscoped run renders as before.
  const scope = quiz.scope || null;
  const scopeLine = scopeLabel(scope, helpers);
  if (quiz.session.finished) {
    return { hidden: false, html: scopeLine + quizResult({ session: quiz.session, title, restartKind, itemById, missedCard, missedListClass, showReviewChanges, scope }, helpers) };
  }

  const { item } = quiz.question;
  const isReadingStage = Boolean(quiz.question.readingStep && quiz.stage === "reading");
  const choices = isReadingStage ? quiz.question.readingStep.choices : quiz.question.choices;
  const { session } = quiz;
  const label = promptText(quiz.question, quiz);
  const answeredCount = session.index + (quiz.answered ? 1 : 0);
  const percent = session.total ? Math.round((answeredCount / session.total) * 100) : 0;
  return {
    hidden: false,
    html: `${scopeLine}
      <div class="quiz-session-header">
        <strong class="quiz-session-title">${title}</strong>
        <span class="quiz-session-progress">${session.index + 1} / ${session.total}</span>
        <button class="ghost-btn compact-action-btn" type="button" data-quiz-exit>그만하기</button>
      </div>
      <div class="quiz-progress" role="progressbar" aria-valuemin="0" aria-valuemax="${session.total}" aria-valuenow="${answeredCount}"><span style="width: ${percent}%"></span></div>
      <div class="word-quiz-question">
        ${label ? `<p class="word-quiz-prompt-label">${label}</p>` : ""}
        ${promptHtml(quiz.question, quiz)}
        ${cumulativeLabel ? `<p class="quiz-item-record">이 ${cumulativeLabel} 누적: 정답 ${Number(item.quizCorrectCount || 0)} · 오답 ${Number(item.quizWrongCount || 0)}</p>` : ""}
      </div>
      <div class="word-quiz-choices ${layout === "list" ? "list" : ""}">
        ${choices.map((choice, index) => quizChoice(choice, index, quiz, CHOICE_ATTRIBUTES[family], helpers)).join("")}
      </div>
      ${quizFeedback(quiz, family)}
    `
  };
}

// "노트 · 청소 정리" or "오답 복습 · 3문제" over a scoped run; "" for unscoped.
function scopeLabel(scope, { escapeHtml }) {
  if (!scope) {
    return "";
  }
  const kindText = scope.kind === "missed" ? "오답 복습" : "노트";
  return `<p class="quiz-session-scope"><span class="quiz-session-scope-kind">${kindText}</span> · <span class="quiz-session-scope-title">${escapeHtml(scope.title || "")}</span></p>`;
}

function quizChoice(choice, index, quiz, choiceAttribute, { escapeHtml, highlight }) {
  const isReadingStage = Boolean(quiz.question.readingStep && quiz.stage === "reading");
  const selected = isReadingStage ? quiz.readingSelectedAnswer : quiz.selectedAnswer;
  const correctAnswer = isReadingStage ? quiz.question.readingStep.correctAnswer : quiz.question.correctAnswer;
  const isSelected = selected === choice;
  const isCorrect = quiz.answered && choice === correctAnswer;
  const isWrong = quiz.answered && isSelected && !isCorrect;
  const choiceLang = isReadingStage || quiz.question.answerType === "title" || quiz.question.answerType === "reading"
    ? ' lang="ja"'
    : "";
  return `
    <button class="word-quiz-choice ${isCorrect ? "correct" : ""} ${isWrong ? "wrong" : ""}" type="button" ${choiceAttribute}="${escapeHtml(choice)}" ${quiz.answered ? "disabled" : ""}>
      <span class="word-quiz-choice-index" aria-hidden="true">${index + 1}</span>
      <span class="word-quiz-choice-text"${choiceLang}>${highlight(choice || "-")}</span>
    </button>
  `;
}

function quizFeedback(quiz, family) {
  if (!quiz.answered) {
    return "";
  }
  const correct = Boolean(quiz.result?.correct);
  const last = quiz.session.index + 1 >= quiz.session.total;
  let heading = quiz.result?.missing
    ? "✕ 삭제된 항목입니다"
    : correct
      ? "✓ 정답입니다"
      : "✕ 오답입니다";
  if (!quiz.result?.missing && quiz.question?.readingStep && typeof quiz.result?.stage1Correct === "boolean") {
    const step1Name = quiz.question.answerType === "title" ? "단어" : "뜻";
    if (quiz.result.stage1Correct && quiz.result.readingCorrect) {
      heading = `✓ 정답입니다 (${step1Name}·읽기 모두 정답)`;
    } else if (quiz.result.stage1Correct) {
      heading = `✕ 오답입니다 (${step1Name} 정답 · 읽기 오답)`;
    } else if (quiz.result.readingCorrect) {
      heading = `✕ 오답입니다 (${step1Name} 오답 · 읽기 정답)`;
    } else {
      heading = `✕ 오답입니다 (${step1Name}·읽기 모두 오답)`;
    }
  }
  return `
    <div class="word-quiz-feedback ${correct ? "correct" : "wrong"}" role="status">
      <strong>${heading}</strong>
      <button class="primary-btn" type="button" data-quiz-next="${family}">${last ? "결과 보기" : "다음 문제"}</button>
    </div>
  `;
}

// Missed entries are rendered with the tab's own card, from the CURRENT item in
// app state (so edits/review changes show up); deleted items are skipped.
// "복습 일정 반영 · 오늘로 3개 · 다음 간격으로 2개"; "" when nothing changed.
function reviewChangesText(changes = {}) {
  const parts = [];
  if (changes.reset > 0) {
    parts.push(`오늘로 ${changes.reset}개`);
  }
  if (changes.advanced > 0) {
    parts.push(`다음 간격으로 ${changes.advanced}개`);
  }
  return parts.length ? ["복습 일정 반영", ...parts].join(" · ") : "";
}

function quizResult({ session, title, restartKind, itemById, missedCard, missedListClass, showReviewChanges, scope = null }, helpers) {
  const { escapeHtml } = helpers;
  const seen = new Set();
  const cards = [];
  const retryableMissedIds = [];
  session.missed.forEach(entry => {
    const key = entry.id ?? `${entry.prompt}\u0000${entry.answer}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    const item = typeof itemById === "function" ? itemById(entry.id) : null;
    if (item) {
      if (entry.id) {
        retryableMissedIds.push(entry.id);
      }
      if (typeof missedCard === "function") {
        cards.push(missedCard(item));
      }
    }
  });
  const reviewLine = showReviewChanges ? reviewChangesText(session.reviewChanges) : "";
  const retryMissedBtn = retryableMissedIds.length
    ? `<button class="primary-btn" type="button" data-quiz-retry-missed="${escapeHtml(restartKind)}">틀린 ${retryableMissedIds.length}문제만 다시 풀기</button>`
    : "";
  const restartBtnClass = retryableMissedIds.length ? "ghost-btn" : "primary-btn";
  return `
    <div class="quiz-session-header">
      <strong class="quiz-session-title">${title} 결과</strong>
    </div>
    <div class="quiz-result">
      <p class="quiz-result-score">${session.total}문제 중 <strong>${session.correct}문제</strong> 정답</p>
      ${reviewLine ? `<p class="muted quiz-result-review">${escapeHtml(reviewLine)}</p>` : ""}
      <div class="quiz-result-actions">
        ${retryMissedBtn}
        <button class="${restartBtnClass}" type="button" data-quiz-kind="${escapeHtml(restartKind)}">다시 풀기</button>
        <button class="ghost-btn" type="button" data-quiz-exit>목록으로</button>
        ${scope?.noteId ? `<button class="ghost-btn" type="button" data-quiz-open-note="${escapeHtml(scope.noteId)}">노트로 돌아가기</button>` : ""}
      </div>
      ${cards.length
        ? `<h3 class="quiz-missed-title">틀린 문제 ${cards.length}개</h3>
           <div class="quiz-missed-list ${escapeHtml(missedListClass || "")}">${cards.join("")}</div>`
        : `<p class="quiz-missed-empty">모두 맞혔습니다!</p>`}
    </div>
  `;
}
