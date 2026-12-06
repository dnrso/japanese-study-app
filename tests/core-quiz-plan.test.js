import { describe, it, expect } from "vitest";
import {
  buildQuizQuestion,
  buildSentenceQuizQuestion,
  planQuizQuestionIds,
  sentenceQuizPlanCandidates
} from "@nihongo-study/core";

// Deterministic LCG so shuffles are reproducible.
function seeded(seed = 1) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

const stamp = n => `2026-01-${String(n).padStart(2, "0")}T00:00:00.000Z`;
const fresh = id => ({ id });
const weak = (id, wrong = 1, at = 5, wrongAt = at) => ({
  id,
  quizWrongCount: wrong,
  quizCorrectStreak: 0,
  lastQuizWrongAt: wrongAt ? stamp(wrongAt) : "",
  lastQuizzedAt: stamp(at)
});
const quizzed = (id, correct = 3, at = 10) => ({
  id,
  quizCorrectCount: correct,
  quizCorrectStreak: correct,
  lastQuizzedAt: stamp(at)
});
const many = (count, make, prefix) => Array.from({ length: count }, (_, i) => make(`${prefix}${i}`, i + 1));
const bucketOf = id => id[0];

describe("planQuizQuestionIds", () => {
  it("picks never-quizzed (new) items first up to size, shuffled within the tier", () => {
    const candidates = [
      ...many(12, id => fresh(id), "n"),
      ...many(6, (id, i) => weak(id, 1, i), "w"),
      ...many(6, (id, i) => quizzed(id, 5, i), "s")
    ];
    const plan = planQuizQuestionIds({ candidates, size: 10, random: seeded(3) });
    expect(plan).toHaveLength(10);
    expect(plan.every(id => bucketOf(id) === "n")).toBe(true);
    // Shuffled, not always original registration order.
    const orders = new Set([1, 2, 3, 4].map(s => planQuizQuestionIds({ candidates, size: 10, random: seeded(s) }).join(",")));
    expect(orders.size).toBeGreaterThan(1);
  });

  it("places new first, then recently wrong weak items ordered by latest lastQuizWrongAt", () => {
    const candidates = [
      fresh("n0"),
      fresh("n1"),
      weak("w-old", 3, 2, 2),
      weak("w-mid", 1, 5, 5),
      weak("w-latest", 1, 9, 9),
      weak("w-tie-high", 4, 7, 7),
      weak("w-tie-low", 1, 7, 7),
      ...many(10, (id, i) => quizzed(id, 4, i), "s")
    ];
    // size 5: 2 new first, then 3 most recently wrong (day 9, then day 7 higher wrongCount, then day 7 lower wrongCount)
    const plan = planQuizQuestionIds({ candidates, size: 5, random: seeded(1) });
    expect(plan.slice(0, 2).sort()).toEqual(["n0", "n1"]);
    expect(plan.slice(2)).toEqual(["w-latest", "w-tie-high", "w-tie-low"]);
  });

  it("fills remaining slots with 40% oldest and 60% lowest correct count when no new/weak items remain", () => {
    // 10 old high-correct items (days 1..10, correct 8) and 10 recent low-correct items (days 11..20, correct 1)
    const oldHigh = Array.from({ length: 10 }, (_, i) => quizzed(`s${i}`, 8, i + 1));
    const recentLow = Array.from({ length: 10 }, (_, i) => quizzed(`l${i}`, 1, i + 11));
    const candidates = [...oldHigh, ...recentLow];

    const plan10 = planQuizQuestionIds({ candidates, size: 10, random: seeded(4) });
    expect(plan10).toHaveLength(10);
    expect(plan10.filter(id => bucketOf(id) === "s")).toHaveLength(4);
    expect(plan10.filter(id => bucketOf(id) === "l")).toHaveLength(6);
    // The 4 oldest items (s0..s3) and 6 lowest-correct oldest-tied items (l0..l5) are chosen.
    expect(plan10.filter(id => bucketOf(id) === "s").sort()).toEqual(["s0", "s1", "s2", "s3"]);
    expect(plan10.filter(id => bucketOf(id) === "l").sort()).toEqual(["l0", "l1", "l2", "l3", "l4", "l5"]);

    // Rounding checks: 5 -> 2 stale / 3 low, 7 -> 3 stale / 4 low, 20 -> 8/12 (limited by 10 each -> 10/10)
    const count = (size, letter) => planQuizQuestionIds({ candidates, size, random: seeded(2) }).filter(id => bucketOf(id) === letter).length;
    expect([count(5, "s"), count(5, "l")]).toEqual([2, 3]);
    expect([count(7, "s"), count(7, "l")]).toEqual([3, 4]);
  });

  it("chains all 3 tiers (new -> recent wrong -> 40% stale / 60% low-correct) in one session", () => {
    const candidates = [
      fresh("n0"),
      fresh("n1"),
      weak("w0", 1, 3, 3),
      weak("w1", 2, 8, 8),
      weak("w2", 1, 6, 6),
      ...Array.from({ length: 6 }, (_, i) => quizzed(`s${i}`, 10, i + 1)),
      ...Array.from({ length: 6 }, (_, i) => quizzed(`l${i}`, 1, i + 15))
    ];
    // size 10: 2 new + 3 recent wrong (w1, w2, w0) + 5 remaining (2 stale + 3 low-correct, shuffled together)
    const plan = planQuizQuestionIds({ candidates, size: 10, random: seeded(6) });
    expect(plan).toHaveLength(10);
    expect(plan.slice(0, 2).sort()).toEqual(["n0", "n1"]);
    expect(plan.slice(2, 5)).toEqual(["w1", "w2", "w0"]);
    const tail = plan.slice(5);
    expect(tail.filter(id => bucketOf(id) === "s").sort()).toEqual(["s0", "s1"]);
    expect(tail.filter(id => bucketOf(id) === "l").sort()).toEqual(["l0", "l1", "l2"]);
  });

  it("dedupes overlapping low-correct and stale candidates cleanly so 40/60 still picks distinct items", () => {
    const candidates = [
      // Both lowest correct (1) and oldest (days 1..4)
      ...Array.from({ length: 4 }, (_, i) => quizzed(`a${i}`, 1, i + 1)),
      // Low correct (1) but recent (days 15..20)
      ...Array.from({ length: 6 }, (_, i) => quizzed(`b${i}`, 1, i + 15)),
      // High correct (10) and fairly old (days 5..10)
      ...Array.from({ length: 6 }, (_, i) => quizzed(`c${i}`, 10, i + 5))
    ];
    const plan = planQuizQuestionIds({ candidates, size: 10, random: seeded(5) });
    expect(new Set(plan).size).toBe(10);
    // Low-correct (6) picks a0..a3 + b0..b1; stale (4) skips already picked a0..a3 and picks c0..c3.
    expect(plan.filter(id => bucketOf(id) === "a").sort()).toEqual(["a0", "a1", "a2", "a3"]);
    expect(plan.filter(id => bucketOf(id) === "b").sort()).toEqual(["b0", "b1"]);
    expect(plan.filter(id => bucketOf(id) === "c").sort()).toEqual(["c0", "c1", "c2", "c3"]);
  });

  it("returns every askable id when size exceeds the pool", () => {
    const candidates = [weak("w0"), fresh("n0"), quizzed("s0", 2, 1), quizzed("s1", 4, 2)];
    const plan = planQuizQuestionIds({ candidates, size: 10, random: seeded(4) });
    expect([...plan].sort()).toEqual(["n0", "s0", "s1", "w0"]);
    expect(plan[0]).toBe("n0");
    expect(plan[1]).toBe("w0");
  });

  it("returns an empty plan for empty input or size 0", () => {
    expect(planQuizQuestionIds({ candidates: [], size: 10 })).toEqual([]);
    expect(planQuizQuestionIds({ candidates: [fresh("a")], size: 0 })).toEqual([]);
  });

  it("restricts to questionIds first (weak-only) and plans on that set", () => {
    const candidates = [...many(6, (id, i) => weak(id, 1, i), "w"), ...many(6, id => fresh(id), "n")];
    const questionIds = ["w0", "w1", "w2", "n0"];
    const plan = planQuizQuestionIds({ candidates, size: 10, random: seeded(5), questionIds });
    expect([...plan].sort()).toEqual(["n0", "w0", "w1", "w2"]);
    expect(plan[0]).toBe("n0");
    expect(planQuizQuestionIds({ candidates, size: 10, questionIds: [] })).toEqual([]);
  });

  it("does not treat recovered items (2 correct in a row) as recent wrong", () => {
    const recovered = { id: "r", quizWrongCount: 1, quizCorrectCount: 2, quizCorrectStreak: 2, lastQuizWrongAt: stamp(20), lastQuizzedAt: stamp(20) };
    const activeWeak = weak("w0", 1, 5, 5);
    const candidates = [recovered, activeWeak, ...Array.from({ length: 4 }, (_, i) => quizzed(`s${i}`, 5, i + 1))];
    const plan = planQuizQuestionIds({ candidates, size: 3, random: seeded(8) });
    // Active weak comes before the 3rd tier (where recovered competes with low/stale).
    expect(plan[0]).toBe("w0");
  });

  it("never duplicates ids (even with duplicate candidates) and is deterministic", () => {
    const candidates = [...many(12, id => fresh(id), "n"), ...many(12, (id, i) => quizzed(id, 3, i), "s"), fresh("n0")];
    const a = planQuizQuestionIds({ candidates, size: 10, random: seeded(11) });
    const b = planQuizQuestionIds({ candidates, size: 10, random: seeded(11) });
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(a.length);
    const c = planQuizQuestionIds({ candidates, size: 50, random: seeded(11) });
    expect(new Set(c).size).toBe(c.length);
    expect(c).toHaveLength(24);
  });

  it("shuffles the 40% stale / 60% low-correct tier together rather than keeping them grouped", () => {
    const candidates = [
      ...Array.from({ length: 10 }, (_, i) => quizzed(`s${i}`, 10, i + 1)),
      ...Array.from({ length: 10 }, (_, i) => quizzed(`l${i}`, 1, i + 15))
    ];
    const orders = new Set();
    for (let seed = 1; seed <= 5; seed += 1) {
      orders.add(planQuizQuestionIds({ candidates, size: 10, random: seeded(seed) }).map(bucketOf).join(""));
    }
    expect(orders.size).toBeGreaterThan(1);
    expect([...orders].some(order => order !== "llllllssss" && order !== "ssssllllll")).toBe(true);
  });
});

