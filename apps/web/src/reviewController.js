import * as core from "@nihongo-study/core";
import { renderReviewPage, reviewActionOptions, scheduledReviewOptions } from "@nihongo-study/ui";

const REVIEW_HIDE_MEANING_STORAGE_KEY = "nihongo-study.reviewHideMeaning";
const REVIEW_UNDO_MS = 5000;

function loadReviewHideMeaning(storage = globalThis.localStorage) {
  try {
    return storage?.getItem(REVIEW_HIDE_MEANING_STORAGE_KEY) !== "0";
  } catch {
    // localStorage unavailable - use the default (hidden).
    return true;
  }
}

function saveReviewHideMeaning(value, storage = globalThis.localStorage) {
  try {
    storage?.setItem(REVIEW_HIDE_MEANING_STORAGE_KEY, value ? "1" : "0");
  } catch {
    // Ignore write failures - the setting just won't survive a reload.
  }
}

const REVIEW_MUTATION_PAGES = ["home", "words", "grammar", "expressions", "kanji", "sentences", "quiz", "review"];

// Review queue controller: owns filter, hide-meaning preference, revealed row
// ids, deferred ("다시") ordering, active keyboard row, save lock and 5s undo
// toast for interval updates.
export function createReviewController(ctx) {
  const invalidate = pages => (ctx.invalidatePages ? ctx.invalidatePages(pages) : ctx.renderAll());
  let reviewKindFilter = "";
  let reviewHideMeaning = loadReviewHideMeaning();
  let reviewRevealedIds = new Set();
  let deferredOrder = [];
  let activeReviewId = "";
  let reviewSaving = false;
  let reviewUndo = null;

  function orderQueueItems(items) {
    if (!deferredOrder.length) {
      return items;
    }
    const deferredIndex = new Map(deferredOrder.map((id, index) => [id, index]));
    const normal = [];
    const deferred = [];
    items.forEach(item => {
      if (deferredIndex.has(item.id)) {
        deferred.push(item);
      } else {
        normal.push(item);
      }
    });
    deferred.sort((left, right) => deferredIndex.get(left.id) - deferredIndex.get(right.id));
    return [...normal, ...deferred];
  }

  function orderedVisibleItems() {
    const state = ctx.getState();
    const searchTerm = ctx.getSearchTerm();
    const items = orderQueueItems(core.reviewItems(state.items, searchTerm, reviewKindFilter));
    return reviewKindFilter
      ? items
      : core.groupReviewItemsByKind(items).flatMap(group => group.items);
  }

  function renderReview() {
    const state = ctx.getState();
    const searchTerm = ctx.getSearchTerm();
    const counts = core.reviewKindCounts(state.items, searchTerm);
    // A kind whose last row was just completed has no tab left to show: fall
    // back to 전체 instead of an empty list.
    reviewKindFilter = core.normalizeReviewKindFilter(reviewKindFilter);
    if (reviewKindFilter && !counts[reviewKindFilter]) {
      reviewKindFilter = "";
    }
    const queueIds = new Set(core.reviewItems(state.items).map(item => item.id));
    reviewRevealedIds = new Set([...reviewRevealedIds].filter(id => queueIds.has(id)));
    deferredOrder = deferredOrder.filter(id => queueIds.has(id));

    const queueItems = orderQueueItems(core.reviewItems(state.items, searchTerm, reviewKindFilter));
    const ordered = reviewKindFilter
      ? queueItems
      : core.groupReviewItemsByKind(queueItems).flatMap(group => group.items);
    if (!ordered.some(item => item.id === activeReviewId)) {
      activeReviewId = ordered[0]?.id || "";
    }

    const checkbox = ctx.byId("reviewHideMeaning");
    if (checkbox) {
      checkbox.checked = reviewHideMeaning;
    }
    ctx.applyPagePatch(renderReviewPage({
      reviewItems: queueItems,
      kindFilter: reviewKindFilter,
      kindFilterOptions: core.REVIEW_KIND_FILTER_OPTIONS,
      kindCounts: counts,
      progress: core.reviewQueueProgress(state.items, searchTerm, state.selectedDate || undefined),
      scheduledReviewOptions,
      hideMeaning: reviewHideMeaning,
      revealedIds: reviewRevealedIds,
      activeId: activeReviewId,
      helpers: ctx.renderHelpers()
    }));
  }

  function focusReviewRow(id, { focusButton = false } = {}) {
    if (typeof document === "undefined") {
      return;
    }
    const row = [...document.querySelectorAll("#reviewCards .review-row")].find(candidate => candidate.dataset.itemId === id);
    if (!row) {
      return;
    }
    if (focusButton) {
      row.querySelector("[data-review-value]")?.focus();
    } else {
      row.focus?.({ preventScroll: true });
      row.scrollIntoView?.({ block: "nearest" });
    }
  }

  function setActiveReviewId(id, { scroll = false } = {}) {
    if (!id || id === activeReviewId) {
      return;
    }
    activeReviewId = id;
    if (typeof document !== "undefined") {
      document.querySelectorAll("#reviewCards .review-row").forEach(row => {
        row.classList.toggle("is-active", row.dataset.itemId === activeReviewId);
      });
      if (scroll) {
        const activeRow = [...document.querySelectorAll("#reviewCards .review-row")].find(row => row.dataset.itemId === activeReviewId);
        activeRow?.scrollIntoView?.({ block: "nearest" });
      }
    }
  }

  function showReviewToast(undo) {
    reviewUndo = undo;
    const label = undo.review === "오늘" ? "다시 (오늘)" : undo.review;
    ctx.toast.show(`${undo.title} → ${label}`, {
      tone: "info",
      durationMs: REVIEW_UNDO_MS,
      actionLabel: "되돌리기",
      onAction: undoReviewInterval,
      onDismiss: ({ reason }) => {
        if (reason !== "action" && reviewUndo === undo) {
          reviewUndo = null;
        }
      }
    });
  }

  function hideReviewToast() {
    if (reviewUndo) {
      reviewUndo = null;
      ctx.toast.hide("manual");
    }
  }

  // Saves one review action:
  //  - "오늘" ("다시"): resets reviewStep and defers the card to the end of the
  //    current session via updateItemReview without touching lastReviewedAt.
  //  - "내일".."한달" / "마스터": completes the review via completeReview.
  // Both offer a 5s undo toast.
  async function saveReviewInterval(id, review, { fromKeyboard = false } = {}) {
    const item = ctx.getState().items.find(candidate => candidate.id === id);
    if (reviewSaving || !item || !reviewActionOptions.includes(review)) {
      return;
    }
    reviewSaving = true;
    try {
      const visibleBefore = orderedVisibleItems();
      const rowIndex = visibleBefore.findIndex(candidate => candidate.id === id);
      const snapshot = core.reviewSnapshot(item);
      const previousDeferred = [...deferredOrder];

      if (review === "오늘") {
        ctx.setState(await ctx.store.updateItemReview(id, "오늘", ctx.getSelectedDate()));
        deferredOrder = [...deferredOrder.filter(entryId => entryId !== id), id];
      } else {
        ctx.setState(await ctx.store.completeReview([{ id, review }], ctx.getSelectedDate()));
        deferredOrder = deferredOrder.filter(entryId => entryId !== id);
      }

      reviewRevealedIds.delete(id);
      const visibleAfter = orderedVisibleItems();
      const nextTarget = (rowIndex >= 0 ? visibleAfter[rowIndex] : null) || visibleAfter[visibleAfter.length - 1] || null;
      activeReviewId = nextTarget?.id || "";

      showReviewToast({ id, title: item.title, review, snapshot, previousDeferred });
      invalidate(REVIEW_MUTATION_PAGES);
      if (fromKeyboard && activeReviewId) {
        focusReviewRow(activeReviewId);
      }
    } finally {
      reviewSaving = false;
    }
  }

  async function undoReviewInterval() {
    const undo = reviewUndo;
    if (!undo || reviewSaving) {
      return;
    }
    reviewSaving = true;
    try {
      reviewUndo = null;
      ctx.toast.hide("action");
      ctx.setState(await ctx.store.restoreItemReview(undo.id, undo.snapshot, ctx.getSelectedDate()));
      if (Array.isArray(undo.previousDeferred)) {
        deferredOrder = [...undo.previousDeferred];
      }
      activeReviewId = undo.id;
      invalidate(REVIEW_MUTATION_PAGES);
      focusReviewRow(undo.id);
    } finally {
      reviewSaving = false;
    }
  }

  function setReviewKindFilter(kind) {
    reviewKindFilter = core.normalizeReviewKindFilter(kind);
    renderReview();
    document.querySelector(`[data-review-kind="${reviewKindFilter}"]`)?.focus();
  }

  function revealReviewItem(id) {
    activeReviewId = id;
    reviewRevealedIds.add(id);
    renderReview();
    focusReviewRow(id);
  }

  function toggleRevealReviewItem(id) {
    activeReviewId = id;
    if (reviewRevealedIds.has(id)) {
      reviewRevealedIds.delete(id);
    } else {
      reviewRevealedIds.add(id);
    }
    renderReview();
    focusReviewRow(id);
  }

  function handleReviewKeydown(event) {
    if (ctx.getCurrentPage?.() !== "review" || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) {
      return;
    }
    const target = event.target;
    if (target?.closest?.("input, textarea, select, [contenteditable='true']") || document.querySelector("dialog[open]")) {
      return;
    }
    const visible = orderedVisibleItems();
    if (!visible.length) {
      return;
    }
    const focusedRowId = target?.closest?.(".review-row")?.dataset?.itemId || "";
    let currentIndex = visible.findIndex(item => item.id === (focusedRowId || activeReviewId));
    if (currentIndex < 0) {
      currentIndex = 0;
    }
    const currentItem = visible[currentIndex];
    if (!currentItem) {
      return;
    }
    activeReviewId = currentItem.id;

    if (event.key === " " || event.code === "Space") {
      if (target?.closest?.("button, a")) {
        return;
      }
      event.preventDefault();
      if (reviewHideMeaning) {
        toggleRevealReviewItem(currentItem.id);
      } else {
        ctx.speak?.(currentItem.title);
      }
      return;
    }

    if (/^[1-7]$/.test(event.key) && !event.repeat) {
      const review = reviewActionOptions[Number(event.key) - 1];
      if (review) {
        event.preventDefault();
        void saveReviewInterval(currentItem.id, review, { fromKeyboard: true });
      }
      return;
    }

    if (event.key === "Enter" && !event.repeat && !target?.closest?.("button, a")) {
      event.preventDefault();
      if (reviewHideMeaning && !reviewRevealedIds.has(currentItem.id)) {
        revealReviewItem(currentItem.id);
      } else {
        const { recommendedReview } = core.reviewRecommendation(currentItem);
        void saveReviewInterval(currentItem.id, recommendedReview, { fromKeyboard: true });
      }
      return;
    }

    if ((event.key === "ArrowDown" || event.key === "j" || event.key === "J") && !target?.closest?.("button, a")) {
      const next = visible[Math.min(visible.length - 1, currentIndex + 1)];
      if (next && next.id !== activeReviewId) {
        event.preventDefault();
        setActiveReviewId(next.id, { scroll: true });
      }
      return;
    }

    if ((event.key === "ArrowUp" || event.key === "k" || event.key === "K") && !target?.closest?.("button, a")) {
      const prev = visible[Math.max(0, currentIndex - 1)];
      if (prev && prev.id !== activeReviewId) {
        event.preventDefault();
        setActiveReviewId(prev.id, { scroll: true });
      }
      return;
    }

    if ((event.key === "s" || event.key === "S") && !event.repeat) {
      event.preventDefault();
      ctx.speak?.(currentItem.title);
    }
  }

  function resetTransientState() {
    reviewRevealedIds = new Set();
    deferredOrder = [];
    activeReviewId = "";
    reviewUndo = null;
  }

  function bindEvents() {
    // Only the 복습 큐 needs re-rendering: the sidebar 복습 필요 count and the
    // home 복습 항목 stat intentionally stay whole-queue numbers.
    ctx.byId("reviewHideMeaning")?.addEventListener("change", event => {
      reviewHideMeaning = event.target.checked;
      saveReviewHideMeaning(reviewHideMeaning);
      renderReview();
    });
    document.addEventListener("keydown", handleReviewKeydown);
  }

  return {
    getKindFilter: () => reviewKindFilter,
    getActiveReviewId: () => activeReviewId,
    setActiveReviewId,
    hasUndo: () => Boolean(reviewUndo),
    renderReview,
    focusReviewRow,
    saveReviewInterval,
    undoReviewInterval,
    hideReviewToast,
    setReviewKindFilter,
    revealReviewItem,
    toggleRevealReviewItem,
    handleReviewKeydown,
    resetTransientState,
    bindEvents
  };
}
