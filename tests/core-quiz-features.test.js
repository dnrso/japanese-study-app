// Tests for grammar/expression Cloze quizzes, integrated 2-step kanji-word
// reading flow, hide-reading toggle rendering, and missed-only retry flow.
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
  nextQuizQuestion,
  retryMissedQuiz,
  startQuiz,
  submitQuizChoice
} from "../apps/web/src/quiz.js";
import { renderAppShell } from "../apps/web/src/templates.js";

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
  { id: "w1", kind: "word", title: "天気", reading: "てんき", meaning: "날씨", review: "오늘" },
  { id: "w2", kind: "word", title: "学校", reading: "がっこう", meaning: "학교", review: "오늘" },
  { id: "w3", kind: "word", title: "先生", reading: "せんせい", meaning: "선생님", review: "오늘" },
  { id: "w4", kind: "word", title: "電車", reading: "でんしゃ", meaning: "전철", review: "오늘" },
  // Kana-only word: no kanji, so it must stay single-step (no readingStep).
  { id: "w5", kind: "word", title: "ありがとう", reading: "ありがとう", meaning: "고맙다", review: "오늘" }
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
    expect(beforeHtml).toContain("data-grammar-quiz-choice=");

    const afterHtml = renderGrammarQuizPage({
      quiz: { ...emptyQuiz(), question, session, answered: true, selectedAnswer: question.correctAnswer, result: { correct: true } },
      helpers
    }).html.grammarQuizPanel;
    expect(afterHtml).toContain("quiz-cloze-filled");
    expect(afterHtml).toContain("동작의 완료나 후회");
  });
});

