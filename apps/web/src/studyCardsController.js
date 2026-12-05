import * as core from "@nihongo-study/core";
import {
  paginate,
  paginationControls,
  renderKanjiPage,
  renderSourcesPage,
  renderStudyCardsPage,
  reviewOptions
} from "@nihongo-study/ui";

const CARD_KINDS = ["grammar", "expression"];
const CARD_TARGETS = { grammar: "grammarCards", expression: "expressionCards" };
const CARD_LABELS = { grammar: "문법", expression: "표현", kanji: "한자" };
const KANJI_FILTER_IDS = ["kanjiReviewFilter", "kanjiMeaningFilter"];

function segmentedGroup(kind, filter, options, selected) {
  return options.map(([value, label, count]) => {
    const active = selected === value;
    const empty = count === 0 && !active;
    return `<button class="segmented-btn ${active ? "active" : ""} ${empty ? "is-empty" : ""}" type="button" data-card-kind="${kind}" data-card-filter="${filter}" data-card-value="${value}" aria-pressed="${active}">${label}${count === undefined ? "" : ` <span class="count">${count}</span>`}</button>`;
  }).join("");
}

// Word items that use `kanjiItem`, newest first (state.items is kept newest
// first): the word's `kanji` field names the character, falling back to the
// word title itself.
export function wordsUsingKanji(kanjiItem, words) {
  const char = kanjiItem?.title;
  if (!char) {
    return [];
  }
  return words.filter(word => String(word.kanji || "").includes(char) || String(word.title || "").includes(char));
}

