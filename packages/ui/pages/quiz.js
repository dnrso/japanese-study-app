import { quizPanel, speakerButton, icon, noteCard } from "../components/index.js";
import { kanjiCard } from "./kanji.js";
import { sentenceCard } from "./sentences.js";

const SENTENCE_QUIZ_TITLES = {
  meaning: "문장 뜻 고르기",
  listen: "듣고 문장 고르기"
};

function clozeSentenceMarkup(cloze, answered, helpers) {
  if (Array.isArray(cloze.segments) && cloze.segments.length) {
    const body = cloze.segments.map(segment => {
      const slot = answered
        ? `<mark class="quiz-cloze-filled">${helpers.highlight(segment.match)}</mark>`
        : `<span class="quiz-cloze-blank" aria-label="빈칸">____</span>`;
      return `${helpers.highlight(segment.before)}${slot}`;
    }).join("") + helpers.highlight(cloze.tail || "");
    return body;
  }
  const slot = answered
    ? `<mark class="quiz-cloze-filled">${helpers.highlight(cloze.match)}</mark>`
    : `<span class="quiz-cloze-blank" aria-label="빈칸">____</span>`;
  return `${helpers.highlight(cloze.before || "")}${slot}${helpers.highlight(cloze.after || "")}`;
}

function clozePromptHtml(question, currentQuiz, helpers) {
  const { cloze, item } = question;
  const answered = Boolean(currentQuiz.answered);
  const speaker = answered && cloze.fullSentence ? speakerButton(cloze.fullSentence, helpers) : "";
  const sentenceHtml = `<h3 class="quiz-cloze-sentence">${speaker}<span lang="ja">${clozeSentenceMarkup(cloze, answered, helpers)}</span></h3>`;
  const sentenceHint = cloze.sentenceMeaning ? `<p class="quiz-cloze-hint">${helpers.highlight(cloze.sentenceMeaning)}</p>` : "";
  const explanation = answered && item.meaning ? `<p class="quiz-cloze-meaning">${helpers.highlight(item.meaning)}</p>` : "";
  return `${sentenceHtml}${sentenceHint}${explanation}`;
}

// Missed items are shown with the same cards the tabs use. `itemById(id)`
// returns the CURRENT item from app state (null when it was deleted).
export function renderWordQuizPage({ quiz, itemById = () => null, reviewOptions = [], showReviewChanges = false, hideReading = false, helpers }) {
  const panel = quizPanel({
    quiz,
    showReviewChanges,
    family: "word",
    title: "단어 퀴즈",
    restartKind: "word",
    cumulativeLabel: "단어",
    itemById,
    missedListClass: "cards study-card-grid",
    missedCard: item => noteCard(item, reviewOptions, helpers, { showKind: false }),
    promptText: (question, currentQuiz) => {
      if (question.readingStep) {
        if (currentQuiz.stage === "reading") {
          return "2/2단계 · 읽기 고르기";
        }
        return question.answerType === "title" ? "1/2단계 · 일본어 고르기" : "1/2단계 · 뜻 고르기";
      }
      return question.answerType === "title" ? "뜻" : "일본어";
    },
    promptHtml: (question, currentQuiz) => {
      if (question.readingStep && currentQuiz.stage === "reading") {
        const step1Name = question.answerType === "title" ? "단어" : "뜻";
        const answerLang = question.answerType === "title" ? ' lang="ja"' : "";
        const summary = currentQuiz.stage1Correct
          ? `<p class="quiz-step-summary is-correct">✓ 1단계(${step1Name}) 정답 · <span${answerLang}>${helpers.highlight(question.correctAnswer)}</span></p>`
          : `<p class="quiz-step-summary is-wrong">✕ 1단계(${step1Name}) 오답 · 정답: <span${answerLang}>${helpers.highlight(question.correctAnswer)}</span></p>`;
        const speaker = currentQuiz.answered ? speakerButton(question.item.title, helpers) : "";
        const resolved = currentQuiz.answered
          ? `<p class="quiz-step-resolved"><span lang="ja">${helpers.highlight(question.item.reading)}</span> · ${helpers.highlight(question.item.meaning)}</p>`
          : "";
        return `${summary}<h3>${speaker}<span lang="ja">${helpers.highlight(question.item.title)}</span></h3>${resolved}`;
      }
      if (question.answerType === "title") {
        return `<h3><span>${helpers.highlight(question.item.meaning)}</span></h3>`;
      }
      // When a follow-up reading step is pending, hide both the reading and
      // the speaker button in step 1 so step 2 is never spoiled.
      if (question.readingStep) {
        return `<h3><span lang="ja">${helpers.highlight(question.item.title)}</span></h3>`;
      }
      const showReading = Boolean(question.item.reading) && (!hideReading || currentQuiz.answered);
      return `<h3>${speakerButton(question.item.title, helpers)}<span lang="ja">${helpers.highlight(question.item.title)}</span></h3>${showReading ? `<p lang="ja">${helpers.highlight(question.item.reading)}</p>` : ""}`;
    }
  }, helpers);
  return {
    html: { wordQuizPanel: panel.html },
    hidden: { wordQuizPanel: panel.hidden }
  };
}