describe("buildQuizQuestion itemId", () => {
  const items = Array.from({ length: 6 }, (_, i) => ({ id: `w${i}`, kind: "word", title: `語${i}`, meaning: `뜻${i}`, quizCorrectCount: i }));
  const base = { items, kind: "word", mode: "jpToMeaning", forwardMode: "jpToMeaning", reverseMode: "meaningToJp" };

  it("asks exactly the planned item, with choices from the full pool", () => {
    for (let i = 0; i < 10; i += 1) {
      const q = buildQuizQuestion({ ...base, itemId: "w4" });
      expect(q.item.id).toBe("w4");
      expect(q.choices).toHaveLength(4);
    }
  });

  it("falls back to a random unseen item when the planned one is invalid, excluded or not askable", () => {
    expect(buildQuizQuestion({ ...base, itemId: "nope", excludeIds: ["w0"] }).item.id).not.toBe("w0");
    expect(buildQuizQuestion({ ...base, itemId: "w1", excludeIds: ["w1"] }).item.id).not.toBe("w1");
    expect(buildQuizQuestion({ ...base, itemId: "w1", questionIds: ["w2"] }).item.id).toBe("w2");
  });

  it("without itemId picks randomly among unseen items, not by lowest correct count", () => {
    const picked = new Set();
    for (let seed = 1; seed <= 30; seed += 1) {
      picked.add(buildQuizQuestion({ ...base, random: () => seed / 31 }).item.id);
    }
    expect(picked.size).toBeGreaterThan(1);
  });
});

