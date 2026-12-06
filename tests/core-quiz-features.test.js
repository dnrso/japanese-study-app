// Tests for grammar/expression Cloze quizzes, reading quiz modes,
// hide-reading toggle rendering, and missed-only retry flow.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as core from "@nihongo-study/core";
import {
  badgeClassByKind,
  kindLabels,
  renderExpressionQuizPage,
  renderGrammarQuizPage,
  renderKanjiQuizPage,
  renderSentenceQuizPage,
  renderWordQuizPage
} from "@nihongo-study/ui";
import {
  emptyQuiz,
  emptySentenceQuiz,
  retryMissedQuiz,
  startQuiz
} from "../apps/web/src/quiz.js";

const escapeHtml = value => String(value ?? "")
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#039;");
const helpers = { badgeClassByKind, core, escapeHtml, highlight: escapeHtml, kindLabels };

const grammarItems = [
  {
    id: "g1",
    kind: "grammar",
    title: "〜てしまう",
    meaning: "동작의 완료나 후회",
    sourceSentences: [{ id: "s1", title: "ケーキを食べてしまう", studyDate: "2026-12-05" }]
  },
  {
    id: "g2",
    kind: "grammar",
    title: "〜から〜まで",
    meaning: "시작점부터 끝점까지",
    sourceSentences: [{ id: "s2", title: "東京から大阪まで新幹線で行く", studyDate: "2026-12-05" }]
  },
  { id: "g3", kind: "grammar", title: "〜てもいい", meaning: "~해도 괜찮다" },
  { id: "g4", kind: "grammar", title: "〜なければならない", meaning: "~해야 한다" }
];

const expressionItems = [
  {
    id: "e1",
    kind: "expression",
    title: "気に障る",
    reading: "きにさわる",
    meaning: "비위에 거슬리다",
    sourceSentences: [{ id: "s3", title: "私なんか気に障ることしたかな", studyDate: "2026-12-05" }]
  },
  { id: "e2", kind: "expression", title: "お疲れ様です", reading: "おつかれさまです", meaning: "수고하셨습니다" },
  { id: "e3", kind: "expression", title: "よろしくお願いします", reading: "よろしくおねがいします", meaning: "잘 부탁드립니다" },
  { id: "e4", kind: "expression", title: "しょうがない", reading: "しょうがない", meaning: "어쩔 수 없다" }
];

const sentenceEntries = [
  { id: "s1", kind: "sentence", title: "ケーキを食べてしまう", reading: "けーきをたべてしまう", meaning: "케이크를 다 먹어 버리다" },
  { id: "s2", kind: "sentence", title: "東京から大阪まで新幹線で行く", reading: "とうきょうからおおさかまでしんかんせんでいく", meaning: "도쿄에서 오사카까지 신칸센으로 가다" },
  { id: "s3", kind: "sentence", title: "私なんか気に障ることしたかな", reading: "わたしなんかきにさわることしたかな", meaning: "나 같은 게 기분 상할 일을 했나" },
  { id: "s4", kind: "sentence", title: "今日は天気がいいです", reading: "きょうはてんきがいいです", meaning: "오늘은 날씨가 좋습니다" }
];

const wordItems = [
  { id: "w1", kind: "word", title: "天気", reading: "てんき", meaning: "날씨" },
  { id: "w2", kind: "word", title: "学校", reading: "がっこう", meaning: "학교" },
  { id: "w3", kind: "word", title: "先生", reading: "せんせい", meaning: "선생님" },
  { id: "w4", kind: "word", title: "電車", reading: "でんしゃ", meaning: "전철" },
  // Kana-only word: reading === title, excluded from reading quiz mode.
  { id: "w5", kind: "word", title: "ありがとう", reading: "ありがとう", meaning: "고맙다" }
];

const kanjiItems = [
  { id: "k1", kind: "kanji", title: "天", reading: "テン / あめ", meaning: "하늘 천" },
  { id: "k2", kind: "kanji", title: "気", reading: "キ / いき", meaning: "기운 기" },
  { id: "k3", kind: "kanji", title: "雨", reading: "ウ / あめ", meaning: "비 우" },
  { id: "k4", kind: "kanji", title: "山", reading: "サン / やま", meaning: "메 산" }
];

