import { text } from "./values.js";

const LINKED_ITEM_KIND_ORDER = ["word", "grammar", "expression", "kanji", "sentence"];
const LINKED_ITEM_KIND_LABELS = Object.freeze({
  word: "단어",
  grammar: "문법",
  expression: "표현",
  kanji: "한자",
  sentence: "복습 문장"
});

function wordUsesKanjiChar(word, char) {
  if (!word || !char) {
    return false;
  }
  return text(word.kanji).includes(char) || text(word.title).includes(char);
}

function buildSentenceIdsByEntry(activeEntries, activeEntryIds, links) {
  const byEntry = new Map();
  const addSentenceId = (entryId, sentenceId) => {
    if (!entryId || !sentenceId || !activeEntryIds.has(sentenceId)) {
      return;
    }
    let set = byEntry.get(entryId);
    if (!set) {
      set = new Set();
      byEntry.set(entryId, set);
    }
    set.add(sentenceId);
  };

  if (Array.isArray(links)) {
    links.forEach(link => {
      if (link && !link.deletedAt) {
        addSentenceId(link.entryId, link.sentenceId);
      }
    });
  } else {
    activeEntries.forEach(entry => {
      (entry.sourceSentences || []).forEach(sentence => {
        if (sentence?.id) {
          addSentenceId(entry.id, sentence.id);
        }
      });
    });
  }

  activeEntries.forEach(entry => {
    if (entry.parentId) {
      addSentenceId(entry.id, entry.parentId);
    }
  });

  return byEntry;
}

/**
 * Resolves registered `items` linked to a daily entry being deleted, splitting
 * them into `removable` (exclusively backed by the entry/sentence being
 * deleted) and `shared` (still referenced by another active sentence, daily
 * entry, or remaining registered word).
 *
 * Works identically with raw storage records (`links` array provided) and UI
 * `getState()` snapshots (`links = null`, reading `entry.sourceSentences`).
 */
export function linkedRegisteredItemsForDailyEntry({
  entryId,
  entries = [],
  links = null,
  items = []
} = {}) {
  const targetId = text(entryId);
  if (!targetId) {
    return { removable: [], shared: [] };
  }

  const activeEntries = (entries || []).filter(entry => entry && !entry.deletedAt);
  const target = activeEntries.find(entry => entry.id === targetId);
  if (!target) {
    return { removable: [], shared: [] };
  }

  const activeEntryIds = new Set(activeEntries.map(entry => entry.id));
  const sentenceIdsByEntry = buildSentenceIdsByEntry(activeEntries, activeEntryIds, links);

  // Entries that deleteDailyEntry itself removes (target + its parentId children).
  const cascadeDeletedIds = new Set([targetId]);
  // Entries whose linked registered items are associated with target (also includes
  // shared children linked to this sentence via dailyEntryLinks).
  const associatedEntries = [target];
  if (target.kind === "sentence") {
    activeEntries.forEach(candidate => {
      if (candidate.id === targetId || candidate.kind === "sentence") {
        return;
      }
      const linkedSentenceIds = sentenceIdsByEntry.get(candidate.id);
      const isChild = candidate.parentId === targetId;
      const isLinked = Boolean(linkedSentenceIds && linkedSentenceIds.has(targetId));
      if (isChild) {
        cascadeDeletedIds.add(candidate.id);
      }
      if (isChild || isLinked) {
        associatedEntries.push(candidate);
      }
    });
  }

  const activeItems = (items || []).filter(item => item && !item.deletedAt && item.kind !== "source");
  const itemsByKindTitle = new Map();
  activeItems.forEach(item => {
    const key = `${item.kind}\0${item.title}`;
    let list = itemsByKindTitle.get(key);
    if (!list) {
      list = [];
      itemsByKindTitle.set(key, list);
    }
    list.push(item);
  });

  const entriesByKindTitle = new Map();
  activeEntries.forEach(entry => {
    const key = `${entry.kind}\0${entry.title}`;
    let list = entriesByKindTitle.get(key);
    if (!list) {
      list = [];
      entriesByKindTitle.set(key, list);
    }
    list.push(entry);
  });

  const removable = [];
  const shared = [];
  const seenItemIds = new Set();

  const seenKeys = new Set();
  associatedEntries.forEach(entry => {
    if (!entry.title) {
      return;
    }
    const key = `${entry.kind}\0${entry.title}`;
    if (seenKeys.has(key)) {
      return;
    }
    seenKeys.add(key);

    const matchedItems = itemsByKindTitle.get(key) || [];
    if (!matchedItems.length) {
      return;
    }

    const matchingEntries = entriesByKindTitle.get(key) || [];
    let isShared = false;
    if (entry.kind === "sentence") {
      isShared = matchingEntries.some(candidate => candidate.id !== targetId);
    } else {
      isShared = matchingEntries.some(candidate => {
        if (!cascadeDeletedIds.has(candidate.id)) {
          return true;
        }
        if (target.kind === "sentence") {
          const linkedSentences = sentenceIdsByEntry.get(candidate.id);
          if (linkedSentences) {
            for (const sid of linkedSentences) {
              if (sid !== targetId) {
                return true;
              }
            }
          }
        }
        return false;
      });
    }

    matchedItems.forEach(item => {
      if (seenItemIds.has(item.id)) {
        return;
      }
      seenItemIds.add(item.id);
      if (isShared) {
        shared.push(item);
      } else {
        removable.push(item);
      }
    });
  });

  // Include derived 한자 items created from the removable words (kanjiItemsFromWord
  // stamps `source = word.title`), protecting any kanji still used by a remaining word.
  const removableWords = removable.filter(item => item.kind === "word");
  if (removableWords.length) {
    const removableWordIds = new Set(removableWords.map(item => item.id));
    const removableWordTitles = new Set(removableWords.map(item => item.title).filter(Boolean));
    const remainingWords = activeItems.filter(item => item.kind === "word" && !removableWordIds.has(item.id));

    activeItems.forEach(item => {
      if (item.kind !== "kanji" || seenItemIds.has(item.id)) {
        return;
      }
      if (!removableWordTitles.has(item.source)) {
        return;
      }
      seenItemIds.add(item.id);
      const usedByRemaining = remainingWords.some(word => wordUsesKanjiChar(word, item.title));
      if (usedByRemaining) {
        shared.push(item);
      } else {
        removable.push(item);
      }
    });
  }

  const rank = item => {
    const idx = LINKED_ITEM_KIND_ORDER.indexOf(item.kind);
    return idx >= 0 ? idx : LINKED_ITEM_KIND_ORDER.length;
  };
  removable.sort((a, b) => rank(a) - rank(b));
  shared.sort((a, b) => rank(a) - rank(b));

  return { removable, shared };
}

/**
 * Formats a compact breakdown of linked registered items, e.g.
 * "단어 2 · 문법 1 · 한자 2 · 복습 문장 1".
 */
export function formatLinkedItemsSummary(items = []) {
  const counts = new Map();
  (items || []).forEach(item => {
    if (!item?.kind) {
      return;
    }
    counts.set(item.kind, (counts.get(item.kind) || 0) + 1);
  });
  return LINKED_ITEM_KIND_ORDER
    .filter(kind => counts.get(kind) > 0)
    .map(kind => `${LINKED_ITEM_KIND_LABELS[kind]} ${counts.get(kind)}`)
    .join(" · ");
}