// Controller for 문법, 표현, 한자, 자료 tabs.
export function createStudyCardsController(ctx) {
  const cardFilters = {
    grammar: { review: "", source: "" },
    expression: { review: "", source: "" }
  };
  const cardSort = { grammar: "recent", expression: "recent" };
  let weakOnlyKanji = false;

  function renderSources() {
    ctx.applyPagePatch(renderSourcesPage({
      sources: ctx.items("source"),
      helpers: ctx.renderHelpers()
    }));
  }

  function renderCards(kind, targetId = CARD_TARGETS[kind]) {
    const { review, source } = cardFilters[kind];
    const filtering = Boolean(review || source);
    const visible = ctx.items(kind);
    const counts = core.studyCardFilterCounts(visible);
    const rows = core.sortStudyCards(
      visible.filter(item => core.matchesStudyCardFilters(item, { review, source })),
      cardSort[kind]
    );
    const paged = paginate(rows, ctx.getPageIndex(kind), ctx.pageSizeFor(kind));
    ctx.setPageIndex(kind, paged.page);
    const total = core.itemsByKind(ctx.getState().items, kind).length;
    const searchTerm = ctx.getSearchTerm();
    ctx.applyPagePatch(renderStudyCardsPage({
      targetId,
      list: paged.pageItems,
      reviewOptions,
      emptyMessage: total
        ? `조건에 맞는 ${CARD_LABELS[kind]}이 없습니다.`
        : kind === "grammar"
          ? "아직 등록된 문법이 없습니다. 오늘 공부에서 문장과 함께 등록하거나 + 문법 추가로 직접 넣어 보세요."
          : "아직 등록된 표현이 없습니다. 오늘 공부에서 문장과 함께 등록하거나 + 표현 추가로 직접 넣어 보세요.",
      helpers: ctx.renderHelpers()
    }));
    ctx.applyPagePatch({
      text: {
        [`${kind}TotalCount`]: `${total}개`,
        [`${kind}FilterSummary`]: filtering || searchTerm ? `${rows.length}개 표시` : ""
      },
      html: {
        [`${kind}ReviewTabs`]: segmentedGroup(kind, "review", [
          ["", "전체", counts.review.all],
          ["due", "복습 필요", counts.review.due],
          ["scheduled", "예정", counts.review.scheduled]
        ], review),
        [`${kind}SourceTabs`]: segmentedGroup(kind, "source", [
          ["", "전체", undefined],
          ["sentence", "문장", counts.source.sentence],
          ["manual", "직접 추가", counts.source.manual]
        ], source),
        [`${kind}Pagination`]: paginationControls({ page: paged.page, totalPages: paged.totalPages, pageName: kind })
      }
    });
    const sortSelect = ctx.byId(`${kind}Sort`);
    if (sortSelect && sortSelect.value !== cardSort[kind]) {
      sortSelect.value = cardSort[kind];
    }
  }

  function setCardFilter(kind, filter, value) {
    if (!cardFilters[kind]) {
      return;
    }
    cardFilters[kind][filter] = value;
    ctx.resetPageIndex(kind);
    renderCards(kind, CARD_TARGETS[kind]);
    document.querySelector(`[data-card-kind="${kind}"][data-card-filter="${filter}"][data-card-value="${value}"]`)?.focus();
  }

  function renderKanjiFilters() {
    ctx.renderSelectOptions("kanjiReviewFilter", "전체 복습 상태", reviewOptions);
  }

  function syncKanjiWeakToggle() {
    const count = core.weakItems(ctx.getState().items, "kanji").length;
    if (!count) {
      weakOnlyKanji = false;
    }
    const button = ctx.byId("kanjiWeakToggle");
    if (button) {
      button.textContent = `약한 한자 ${count}`;
      button.disabled = !count;
      button.setAttribute("aria-pressed", String(weakOnlyKanji));
      button.classList.toggle("active", weakOnlyKanji);
    }
    return count;
  }

  function renderKanji() {
    const review = ctx.byId("kanjiReviewFilter").value;
    const meaningFilter = ctx.byId("kanjiMeaningFilter").value;
    const filtering = Boolean(review || meaningFilter || weakOnlyKanji);
    const stateItems = ctx.getState().items;
    const words = core.itemsByKind(stateItems, "word");
    const total = core.itemsByKind(stateItems, "kanji").length;
    syncKanjiWeakToggle();
    const rows = ctx.items("kanji").filter(item =>
      (!weakOnlyKanji || core.isWeakItem(item)) &&
      (!review || (item.review || "대기") === review) &&
      (!meaningFilter || (meaningFilter === "empty") === !String(item.meaning || "").trim()));
    const paged = paginate(rows, ctx.getPageIndex("kanji"), ctx.pageSizeFor("kanji"));
    ctx.setPageIndex("kanji", paged.page);
    const searchTerm = ctx.getSearchTerm();
    ctx.applyPagePatch(renderKanjiPage({
      kanji: paged.pageItems,
      reviewOptions,
      wordsFor: item => wordsUsingKanji(item, words),
      wordLimit: ctx.getKanjiWordLimit(),
      emptyMessage: total
        ? "조건에 맞는 한자가 없습니다."
        : "아직 등록된 한자가 없습니다. 오늘 공부에서 단어에 한자=雨(비 우)를 적어 등록하면 자동으로 모이고, + 한자 추가로 직접 넣을 수도 있습니다.",
      helpers: ctx.renderHelpers()
    }));
    ctx.applyPagePatch({
      text: {
        kanjiTotalCount: `${total}개`,
        kanjiFilterSummary: [
          filtering || searchTerm ? `${rows.length}개 표시` : "",
          rows.length ? "최근 등록순" : ""
        ].filter(Boolean).join(" · ")
      },
      hidden: {
        kanjiFilterResetBtn: !filtering
      },
      html: {
        kanjiPagination: paginationControls({ page: paged.page, totalPages: paged.totalPages, pageName: "kanji" })
      }
    });
  }

  function toggleKanjiWeak() {
    weakOnlyKanji = !weakOnlyKanji;
    ctx.resetPageIndex("kanji");
    renderKanji();
  }

  function bindEvents() {
    CARD_KINDS.forEach(kind => {
      ctx.byId(`${kind}Sort`)?.addEventListener("change", event => {
        cardSort[kind] = core.normalizeStudyCardSort(event.target.value);
        ctx.resetPageIndex(kind);
        renderCards(kind, CARD_TARGETS[kind]);
      });
    });
    KANJI_FILTER_IDS.forEach(id => {
      ctx.byId(id)?.addEventListener("change", () => {
        ctx.resetPageIndex("kanji");
        renderKanji();
      });
    });
    ctx.byId("kanjiFilterResetBtn")?.addEventListener("click", () => {
      weakOnlyKanji = false;
      KANJI_FILTER_IDS.forEach(id => {
        const el = ctx.byId(id);
        if (el) {
          el.value = "";
        }
      });
      ctx.resetPageIndex("kanji");
      renderKanji();
    });
  }

  return {
    renderSources,
    renderCards,
    setCardFilter,
    renderKanjiFilters,
    renderKanji,
    toggleKanjiWeak,
    bindEvents
  };
}