describe("buildClozeForItem & grammar/expression quizzes", () => {
  it("builds single-blank and split-pattern Cloze prompts from linked source sentences", () => {
    const single = core.buildClozeForItem(grammarItems[0], sentenceEntries);
    expect(single).toMatchObject({
      blanked: "ケーキを食べ____",
      match: "てしまう",
      sentenceMeaning: "케이크를 다 먹어 버리다"
    });

    const split = core.buildClozeForItem(grammarItems[1], sentenceEntries);
    expect(split.blanked).toBe("東京____大阪____新幹線で行く");
    expect(split.segments).toHaveLength(2);

    expect(core.buildClozeForItem(grammarItems[2], sentenceEntries)).toBeNull();
  });

  it("supports cloze-only and auto modes in quizAvailability and buildQuizQuestion", () => {
    const clozeAvail = core.quizAvailability({
      items: grammarItems,
      entries: sentenceEntries,
      quizKind: "grammar",
      mode: "cloze"
    });
    expect(clozeAvail).toMatchObject({ canStart: true, poolSize: 4, questionCount: 2 });

    const clozeNoSentence = core.quizAvailability({
      items: grammarItems.map(item => ({ ...item, sourceSentences: [] })),
      entries: sentenceEntries,
      quizKind: "grammar",
      mode: "cloze"
    });
    expect(clozeNoSentence).toMatchObject({ canStart: false, reason: "cloze" });

    const clozeQ = core.buildQuizQuestion({
      items: grammarItems,
      entries: sentenceEntries,
      kind: "grammar",
      mode: "cloze",
      itemId: "g1"
    });
    expect(clozeQ.mode).toBe("cloze");
    expect(clozeQ.answerType).toBe("title");
    expect(clozeQ.correctAnswer).toBe("〜てしまう");
    expect(clozeQ.cloze.blanked).toBe("ケーキを食べ____");
    expect(clozeQ.choices).toHaveLength(4);

    // Auto mode falls back cleanly to jpToMeaning for items without linked sentences.
    const fallbackQ = core.buildQuizQuestion({
      items: grammarItems,
      entries: sentenceEntries,
      kind: "grammar",
      mode: "auto",
      forwardMode: "jpToMeaning",
      reverseMode: "meaningToJp",
      itemId: "g3"
    });
    expect(fallbackQ.mode).toBe("jpToMeaning");
    expect(fallbackQ.answerType).toBe("meaning");
    expect(fallbackQ.correctAnswer).toBe("~해도 괜찮다");
  });

  it("renders Cloze blanks before answering and fills + reveals explanation after answering", () => {
    const question = core.buildQuizQuestion({
      items: grammarItems,
      entries: sentenceEntries,
      kind: "grammar",
      mode: "cloze",
      itemId: "g1"
    });
    const session = core.createQuizSession(1, 1);
    const beforeHtml = renderGrammarQuizPage({
      quiz: { ...emptyQuiz(), question, session },
      helpers
    }).html.grammarQuizPanel;
    expect(beforeHtml).toContain("quiz-cloze-blank");
    expect(beforeHtml).toContain("케이크를 다 먹어 버리다");
    expect(beforeHtml).not.toContain("quiz-cloze-filled");
    expect(beforeHtml).toContain('data-grammar-quiz-choice=');

    const afterHtml = renderGrammarQuizPage({
      quiz: { ...emptyQuiz(), question, session, answered: true, selectedAnswer: question.correctAnswer, result: { correct: true } },
      helpers
    }).html.grammarQuizPanel;
    expect(afterHtml).toContain("quiz-cloze-filled");
    expect(afterHtml).toContain("동작의 완료나 후회");
  });
});