describe("integrated 2-step kanji word reading & removed standalone reading radios", () => {
  it("attaches readingStep only to kanji-containing word questions when 4 readings exist", () => {
    expect(core.hasKanji("天気")).toBe(true);
    expect(core.hasKanji("食べる")).toBe(true);
    expect(core.hasKanji("ありがとう")).toBe(false);
    expect(core.hasKanji("テレビ")).toBe(false);

    const kanjiWordQ = core.buildQuizQuestion({
      items: wordItems,
      kind: "word",
      mode: "jpToMeaning",
      forwardMode: "jpToMeaning",
      reverseMode: "meaningToJp",
      itemId: "w1"
    });
    expect(kanjiWordQ.readingStep).toBeTruthy();
    expect(kanjiWordQ.readingStep.correctAnswer).toBe("てんき");
    expect(kanjiWordQ.readingStep.choices).toHaveLength(4);
    expect(kanjiWordQ.readingStep.choices).toContain("てんき");

    // Works for 뜻 → 일본어 mode too.
    const reverseWordQ = core.buildQuizQuestion({
      items: wordItems,
      kind: "word",
      mode: "meaningToJp",
      forwardMode: "jpToMeaning",
      reverseMode: "meaningToJp",
      itemId: "w1"
    });
    expect(reverseWordQ.readingStep?.correctAnswer).toBe("てんき");

    // Kana-only word gets no readingStep.
    const kanaWordQ = core.buildQuizQuestion({
      items: wordItems,
      kind: "word",
      mode: "jpToMeaning",
      forwardMode: "jpToMeaning",
      reverseMode: "meaningToJp",
      itemId: "w5"
    });
    expect(kanaWordQ.readingStep).toBeUndefined();

    // Kanji quiz never attaches readingStep.
    const kanjiQ = core.buildQuizQuestion({
      items: kanjiItems,
      kind: "kanji",
      mode: "kanjiToMeaning",
      forwardMode: "kanjiToMeaning",
      reverseMode: "meaningToKanji",
      itemId: "k1"
    });
    expect(kanjiQ.readingStep).toBeUndefined();

    // Fewer than 4 distinct readings in the word pool (kanji words with empty
    // readings cannot supply reading distractors): safely degrades to 1-step.
    const fewReadings = [
      { id: "a1", kind: "word", title: "天気", reading: "てんき", meaning: "날씨" },
      { id: "a2", kind: "word", title: "学校", reading: "がっこう", meaning: "학교" },
      { id: "a3", kind: "word", title: "先生", reading: "", meaning: "선생님" },
      { id: "a4", kind: "word", title: "電車", reading: "", meaning: "전철" }
    ];
    const singleStepQ = core.buildQuizQuestion({
      items: fewReadings,
      kind: "word",
      mode: "jpToMeaning",
      forwardMode: "jpToMeaning",
      reverseMode: "meaningToJp",
      itemId: "a1"
    });
    expect(singleStepQ.readingStep).toBeUndefined();

    // Kana-only words with empty `reading` still contribute their kana `title`
    // as reading distractors so kanji words keep the 2-step reading quiz.
    const kanaFallbackPool = [
      { id: "k1", kind: "word", title: "天気", reading: "てんき", meaning: "날씨" },
      { id: "k2", kind: "word", title: "ありがとう", reading: "", meaning: "고맙다" },
      { id: "k3", kind: "word", title: "テレビ", reading: "", meaning: "텔레비전" },
      { id: "k4", kind: "word", title: "コーヒー", reading: "", meaning: "커피" }
    ];
    const kanaFallbackQ = core.buildQuizQuestion({
      items: kanaFallbackPool,
      kind: "word",
      mode: "meaningToJp",
      forwardMode: "jpToMeaning",
      reverseMode: "meaningToJp",
      itemId: "k1"
    });
    expect(kanaFallbackQ.readingStep?.correctAnswer).toBe("てんき");
    expect(kanaFallbackQ.readingStep?.choices).toHaveLength(4);
    expect([...kanaFallbackQ.readingStep.choices].sort()).toEqual(["ありがとう", "てんき", "コーヒー", "テレビ"].sort());
    expect(core.hasKanji("二〇〇〇年")).toBe(true);
    expect(core.hasKanji("福")).toBe(true);
  });

  it("removes jpToReading and kanjiToReading standalone radio options from the quiz template", () => {
    const app = { innerHTML: "" };
    renderAppShell(() => app);
    expect(app.innerHTML).not.toContain('value="jpToReading"');
    expect(app.innerHTML).not.toContain('value="kanjiToReading"');
    expect(app.innerHTML).toContain('value="jpToMeaning"');
    expect(app.innerHTML).toContain('value="meaningToJp"');
    expect(app.innerHTML).toContain('value="kanjiToMeaning"');
    expect(app.innerHTML).toContain('value="meaningToKanji"');
  });

  it("runs step 1 -> step 2 on kanji words and requires both steps right for final credit", async () => {
    vi.stubGlobal("window", { setTimeout: () => 0 });
    try {
      const makeCtx = () => {
        let state = { items: wordItems.map(item => ({ ...item })), allDailyEntries: [] };
        let wordQuiz = emptyQuiz();
        let kanjiQuiz = emptyQuiz();
        let grammarQuiz = emptyQuiz();
        let expressionQuiz = emptyQuiz();
        let sentenceQuiz = emptySentenceQuiz();
        const store = {
          submitWordQuizAnswer: vi.fn(async ({ itemId, answerType, selectedAnswer }) => {
            const item = state.items.find(candidate => candidate.id === itemId);
            const expected = answerType === "title" ? item.title : answerType === "reading" ? item.reading : item.meaning;
            const correct = selectedAnswer === expected;
            return { state, result: { correct, correctAnswer: expected } };
          }),
          completeReview: vi.fn(async () => state),
          updateItemReview: vi.fn(async () => state)
        };
        return {
          store,
          ctx: {
            byId: () => ({ scrollIntoView: vi.fn() }),
            getState: () => state,
            setState: next => { state = next; },
            store,
            selectedDate: "2026-12-06",
            today: "2026-12-06",
            wordQuizMode: "jpToMeaning",
            kanjiQuizMode: "kanjiToMeaning",
            grammarQuizMode: "auto",
            expressionQuizMode: "auto",
            quizReflectInReview: true,
            quizSessionSize: 5,
            quizWeakOnly: false,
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
          }
        };
      };

      // Case 1: step 1 right + step 2 right => final correct = true, SRS advances.
      const c1 = makeCtx();
      startQuiz("word", c1.ctx, { scope: { title: "t", questionIds: ["w1"] } });
      await submitQuizChoice("word", "날씨", c1.ctx);
      expect(c1.ctx.getWordQuiz().stage).toBe("reading");
      expect(c1.ctx.getWordQuiz().answered).toBe(false);
      expect(c1.store.submitWordQuizAnswer).not.toHaveBeenCalled();

      await submitQuizChoice("word", "てんき", c1.ctx);
      expect(c1.store.submitWordQuizAnswer).toHaveBeenCalledTimes(1);
      expect(c1.ctx.getWordQuiz().answered).toBe(true);
      expect(c1.ctx.getWordQuiz().result).toMatchObject({ correct: true, stage1Correct: true, readingCorrect: true });
      expect(c1.ctx.getWordQuiz().session.correct).toBe(1);
      expect(c1.ctx.getWordQuiz().session.missed).toHaveLength(0);
      expect(c1.store.completeReview).toHaveBeenCalledWith([{ id: "w1", review: "내일" }], "2026-12-06");

      // Case 2: step 1 right + step 2 wrong => final correct = false, missed records step-1 and step-2 answers cleanly.
      const c2 = makeCtx();
      startQuiz("word", c2.ctx, { scope: { title: "t", questionIds: ["w1"] } });
      await submitQuizChoice("word", "날씨", c2.ctx);
      await submitQuizChoice("word", "がっこう", c2.ctx);
      expect(c2.store.submitWordQuizAnswer).toHaveBeenCalledWith(expect.objectContaining({
        answerType: "reading",
        selectedAnswer: "がっこう"
      }));
      expect(c2.ctx.getWordQuiz().result).toMatchObject({ correct: false, stage1Correct: true, readingCorrect: false });
      expect(c2.ctx.getWordQuiz().session.correct).toBe(0);
      expect(c2.ctx.getWordQuiz().session.missed).toHaveLength(1);
      expect(c2.ctx.getWordQuiz().session.missed[0]).toMatchObject({
        id: "w1",
        answer: "날씨",
        selectedAnswer: "날씨",
        readingAnswer: "てんき",
        readingSelectedAnswer: "がっこう",
        missedStage: "reading"
      });

      // Case 3: step 1 wrong + step 2 right => still advances to step 2, final correct = false.
      const c3 = makeCtx();
      startQuiz("word", c3.ctx, { scope: { title: "t", questionIds: ["w1"] } });
      await submitQuizChoice("word", "학교", c3.ctx);
      expect(c3.ctx.getWordQuiz().stage).toBe("reading");
      expect(c3.ctx.getWordQuiz().stage1Correct).toBe(false);
      expect(c3.ctx.getWordQuiz().answered).toBe(false);
      await submitQuizChoice("word", "てんき", c3.ctx);
      expect(c3.store.submitWordQuizAnswer).toHaveBeenCalledWith(expect.objectContaining({
        answerType: "meaning",
        selectedAnswer: "학교"
      }));
      expect(c3.ctx.getWordQuiz().result).toMatchObject({ correct: false, stage1Correct: false, readingCorrect: true });
      expect(c3.ctx.getWordQuiz().session.correct).toBe(0);
      expect(c3.ctx.getWordQuiz().session.missed).toHaveLength(1);
      expect(c3.ctx.getWordQuiz().session.missed[0]).toMatchObject({
        id: "w1",
        answer: "날씨",
        selectedAnswer: "학교",
        readingAnswer: "てんき",
        readingSelectedAnswer: "てんき",
        missedStage: "main"
      });

      // Case 3b: step 1 wrong + step 2 wrong => missedStage is "both".
      const c3b = makeCtx();
      startQuiz("word", c3b.ctx, { scope: { title: "t", questionIds: ["w1"] } });
      await submitQuizChoice("word", "학교", c3b.ctx);
      await submitQuizChoice("word", "がっこう", c3b.ctx);
      expect(c3b.ctx.getWordQuiz().session.missed[0]).toMatchObject({
        id: "w1",
        answer: "날씨",
        selectedAnswer: "학교",
        readingAnswer: "てんき",
        readingSelectedAnswer: "がっこう",
        missedStage: "both"
      });

      // Case 3c: item deleted before step 2 completes => response.result.missing forces correct = false and skips review update.
      const c3c = makeCtx();
      startQuiz("word", c3c.ctx, { scope: { title: "t", questionIds: ["w1"] } });
      await submitQuizChoice("word", "날씨", c3c.ctx);
      c3c.store.submitWordQuizAnswer.mockResolvedValueOnce({
        state: { items: wordItems.filter(item => item.id !== "w1"), allDailyEntries: [] },
        result: { correct: false, missing: true }
      });
      await submitQuizChoice("word", "てんき", c3c.ctx);
      expect(c3c.ctx.getWordQuiz().result).toMatchObject({ correct: false, missing: true, stage1Correct: true, readingCorrect: true });
      expect(c3c.ctx.getWordQuiz().session.correct).toBe(0);
      expect(c3c.ctx.getWordQuiz().session.missed[0]).toMatchObject({
        id: "w1",
        missedStage: "missing"
      });
      expect(c3c.store.completeReview).not.toHaveBeenCalled();
      expect(c3c.store.updateItemReview).not.toHaveBeenCalled();
      const missingHtml = renderWordQuizPage({
        quiz: c3c.ctx.getWordQuiz(),
        helpers
      }).html.wordQuizPanel;
      expect(missingHtml).toContain("삭제된 항목입니다");
      expect(missingHtml).not.toContain("✓ 정답입니다");

      // Case 4: kana-only word finishes in 1 step and nextQuizQuestion resets stage to "main".
      const c4 = makeCtx();
      startQuiz("word", c4.ctx, { scope: { title: "t", questionIds: ["w5", "w1"] } });
      const firstId = c4.ctx.getWordQuiz().question.item.id;
      if (firstId === "w5") {
        await submitQuizChoice("word", "고맙다", c4.ctx);
        expect(c4.ctx.getWordQuiz().answered).toBe(true);
        expect(c4.store.submitWordQuizAnswer).toHaveBeenCalledTimes(1);
        nextQuizQuestion("word", c4.ctx);
        expect(c4.ctx.getWordQuiz().stage).toBe("main");
      } else {
        await submitQuizChoice("word", "날씨", c4.ctx);
        await submitQuizChoice("word", "てんき", c4.ctx);
        nextQuizQuestion("word", c4.ctx);
        expect(c4.ctx.getWordQuiz().stage).toBe("main");
        expect(c4.ctx.getWordQuiz().question.item.id).toBe("w5");
        await submitQuizChoice("word", "고맙다", c4.ctx);
        expect(c4.ctx.getWordQuiz().answered).toBe(true);
      }

      // Case 5: meaningToJp (뜻 → 일본어) runs step 1 (word) -> step 2 (reading) for kanji words.
      const c5 = makeCtx();
      c5.ctx.wordQuizMode = "meaningToJp";
      startQuiz("word", c5.ctx, { scope: { title: "t", questionIds: ["w1"] } });
      const mStep1Html = renderWordQuizPage({ quiz: c5.ctx.getWordQuiz(), helpers }).html.wordQuizPanel;
      expect(mStep1Html).toContain("1/2단계 · 일본어 고르기");
      expect(mStep1Html).toContain("날씨");
      await submitQuizChoice("word", "天気", c5.ctx);
      expect(c5.ctx.getWordQuiz().stage).toBe("reading");
      expect(c5.ctx.getWordQuiz().answered).toBe(false);
      const mStep2Html = renderWordQuizPage({ quiz: c5.ctx.getWordQuiz(), helpers }).html.wordQuizPanel;
      expect(mStep2Html).toContain("2/2단계 · 읽기 고르기");
      expect(mStep2Html).toContain("1단계(단어) 정답");
      await submitQuizChoice("word", "てんき", c5.ctx);
      expect(c5.ctx.getWordQuiz().result).toMatchObject({ correct: true, stage1Correct: true, readingCorrect: true });
      const mDoneHtml = renderWordQuizPage({ quiz: c5.ctx.getWordQuiz(), helpers }).html.wordQuizPanel;
      expect(mDoneHtml).toContain("단어·읽기 모두 정답");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("renders 2-step prompts without spoiling reading/speaker until step 2 finishes, and respects hideReading", () => {
    const session = core.createQuizSession(1, 1);
    const question = core.buildQuizQuestion({
      items: wordItems,
      kind: "word",
      mode: "jpToMeaning",
      forwardMode: "jpToMeaning",
      reverseMode: "meaningToJp",
      itemId: "w1"
    });

    // Step 1: no reading, no speaker button, labeled 1/2단계.
    const step1Html = renderWordQuizPage({
      quiz: { ...emptyQuiz(), question, stage: "main", session },
      helpers
    }).html.wordQuizPanel;
    expect(step1Html).toContain("1/2단계 · 뜻 고르기");
    expect(step1Html).not.toContain("てんき");
    expect(step1Html).not.toContain("data-speak-text=");

    // Step 2 (unanswered): shows step 1 summary, reading choices, still no speaker.
    const step2Html = renderWordQuizPage({
      quiz: { ...emptyQuiz(), question, stage: "reading", selectedAnswer: "날씨", stage1Correct: true, session },
      helpers
    }).html.wordQuizPanel;
    expect(step2Html).toContain("2/2단계 · 읽기 고르기");
    expect(step2Html).toContain("1단계(뜻) 정답");
    expect(step2Html).toContain("てんき");
    expect(step2Html).not.toContain("data-speak-text=");

    // Step 2 (answered): shows speaker, combined feedback and resolved reading/meaning.
    const step2DoneHtml = renderWordQuizPage({
      quiz: {
        ...emptyQuiz(),
        question,
        stage: "reading",
        answered: true,
        selectedAnswer: "날씨",
        stage1Correct: true,
        readingSelectedAnswer: "がっこう",
        readingCorrect: false,
        result: { correct: false, stage1Correct: true, readingCorrect: false },
        session
      },
      helpers
    }).html.wordQuizPanel;
    expect(step2DoneHtml).toContain("data-speak-text=");
    expect(step2DoneHtml).toContain("뜻 정답 · 읽기 오답");

    // Sentence quiz and expression quiz still respect hideReading.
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

    // Kanji quiz renders standard kanji prompt without reading mode.
    const kanjiHtml = renderKanjiQuizPage({
      quiz: {
        ...emptyQuiz(),
        question: { item: kanjiItems[0], kind: "kanji", mode: "kanjiToMeaning", answerType: "meaning", correctAnswer: "하늘 천", choices: kanjiItems.map(k => k.meaning) },
        session
      },
      helpers
    }).html.kanjiQuizPanel;
    expect(kanjiHtml).toContain("한자 퀴즈");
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
      quizWeakOnly: true,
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
  });
});

describe("quiz answer whitespace normalization", () => {
  it("trims whitespace consistently across availability, distractor deduplication and sentence questions", () => {
    const paddedWords = [
      { id: "w1", kind: "word", title: " 天気 ", meaning: " 날씨 " },
      { id: "w2", kind: "word", title: "天気", meaning: "날씨" },
      { id: "w3", kind: "word", title: "学校", meaning: "학교" },
      { id: "w4", kind: "word", title: "先生", meaning: "선생님" },
      { id: "w5", kind: "word", title: "   ", meaning: "공백 제목" }
    ];
    // w5 has whitespace-only title -> excluded; w1 and w2 normalize to the same title & meaning -> only 3 distinct answers
    const avail = core.quizAvailability({ items: paddedWords, quizKind: "word", mode: "jpToMeaning" });
    expect(avail).toMatchObject({ poolSize: 4, distinctCount: 3, canStart: false, reason: "distinct" });

    const withFourth = [...paddedWords, { id: "w6", kind: "word", title: "電車", meaning: "전철" }];
    const q = core.buildQuizQuestion({
      items: withFourth,
      kind: "word",
      mode: "jpToMeaning",
      forwardMode: "jpToMeaning",
      reverseMode: "meaningToJp",
      itemId: "w1"
    });
    expect(q.correctAnswer).toBe("날씨");
    expect(q.choices).toHaveLength(4);
    expect(new Set(q.choices).size).toBe(4);
    expect(q.choices.filter(choice => choice === "날씨")).toHaveLength(1);

    const paddedSentences = [
      { id: "s1", kind: "sentence", title: " 文1 ", meaning: " 해석1 " },
      { id: "s2", kind: "sentence", title: "文1", meaning: "해석1" },
      { id: "s3", kind: "sentence", title: "文2", meaning: "해석2" },
      { id: "s4", kind: "sentence", title: "文3", meaning: "해석3" },
      { id: "s5", kind: "sentence", title: "文4", meaning: "해석4" }
    ];
    const sq = core.buildSentenceQuizQuestion({ entries: paddedSentences, mode: "meaning", itemId: "s1" });
    expect(sq.correctAnswer).toBe("해석1");
    expect(sq.choices).toHaveLength(4);
    expect(new Set(sq.choices).size).toBe(4);
  });
});
