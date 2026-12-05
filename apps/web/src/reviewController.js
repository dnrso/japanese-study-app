import * as core from "@nihongo-study/core";
import { renderReviewPage, scheduledReviewOptions } from "@nihongo-study/ui";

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
// ids, save lock and 5s undo toast for interval updates.
export function createReviewController(ctx) {
  const invalidate = pages => (ctx.invalidatePages ? ctx.invalidatePages(pages) : ctx.renderAll());
  let reviewKindFilter = "";
  let reviewHideMeaning = loadReviewHideMeaning();
  let reviewRevealedIds = new Set();
  let reviewSaving = false;
  let reviewUndo = null;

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
    const queueIds = new Set(state.items.map(item => item.id));
    reviewRevealedIds = new Set([...reviewRevealedIds].filter(id => queueIds.has(id)));
    const checkbox = ctx.byId("reviewHideMeaning");
    if (checkbox) {
      checkbox.checked = reviewHideMeaning;
    }
    ctx.applyPagePatch(renderReviewPage({
      reviewItems: core.reviewItems(state.items, searchTerm, reviewKindFilter),
      kindFilter: reviewKindFilter,
      kindFilterOptions: core.REVIEW_KIND_FILTER_OPTIONS,
      kindCounts: counts,
      progress: core.reviewQueueProgress(state.items, searchTerm, state.selectedDate || undefined),
      scheduledReviewOptions,
      hideMeaning: reviewHideMeaning,
      revealedIds: reviewRevealedIds,
      helpers: ctx.renderHelpers()
    }));
  }

  function focusReviewRow(id) {
    const row = [...document.querySelectorAll("#reviewCards .review-row")].find(candidate => candidate.dataset.itemId === id);
    row?.querySelector("[data-review-value]")?.focus();
  }

  function showReviewToast(undo) {
    reviewUndo = undo;
    ctx.toast.show(`${undo.title} → ${undo.review}`, {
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

  // One click on an interval saves that single item through the same
  // store.completeReview call "선택 복습 완료" used (review, due date,
  // lastReviewedAt), then offers a 5s undo.
  async function saveReviewInterval(id, review, { fromKeyboard = false } = {}) {
    const item = ctx.getState().items.find(candidate => candidate.id === id);
    if (reviewSaving || !item || !scheduledReviewOptions.includes(review)) {
      return;
    }
    reviewSaving = true;
    try {
      const rows = [...document.querySelectorAll("#reviewCards .review-row")];
      const rowIndex = rows.findIndex(row => row.dataset.itemId === id);
      const snapshot = core.reviewSnapshot(item);
      ctx.setState(await ctx.store.completeReview([{ id, review }], ctx.getSelectedDate()));
      reviewRevealedIds.delete(id);
      showReviewToast({ id, title: item.title, review, snapshot });
      invalidate(REVIEW_MUTATION_PAGES);
      if (fromKeyboard) {
        // The saved row just left the list: keep keyboard triage going on
        // whichever row took its place.
        const next = document.querySelectorAll("#reviewCards .review-row")[rowIndex]
          || document.querySelector("#reviewCards .review-row:last-child");
        next?.querySelector("[data-review-value]")?.focus();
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
    reviewRevealedIds.add(id);
    renderReview();
    focusReviewRow(id);
  }

  function resetTransientState() {
    reviewRevealedIds = new Set();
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
  }

  return {
    getKindFilter: () => reviewKindFilter,
    hasUndo: () => Boolean(reviewUndo),
    renderReview,
    focusReviewRow,
    saveReviewInterval,
    undoReviewInterval,
    hideReviewToast,
    setReviewKindFilter,
    revealReviewItem,
    resetTransientState,
    bindEvents
  };
}