describe("reading quiz modes and hideReading option", () => {
  it("excludes kana-only words from jpToReading and generates reading choices", () => {
    const candidates = core.readingQuizCandidates(wordItems, "word");
    expect(candidates.map(item => item.id)).toEqual(["w1", "w2", "w3", "w4"]);

    const avail = core.quizAvailability({ items: wordItems, quizKind: "word", mode: "jpToReading" });
    expect(avail).toMatchObject({ canStart: true, poolSize: 4, distinctCount: 4 });

    const q = core.buildQuizQuestion({
      items: wordItems,
      kind: "word",
      mode: "jpToReading",
      forwardMode: "jpToMeaning",
      reverseMode: "meaningToJp",
      itemId: "w1"
    });
    expect(q.answerType).toBe("reading");
    expect(q.correctAnswer).toBe("てんき");
    expect(q.choices).toHaveLength(4);
    expect(q.choices).toContain("てんき");

    const kanjiQ = core.buildQuizQuestion({
      items: kanjiItems,
      kind: "kanji",
      mode: "kanjiToReading",
      forwardMode: "kanjiToMeaning",
      reverseMode: "meaningToKanji",
      itemId: "k1"
    });
    expect(kanjiQ.answerType).toBe("reading");
    expect(kanjiQ.correctAnswer).toBe("テン / あめ");
  });

  it("hides readings before answering when hideReading is enabled, and hides speaker in reading mode until answered", () => {
    const session = core.createQuizSession(1, 1);
    const wordMeaningQ = {
      item: wordItems[0],
      kind: "word",
      mode: "jpToMeaning",
      answerType: "meaning",
      correctAnswer: "날씨",
      choices: ["날씨", "학교", "선생님", "전철"]
    };
    const hiddenWordHtml = renderWordQuizPage({
      quiz: { ...emptyQuiz(), question: wordMeaningQ, session },
      hideReading: true,
      helpers
    }).html.wordQuizPanel;
    expect(hiddenWordHtml).not.toContain("てんき");

    const revealedWordHtml = renderWordQuizPage({
      quiz: { ...emptyQuiz(), question: wordMeaningQ, session, answered: true, selectedAnswer: "날씨", result: { correct: true } },
      hideReading: true,
      helpers
    }).html.wordQuizPanel;
    expect(revealedWordHtml).toContain("てんき");

    const readingQ = {
      item: wordItems[0],
      kind: "word",
      mode: "jpToReading",
      answerType: "reading",
      correctAnswer: "てんき",
      choices: ["てんき", "がっこう", "せんせい", "でんしゃ"]
    };
    const readingBefore = renderWordQuizPage({
      quiz: { ...emptyQuiz(), question: readingQ, session },
      helpers
    }).html.wordQuizPanel;
    expect(readingBefore).not.toContain("data-speak-text=");
    expect(readingBefore).toContain("읽기 고르기");

    const readingAfter = renderWordQuizPage({
      quiz: { ...emptyQuiz(), question: readingQ, session, answered: true, selectedAnswer: "てんき", result: { correct: true } },
      helpers
    }).html.wordQuizPanel;
    expect(readingAfter).toContain("data-speak-text=");
    expect(readingAfter).toContain("날씨");

    // Sentence quiz and expression quiz also respect hideReading.
    const sentenceQ = {
      item: sentenceEntries[3],
      kind: "sentence",
      mode: "meaning",
      answerType: "meaning",
      correctAnswer: sentenceEntries[3].meaning,
      choices: sentenceEntries.map(entry => entry.meaning)
    };
    const hiddenSentence = renderSentenceQuizPage({
      quiz: { ...emptySentenceQuiz(), question: sentenceQ, session },
      hideReading: true,
      helpers
    }).html.sentenceQuizPanel;
    expect(hiddenSentence).not.toContain("きょうはてんきがいいです");

    const exprQ = {
      item: expressionItems[0],
      kind: "expression",
      mode: "jpToMeaning",
      answerType: "meaning",
      correctAnswer: expressionItems[0].meaning,
      choices: expressionItems.map(item => item.meaning)
    };
    const hiddenExpr = renderExpressionQuizPage({
      quiz: { ...emptyQuiz(), question: exprQ, session },
      hideReading: true,
      helpers
    }).html.expressionQuizPanel;
    expect(hiddenExpr).not.toContain("きにさわる");
  });
});