describe("sentence quiz planning", () => {
  const entries = [1, 2, 3, 4, 5, 6].map(n => ({ id: `e${n}`, kind: "sentence", title: `文${n}`, meaning: `문장${n}` }));
  const items = [
    { id: "i1", kind: "sentence", title: "文1", meaning: "문장1", quizWrongCount: 2, quizCorrectStreak: 0, lastQuizWrongAt: stamp(5), lastQuizzedAt: stamp(5) },
    { id: "i2", kind: "sentence", title: "文2", meaning: "문장2", quizCorrectCount: 4, quizCorrectStreak: 4, lastQuizzedAt: stamp(2) }
  ];

  it("maps entries to registered sentence item stats including lastQuizWrongAt; unregistered entries are new", () => {
    const candidates = sentenceQuizPlanCandidates({ items, entries });
    expect(candidates.map(c => c.id)).toEqual(["e1", "e2", "e3", "e4", "e5", "e6"]);
    expect(candidates[0]).toMatchObject({ quizWrongCount: 2, lastQuizWrongAt: stamp(5) });
    expect(candidates[2]).toEqual({ id: "e3" });
    const plan = planQuizQuestionIds({ candidates, size: 6, random: seeded(2) });
    expect([...plan].sort()).toEqual(["e1", "e2", "e3", "e4", "e5", "e6"]);
    // 4 new entries first (e3..e6), then recent wrong (e1), then remaining (e2)
    expect(plan.slice(0, 4).sort()).toEqual(["e3", "e4", "e5", "e6"]);
    expect(plan[4]).toBe("e1");
    expect(plan[5]).toBe("e2");
    // size 5: all 4 new entries + recent wrong e1
    const small = planQuizQuestionIds({ candidates, size: 5, random: seeded(2) });
    expect(small.slice(0, 4).sort()).toEqual(["e3", "e4", "e5", "e6"]);
    expect(small[4]).toBe("e1");
  });

  it("asks the planned entry via itemId", () => {
    const q = buildSentenceQuizQuestion({ entries, itemId: "e5" });
    expect(q.item.id).toBe("e5");
    expect(buildSentenceQuizQuestion({ entries, itemId: "e5", excludeIds: ["e5"] }).item.id).not.toBe("e5");
  });
});
