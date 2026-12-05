import * as core from "@nihongo-study/core";
import {
  paginate,
  paginationControls,
  partOptions,
  renderWordsPage,
  reviewOptions,
  scriptOptions
} from "@nihongo-study/ui";

const WORD_FILTER_IDS = ["wordPartFilter", "wordScriptFilter", "wordReviewFilter", "wordSourceFilter"];

// Controller for 단어장 tab: part/script/review/source filters, weak-word
// toggle, column sorting, pagination and table rendering.
export function createWordsController(ctx) {
  let wordSort = { key: "", direction: "" };
  let weakOnly = false;

  function renderWordFilters() {
    ctx.renderSelectOptions("wordPartFilter", "전체 품사", partOptions);
    ctx.renderSelectOptions("wordScriptFilter", "전체 문자", scriptOptions);
    ctx.renderSelectOptions("wordReviewFilter", "전체 복습", reviewOptions);
  }

  function syncWeakToggle() {
    const count = core.weakItems(ctx.getState().items, "word").length;
    if (!count) {
      weakOnly = false;
    }
    const button = ctx.byId("wordWeakToggle");
    if (button) {
      button.textContent = `약한 단어 ${count}`;
      button.disabled = !count;
      button.setAttribute("aria-pressed", String(weakOnly));
      button.classList.toggle("active", weakOnly);
    }
    return count;
  }

  function renderWordSortHeaders() {
    document.querySelectorAll("[data-word-sort]").forEach(button => {
      const isActive = button.dataset.wordSort === wordSort.key;
      button.classList.toggle("active", isActive && Boolean(wordSort.direction));
      button.setAttribute("aria-sort", isActive && wordSort.direction ? (wordSort.direction === "asc" ? "ascending" : "descending") : "none");
    });
    document.querySelectorAll("[data-word-sort-indicator]").forEach(indicator => {
      const isActive = indicator.dataset.wordSortIndicator === wordSort.key;
      indicator.textContent = isActive && wordSort.direction === "asc" ? "▲" : isActive && wordSort.direction === "desc" ? "▼" : "↕";
    });
  }

  function renderWords() {
    const part = ctx.byId("wordPartFilter").value;
    const script = ctx.byId("wordScriptFilter").value;
    const review = ctx.byId("wordReviewFilter").value;
    const source = ctx.byId("wordSourceFilter").value;
    const words = ctx.items("word");
    syncWeakToggle();
    const rows = core.sortWords(words.filter(item => {
      const fromSentence = core.uniqueSourceSentences(item.sourceSentences).length > 0;
      return (!weakOnly || core.isWeakItem(item)) &&
        (!part || item.part === part) &&
        (!script || item.script === script) &&
        (!review || (item.review || "대기") === review) &&
        (!source || (source === "sentence") === fromSentence);
    }), wordSort);
    const paged = paginate(rows, ctx.getPageIndex("words"), ctx.pageSizeFor("words"));
    ctx.setPageIndex("words", paged.page);
    const filtering = weakOnly || WORD_FILTER_IDS.some(id => ctx.byId(id).value);
    const searchTerm = ctx.getSearchTerm();
    renderWordSortHeaders();
    ctx.applyPagePatch(renderWordsPage({
      rows: paged.pageItems,
      reviewOptions,
      emptyMessage: words.length
        ? "조건에 맞는 단어가 없습니다."
        : "아직 등록된 단어가 없습니다. 오늘 공부에서 문장을 등록하거나 + 단어 추가로 직접 넣어 보세요.",
      helpers: ctx.renderHelpers()
    }));
    ctx.applyPagePatch({
      text: {
        wordTotalCount: `${words.length}개`,
        wordFilterSummary: [
          filtering || searchTerm ? `${rows.length}개 표시` : "",
          wordSort.key || !rows.length ? "" : "최근 등록순"
        ].filter(Boolean).join(" · ")
      },
      hidden: {
        wordFilterResetBtn: !filtering
      },
      html: {
        wordsPagination: paginationControls({ page: paged.page, totalPages: paged.totalPages, pageName: "words" })
      }
    });
  }

  function clearFilterSelects() {
    WORD_FILTER_IDS.forEach(id => {
      const el = ctx.byId(id);
      if (el) {
        el.value = "";
      }
    });
  }

  function applySourceFilter(sourceValue) {
    clearFilterSelects();
    const sourceEl = ctx.byId("wordSourceFilter");
    if (sourceEl) {
      sourceEl.value = sourceValue;
    }
  }

  function toggleWeak() {
    weakOnly = !weakOnly;
    ctx.resetPageIndex("words");
    renderWords();
  }

  function cycleSort(key) {
    wordSort = core.nextWordSort(wordSort, key);
    ctx.resetPageIndex("words");
    renderWords();
  }

  function resetTransientState() {
    wordSort = { key: "", direction: "" };
  }

  function bindEvents() {
    WORD_FILTER_IDS.forEach(id => {
      ctx.byId(id)?.addEventListener("change", () => {
        ctx.resetPageIndex("words");
        renderWords();
      });
    });
    ctx.byId("wordFilterResetBtn")?.addEventListener("click", () => {
      weakOnly = false;
      clearFilterSelects();
      ctx.resetPageIndex("words");
      renderWords();
    });
  }

  return {
    renderWordFilters,
    renderWords,
    clearFilterSelects,
    applySourceFilter,
    toggleWeak,
    cycleSort,
    resetTransientState,
    bindEvents
  };
}
