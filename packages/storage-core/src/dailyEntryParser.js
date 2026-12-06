// The single daily-entry text parser used by storage-idb.
//
// It handles the canonical AI output format and its markdown-bulleted variants,
// notably the `- \`天気\` (てんき): 날씨` shape that itemToRawText itself emits and
// that a pasted LLM reply looks like.
//
// It lives in storage-core because it is pure (no injected deps, no closure
// state, no fs/crypto).
import { normalizeDailyKind } from "./kinds.js";
import { text } from "./values.js";

export function itemToRawText(item) {
  const parts = [`### ${text(item.title)}`];
  if (item.reading) parts.push(`- **읽기**: ${item.reading}`);
  if (item.meaning) parts.push(`- **해석**: ${item.meaning}`);
  if (item.kanji) parts.push(`- **한자**: ${item.kanji}`);
  if (item.part) parts.push(`- **품사**: ${item.part}`);
  if (item.script) parts.push(`- **문자**: ${item.script}`);
  if (item.note && item.note !== item.meaning) parts.push(`- **메모**: ${item.note}`);
  return parts.join("\n");
}


const SECTION_HEADER_LINE = /^(?:#{1,6}\s*)?(?:-\s*)?(?:\*\*)?(?:단어장|문법|표현)(?:\*\*)?$/;
const READING_OR_MEANING_LINE = /^(?:-\s*)?(?:\*\*)?(?:읽기|해석)(?:\*\*)?(?:\s|:|$)/;
const HORIZONTAL_RULE_LINE = /^(?:-{3,}|\*{3,}|_{3,})$/;
const QUOTED_OR_BULLET_TERM_LINE = /^(?:-\s*)?[`'"“‘]/;

function nextNonEmptyLine(lines, startIndex) {
  for (let index = startIndex; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();
    if (trimmed && !HORIZONTAL_RULE_LINE.test(trimmed)) {
      return trimmed;
    }
  }
  return "";
}

function startsNewSentenceBlock(trimmed, nextTrimmed, { currentHasHash, currentHasField }) {
  if (!trimmed || HORIZONTAL_RULE_LINE.test(trimmed) || SECTION_HEADER_LINE.test(trimmed)) {
    return false;
  }
  if (trimmed.startsWith("#")) {
    const body = trimmed.replace(/^#{1,6}\s*/, "").trim();
    return Boolean(body) && !SECTION_HEADER_LINE.test(body) && (currentHasHash || currentHasField);
  }
  if (!currentHasField || READING_OR_MEANING_LINE.test(trimmed) || QUOTED_OR_BULLET_TERM_LINE.test(trimmed)) {
    return false;
  }
  return Boolean(nextTrimmed && READING_OR_MEANING_LINE.test(nextTrimmed));
}

// Splits a multi-sentence paste (e.g. an AI reply repeating "# [일본어]" blocks,
// or multiple plain "[일본어]\n읽기...\n해석..." blocks) into individual block
// strings while leaving preamble text before the first "#" attached to block 0
// so structure validation still rejects conversational preambles.
export function splitSentenceBlocks(rawText) {
  const original = text(rawText).trim();
  if (!original) {
    return [];
  }
  const lines = original.split(/\r?\n/);
  const blocks = [];
  let currentLines = [];
  let currentHasHash = false;
  let currentHasField = false;

  const flush = () => {
    const joined = currentLines.join("\n").trim();
    if (joined) {
      blocks.push(joined);
    }
    currentLines = [];
    currentHasHash = false;
    currentHasField = false;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();
    if (!currentLines.length) {
      if (!trimmed || HORIZONTAL_RULE_LINE.test(trimmed)) {
        continue;
      }
      currentLines.push(line);
      currentHasHash = trimmed.startsWith("#") && !SECTION_HEADER_LINE.test(trimmed);
      currentHasField = READING_OR_MEANING_LINE.test(trimmed);
      continue;
    }

    if (HORIZONTAL_RULE_LINE.test(trimmed)) {
      const next = nextNonEmptyLine(lines, index + 1);
      const nextAfterNext = next ? nextNonEmptyLine(lines, lines.findIndex((candidate, idx) => idx > index && candidate.trim() === next) + 1) : "";
      if (next && startsNewSentenceBlock(next, nextAfterNext, { currentHasHash, currentHasField })) {
        flush();
        continue;
      }
    }

    const next = nextNonEmptyLine(lines, index + 1);
    if (startsNewSentenceBlock(trimmed, next, { currentHasHash, currentHasField })) {
      flush();
      currentLines.push(line);
      currentHasHash = trimmed.startsWith("#") && !SECTION_HEADER_LINE.test(trimmed);
      currentHasField = READING_OR_MEANING_LINE.test(trimmed);
      continue;
    }

    currentLines.push(line);
    if (READING_OR_MEANING_LINE.test(trimmed)) {
      currentHasField = true;
    }
  }

  flush();
  return blocks;
}

export function parseDailyEntries(kind, rawText) {
  const normalizedKind = normalizeDailyKind(kind);
  const original = text(rawText).trim();
  if (!original) {
    return [];
  }
  if (normalizedKind !== "sentence") {
    return [parseDailyEntry(normalizedKind, original)];
  }
  return splitSentenceBlocks(original).map(block => parseDailyEntry("sentence", block));
}

function sentenceTitleFromFirstLine(original) {
  const firstLine = text(original)
    .split(/\r?\n/)
    .map(line => line.trim())
    .find(Boolean) || "";
  if (!firstLine) {
    return "";
  }
  return firstLine.replace(/^#{1,6}\s*/, "").trim();
}

export function parseDailyEntry(kind, rawText) {
  const normalizedKind = normalizeDailyKind(kind);
  const original = text(rawText).trim();
  const raw = backtickQuotedTerms(original);
  // Sentence entries accept "# [일본어]", "#[일본어]", and plain "[일본어]" on
  // the first line. Reading from the first line directly ensures a plain
  // sentence with a 단어장 section never has its title stolen by the first
  // backticked word below.
  const title = normalizedKind === "sentence"
    ? sentenceTitleFromFirstLine(original)
    : firstMatch(raw, /^#{1,6}\s*(.+)$/m) || firstMatch(raw, /`([^`]+)`/) || raw.split(/\r?\n/)[0] || "";
  const reading = firstMatch(raw, /^읽기\s+(.+)$/m) || firstMatch(raw, /\*\*읽기\*\*\s*:\s*(.+)/) || firstMatch(raw, /`[^`]+`\s*\(([^)]+)\)/) || "";
  const meaning = firstMatch(raw, /^해석\s+(.+)$/m) || firstMatch(raw, /\*\*해석\*\*\s*:\s*(.+)/) || inlineMeaning(raw) || "";

  return {
    kind: normalizedKind,
    title: title.trim(),
    reading: reading.trim(),
    meaning: meaning.trim(),
    words: parseWordLines(raw),
    grammar: parseGrammarLines(raw),
    expressions: parseExpressionLines(raw),
    note: original
  };
}

function sectionedBulletLines(raw) {
  const result = [];
  let section = "";

  raw.split(/\r?\n/).forEach(line => {
    const trimmed = line.trim();
    if (/^(?:#{1,6}\s*)?(?:-\s*)?(?:\*\*)?단어장(?:\*\*)?$/.test(trimmed)) section = "word";
    if (/^(?:#{1,6}\s*)?(?:-\s*)?(?:\*\*)?문법(?:\*\*)?$/.test(trimmed)) section = "grammar";
    if (/^(?:#{1,6}\s*)?(?:-\s*)?(?:\*\*)?표현(?:\*\*)?$/.test(trimmed)) section = "expression";
    if (/^(?:-\s*)?`.+`/.test(trimmed)) {
      result.push({ section, line: trimmed });
    }
  });

  return result;
}

// A term may be wrapped in '…' or "…" (or curly quotes) instead of
// backticks. Only a term at the very start of a line (after an optional
// "- " bullet) is rewritten to the backtick form, so apostrophes or quotes
// later in a meaning are left alone.
const LEADING_QUOTED_TERM = /^([ \t]*(?:-[ \t]*)?)(?:'([^'\n]+)'|"([^"\n]+)"|“([^”\n]+)”|‘([^’\n]+)’)/gm;

export function backtickQuotedTerms(raw) {
  return text(raw).replace(LEADING_QUOTED_TERM, (_match, prefix, a, b, c, d) => `${prefix}\`${a ?? b ?? c ?? d}\``);
}

function parseWordLines(raw) {
  return sectionedBulletLines(raw)
    .filter(item => item.section === "word" || /품사=|문자=|한자=/.test(item.line))
    .map(item => {
      const line = item.line;
      const title = firstMatch(line, /`([^`]+)`/) || "";
      const reading = firstMatch(line, /`[^`]+`\s*\(([^)]+)\)/) || "";
      const meaning = inlineMeaning(line) || "";
      return {
        kind: "word",
        title,
        reading,
        meaning: meaning.trim(),
        kanji: fieldValue(line, "한자"),
        part: fieldValue(line, "품사"),
        script: fieldValue(line, "문자")
      };
    });
}