export function renderKanjiQuizPage({ quiz, itemById = () => null, reviewOptions = [], wordsFor = () => [], wordLimit = 3, showReviewChanges = false, helpers }) {
  const panel = quizPanel({
    quiz,
    showReviewChanges,
    family: "kanji",
    title: "한자 퀴즈",
    restartKind: "kanji",
    cumulativeLabel: "한자",
    itemById,
    missedListClass: "kanji-grid",
    missedCard: item => kanjiCard(item, { reviewOptions, wordsFor, wordLimit, helpers }),
    promptText: question => question.answerType === "title" ? "뜻" : "한자",
    promptHtml: (question, currentQuiz) => {
      if (question.answerType === "title") {
        return `<h3><span>${helpers.highlight(question.item.meaning)}</span></h3>`;
      }
      const reading = currentQuiz.answered && question.item.reading
        ? `<p lang="ja">${helpers.highlight(question.item.reading)}</p>`
        : "";
      return `<h3><span lang="ja">${helpers.highlight(question.item.title)}</span></h3>${reading}`;
    }
  }, helpers);
  return {
    html: { kanjiQuizPanel: panel.html },
    hidden: { kanjiQuizPanel: panel.hidden }
  };
}

export function renderGrammarQuizPage({ quiz, itemById = () => null, reviewOptions = [], showReviewChanges = false, helpers }) {
  const panel = quizPanel({
    quiz,
    showReviewChanges,
    family: "grammar",
    title: "문법 퀴즈",
    restartKind: "grammar",
    cumulativeLabel: "문법",
    layout: quiz.question?.answerType === "meaning" ? "list" : "grid",
    itemById,
    missedListClass: "cards study-card-grid",
    missedCard: item => noteCard(item, reviewOptions, helpers, { showKind: false }),
    promptText: question => question.mode === "cloze" ? "문장 빈칸 채우기" : question.answerType === "title" ? "문법 설명" : "문법",
    promptHtml: (question, currentQuiz) => {
      if (question.mode === "cloze" && question.cloze) {
        return clozePromptHtml(question, currentQuiz, helpers);
      }
      if (question.answerType === "title") {
        return `<h3 class="quiz-prompt-meaning"><span>${helpers.highlight(question.item.meaning)}</span></h3>`;
      }
      return `<h3><span lang="ja">${helpers.highlight(question.item.title)}</span></h3>`;
    }
  }, helpers);
  return {
    html: { grammarQuizPanel: panel.html },
    hidden: { grammarQuizPanel: panel.hidden }
  };
}

export function renderExpressionQuizPage({ quiz, itemById = () => null, reviewOptions = [], showReviewChanges = false, hideReading = false, helpers }) {
  const panel = quizPanel({
    quiz,
    showReviewChanges,
    family: "expression",
    title: "표현 퀴즈",
    restartKind: "expression",
    cumulativeLabel: "표현",
    layout: quiz.question?.answerType === "meaning" ? "list" : "grid",
    itemById,
    missedListClass: "cards study-card-grid",
    missedCard: item => noteCard(item, reviewOptions, helpers, { showKind: false }),
    promptText: question => question.mode === "cloze" ? "문장 빈칸 채우기" : question.answerType === "title" ? "표현 뜻" : "표현",
    promptHtml: (question, currentQuiz) => {
      if (question.mode === "cloze" && question.cloze) {
        return clozePromptHtml(question, currentQuiz, helpers);
      }
      if (question.answerType === "title") {
        return `<h3 class="quiz-prompt-meaning"><span>${helpers.highlight(question.item.meaning)}</span></h3>`;
      }
      const showReading = Boolean(question.item.reading) && (!hideReading || currentQuiz.answered);
      return `<h3>${speakerButton(question.item.title, helpers)}<span lang="ja">${helpers.highlight(question.item.title)}</span></h3>${showReading ? `<p lang="ja">${helpers.highlight(question.item.reading)}</p>` : ""}`;
    }
  }, helpers);
  return {
    html: { expressionQuizPanel: panel.html },
    hidden: { expressionQuizPanel: panel.hidden }
  };
}

export function renderSentenceQuizPage({ quiz, itemById = () => null, showReviewChanges = false, hideReading = false, helpers }) {
  const mode = quiz.question?.mode;
  const panel = quizPanel({
    quiz,
    showReviewChanges,
    family: "sentence",
    title: SENTENCE_QUIZ_TITLES[mode] || "문장 퀴즈",
    restartKind: mode === "listen" ? "sentence-listen" : "sentence-meaning",
    layout: "list",
    itemById,
    missedListClass: "sentence-list",
    missedCard: item => sentenceCard(item, helpers, { domId: false, open: true }),
    promptText: (question, currentQuiz) => question.mode === "listen" && !currentQuiz.answered ? "" : "일본어 문장",
    promptHtml: (question, currentQuiz) => sentencePromptHtml(question, currentQuiz, helpers, hideReading)
  }, helpers);
  return {
    html: { sentenceQuizPanel: panel.html },
    hidden: { sentenceQuizPanel: panel.hidden }
  };
}

function sentencePromptHtml(question, quiz, helpers, hideReading = false) {
  const { item, mode } = question;
  if (mode === "listen" && !quiz.answered) {
    return `
      <div class="quiz-listen">
        <button class="quiz-listen-btn" type="button" data-speak-text="${helpers.escapeHtml(item.title)}" title="다시 듣기" aria-label="다시 듣기">${icon("volume")}</button>
        <span class="quiz-listen-replay">다시 듣기</span>
        <p class="quiz-listen-caption">문장을 듣고 맞는 문장을 고르세요</p>
      </div>
    `;
  }
  const showReading = Boolean(item.reading) && (mode === "listen" || !hideReading || quiz.answered);
  const revealedMeaning = mode === "listen" ? `<p>${helpers.highlight(item.meaning)}</p>` : "";
  return `
    <h3>${speakerButton(item.title, helpers)}<span lang="ja">${helpers.highlight(item.title)}</span></h3>
    ${showReading ? `<p lang="ja">${helpers.highlight(item.reading)}</p>` : ""}
    ${revealedMeaning}
  `;
}
