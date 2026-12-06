import { describe, expect, it } from "vitest";
import { hasValidSentenceBlockStructure as clientCheck } from "@nihongo-study/core";
import { hasValidSentenceBlockStructure as serverCheck } from "../supabase/functions/_shared/ai.js";

// The client (packages/core) and the Supabase edge function
// (supabase/functions/_shared/ai.js) each carry their own copy of this check,
// because the edge function cannot import from the workspace packages. This
// test fails if the two copies ever disagree.
const block = (...lines) => lines.join("\n");

const cases = [
  ["valid block (# + space)", block("# 犬が好きです", "읽기 いぬがすきです", "해석 개를 좋아합니다")],
  ["valid block (# without space)", block("#犬が好きです", "읽기 いぬがすきです", "해석 개를 좋아합니다")],
  ["valid block (plain sentence without #)", block("犬が好きです", "읽기 いぬがすきです", "해석 개를 좋아합니다")],
  ["valid block with CRLF", block("# 犬", "읽기 いぬ", "해석 개").replace(/\n/g, "\r\n")],
  ["valid block with blank lines and indentation", block("", "  # 犬", "", "  읽기 いぬ", "해석 개", "")],
  ["valid block (plain) with blank lines and indentation", block("", "  犬", "", "  읽기 いぬ", "해석 개", "")],
  ["valid block with bulleted-free extra sections", block("# 犬", "읽기 いぬ", "해석 개", "- 단어: 犬")],
  ["valid multi-sentence blocks (# + space)", block("# 犬が好きです", "읽기 いぬがすきです", "해석 개를 좋아합니다", "", "# 猫も好きです", "읽기 ねこもすきです", "해석 고양이도 좋아합니다")],
  ["valid multi-sentence blocks (plain)", block("犬が好きです", "읽기 いぬがすきです", "해석 개를 좋아합니다", "", "猫も好きです", "읽기 ねこもすきです", "해석 고양이도 좋아합니다")],
  ["invalid multi-sentence block (second block missing meaning)", block("# 犬が好きです", "읽기 いぬがすきです", "해석 개를 좋아합니다", "", "# 猫も好きです", "읽기 ねこもすきです")],
  ["missing reading", block("# 犬", "해석 개")],
  ["missing reading (plain)", block("犬", "해석 개")],
  ["missing meaning", block("# 犬", "읽기 いぬ")],
  ["missing meaning (plain)", block("犬", "읽기 いぬ")],
  ["missing heading", block("읽기 いぬ", "해석 개")],
  ["bare hash heading", block("#", "읽기 いぬ", "해석 개")],
  ["blank hash heading", block("#   ", "읽기 いぬ", "해석 개")],
  ["heading not first", block("서론", "# 犬", "읽기 いぬ", "해석 개")],
  ["preamble before plain sentence", block("네, 분석해 드리겠습니다.", "犬", "읽기 いぬ", "해석 개")],
  ["conversational reply", "물론이죠! 이 문장은 이렇게 해석할 수 있습니다."],
  ["only heading", "# 犬"],
  ["whitespace only", "  \n \n"],
  ["empty string", ""],
  ["null", null],
  ["undefined", undefined]
];

describe("hasValidSentenceBlockStructure client/server sync", () => {
  it.each(cases)("agrees on: %s", (_label, input) => {
    expect(clientCheck(input)).toBe(serverCheck(input));
  });

  it("accepts the valid cases and rejects the invalid ones (guards against both copies breaking together)", () => {
    expect(cases.filter(([label]) => label.startsWith("valid")).every(([, input]) => clientCheck(input))).toBe(true);
    expect(cases.filter(([label]) => !label.startsWith("valid")).some(([, input]) => clientCheck(input))).toBe(false);
  });
});