function parseGrammarLines(raw) {
  return sectionedBulletLines(raw)
    .filter(item => item.section === "grammar")
    .map(item => ({
      kind: "grammar",
      title: firstMatch(item.line, /`([^`]+)`/) || "",
      reading: "",
      meaning: inlineDescription(item.line) || "",
      note: inlineDescription(item.line) || ""
    }));
}

function parseExpressionLines(raw) {
  return sectionedBulletLines(raw)
    .filter(item => item.section === "expression")
    .map(item => ({
      kind: "expression",
      title: firstMatch(item.line, /`([^`]+)`/) || "",
      reading: firstMatch(item.line, /`[^`]+`\s*\(([^)]+)\)/) || "",
      meaning: inlineMeaning(item.line) || "",
      note: inlineDescription(item.line) || ""
    }));
}

function inlineMeaning(line) {
  return firstMatch(text(line), /`[^`]+`\s*(?:\([^)]+\))?\s*:?\s*([^|\n]+)/).trim();
}

function inlineDescription(line) {
  return firstMatch(text(line), /`[^`]+`\s*(?:\([^)]+\))?\s*:?\s*(.+)$/).trim();
}

export function withKanjiItems(items) {
  return items.flatMap(item => [item, ...kanjiItemsFromWord(item)]);
}

function kanjiItemsFromWord(item) {
  if (item.kind !== "word" || !text(item.kanji).trim()) {
    return [];
  }

  return splitOutsideParens(item.kanji)
    .map(parseKanjiToken)
    .filter(Boolean)
    .map(kanji => ({
      kind: "kanji",
      title: kanji.title,
      reading: "",
      meaning: kanji.meaning,
      level: item.level || "",
      part: "한자",
      script: "한자",
      source: item.title,
      note: `${item.title}${item.reading ? ` (${item.reading})` : ""}`
    }));
}

function splitOutsideParens(value) {
  const result = [];
  let depth = 0;
  let current = "";

  for (const char of text(value)) {
    if (char === "(" || char === "（") {
      depth += 1;
    } else if ((char === ")" || char === "）") && depth > 0) {
      depth -= 1;
    }

    if ((char === "," || char === "、") && depth === 0) {
      if (current.trim()) {
        result.push(current.trim());
      }
      current = "";
      continue;
    }

    current += char;
  }

  if (current.trim()) {
    result.push(current.trim());
  }

  return result;
}

function parseKanjiToken(value) {
  const token = text(value).trim();
  const match = token.match(/^([一-龯々〆ヵヶ]+)\s*[（(]([^）)]+)[）)]/u);
  if (match) {
    return { title: match[1], meaning: match[2].trim() };
  }

  const title = firstMatch(token, /([一-龯々〆ヵヶ]+)/u);
  if (!title) {
    return null;
  }

  return { title, meaning: token.replace(title, "").trim() };
}

function firstMatch(value, pattern) {
  return value.match(pattern)?.[1] || "";
}

function fieldValue(line, fieldName) {
  return firstMatch(line, new RegExp(`${fieldName}=([^|]+)`)).trim();
}