describe("missed-only quiz retry", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { setTimeout: () => 0 });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders '틀린 N문제만 다시 풀기' on results with mistakes and launches a missed-only session", () => {
    let wordQuiz = emptyQuiz();
    let kanjiQuiz = emptyQuiz();
    let grammarQuiz = emptyQuiz();
    let expressionQuiz = emptyQuiz();
    let sentenceQuiz = emptySentenceQuiz();

    const state = { items: [...wordItems, ...kanjiItems, ...grammarItems, ...expressionItems], allDailyEntries: sentenceEntries };
    const ctx = {
      byId: () => ({ scrollIntoView: vi.fn() }),
      getState: () => state,
      setState: vi.fn(),
      wordQuizMode: "jpToMeaning",
      kanjiQuizMode: "kanjiToMeaning",
      grammarQuizMode: "auto",
      expressionQuizMode: "auto",
      quizSessionSize: 10,
      quizWeakOnly: true, // Missed retry must still ask all missed items even when weak-only is on.
      getWordQuiz: () => wordQuiz,
      setWordQuiz: next => { wordQuiz = next; },
      getKanjiQuiz: () => kanjiQuiz,
      setKanjiQuiz: next => { kanjiQuiz = next; },
      getGrammarQuiz: () => grammarQuiz,
      setGrammarQuiz: next => { grammarQuiz = next; },
      getExpressionQuiz: () => expressionQuiz,
      setExpressionQuiz: next => { expressionQuiz = next; },
      getSentenceQuiz: () => sentenceQuiz,
      setSentenceQuiz: next => { sentenceQuiz = next; },
      speak: vi.fn(),
      renderWordQuiz: vi.fn(),
      renderKanjiQuiz: vi.fn(),
      renderGrammarQuiz: vi.fn(),
      renderExpressionQuiz: vi.fn(),
      renderSentenceQuiz: vi.fn(),
      renderAll: vi.fn()
    };

    startQuiz("word", ctx, { scope: { noteId: "n1", title: "단어 노트", questionIds: ["w1", "w2", "w3"] } });
    // Simulate finished session with 2 missed items (w1, w3).
    wordQuiz = {
      ...wordQuiz,
      question: { item: wordItems[0], kind: "word", mode: "jpToMeaning", answerType: "meaning", correctAnswer: "날씨", choices: ["날씨", "학교", "선생님", "전철"] },
      session: {
        index: 2,
        total: 3,
        correct: 1,
        missed: [
          { id: "w1", item: wordItems[0], prompt: "天気", answer: "날씨", selectedAnswer: "학교" },
          { id: "w3", item: wordItems[2], prompt: "先生", answer: "선생님", selectedAnswer: "전철" }
        ],
        seenIds: ["w1", "w2", "w3"],
        finished: true,
        reviewChanges: { reset: 0, advanced: 0 }
      },
      scope: { noteId: "n1", title: "단어 노트", questionIds: ["w1", "w2", "w3"] }
    };

    const resultHtml = renderWordQuizPage({
      quiz: wordQuiz,
      itemById: id => wordItems.find(item => item.id === id) || null,
      reviewOptions: ["오늘", "내일"],
      helpers
    }).html.wordQuizPanel;
    expect(resultHtml).toContain('data-quiz-retry-missed="word"');
    expect(resultHtml).toContain("틀린 2문제만 다시 풀기");

    const started = retryMissedQuiz("word", ctx);
    expect(started).toBe(true);
    expect(wordQuiz.session.total).toBe(2);
    expect([...wordQuiz.plan].sort()).toEqual(["w1", "w3"]);
    expect(wordQuiz.scope).toMatchObject({ kind: "missed", noteId: "n1", questionIds: ["w1", "w3"] });

    const retryRunningHtml = renderWordQuizPage({
      quiz: wordQuiz,
      itemById: id => wordItems.find(item => item.id === id) || null,
      helpers
    }).html.wordQuizPanel;
    expect(retryRunningHtml).toContain("오답 복습");
    expect(retryRunningHtml).toContain("2문제");

    // Kanji reading quiz renders without error too.
    const kanjiHtml = renderKanjiQuizPage({
      quiz: {
        ...emptyQuiz(),
        question: { item: kanjiItems[0], kind: "kanji", mode: "kanjiToReading", answerType: "reading", correctAnswer: "テン / あめ", choices: kanjiItems.map(k => k.reading) },
        session: core.createQuizSession(1, 1)
      },
      helpers
    }).html.kanjiQuizPanel;
    expect(kanjiHtml).toContain("한자 읽기");
  });
});
