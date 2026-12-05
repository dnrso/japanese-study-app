import * as core from "@nihongo-study/core";
import { paginate, paginationControls, renderSentencesPage } from "@nihongo-study/ui";
import { dateKey as toDateKey, todayKey } from "@nihongo-study/storage-core";

// Controller for 문장 노트 tab: status/period filters, search filtering across
// linked children, batch registration, and jumping from source sentence links.
export function createSentencesController(ctx) {
  let sentenceStatusFilter = "all";
  let sentencePeriodFilter = "all";

  function allDailyEntriesForSentences() {
    const state = ctx.getState();
    const entries = state.allDailyEntries || state.dailyEntries;
    const searchTerm = ctx.getSearchTerm();
    if (!searchTerm) {
      return entries;
    }
    return entries.filter(entry => {
      const children = ["word", "grammar", "expression", "kanji"]
        .flatMap(kind => ctx.linkedEntriesForAnySentence(kind, entry.id));
      return core.matchesSearchText(
        [entry, ...children].map(row => [row.title, row.reading, row.meaning].join(" ")).join(" "),
        searchTerm
      );
    });
  }

  function sentenceRegistrationTargets(entry) {
    const children = ["word", "grammar", "expression"].flatMap(kind => ctx.linkedEntriesForAnySentence(kind, entry.id));
    return [entry, ...children].filter(item => core.entryNeedsRegistration(item));
  }

  function sentenceMatchesPeriod(entry) {
    if (sentencePeriodFilter === "all") {
      return true;
    }
    const studyDate = entry.studyDate || "";
    const today = todayKey();
    if (sentencePeriodFilter === "month") {
      return studyDate.slice(0, 7) === today.slice(0, 7);
    }
    const weekStart = new Date(`${today}T00:00:00`);
    weekStart.setDate(weekStart.getDate() - 6);
    return studyDate >= toDateKey(weekStart) && studyDate <= today;
  }

  // 문장 노트 list: search-matched sentences, newest study date first (same-date
  // sentences keep their stored order), then the status/period filters.
  function sentenceNoteEntries() {
    const sentenceEntries = core.rootSentenceEntries(allDailyEntriesForSentences())
      .map((entry, index) => ({ entry, index }))
      .sort((left, right) => String(right.entry.studyDate || "").localeCompare(String(left.entry.studyDate || "")) || left.index - right.index)
      .map(({ entry }) => entry);
    const pending = new Set(sentenceEntries.filter(entry => sentenceRegistrationTargets(entry).length));
    const filtered = sentenceEntries.filter(entry =>
      sentenceMatchesPeriod(entry) &&
      (sentenceStatusFilter === "all" || (sentenceStatusFilter === "pending") === pending.has(entry))
    );
    return { sentenceEntries, pending, filtered };
  }

  function renderSentences() {
    const helpers = {
      ...ctx.renderHelpers(),
      linkedEntriesForSentence: ctx.linkedEntriesForAnySentence
    };
    const { sentenceEntries, pending, filtered } = sentenceNoteEntries();
    const paged = paginate(filtered, ctx.getPageIndex("sentences"), ctx.pageSizeFor("sentences"));
    ctx.setPageIndex("sentences", paged.page);
    ctx.applyPagePatch(renderSentencesPage({
      sentences: paged.pageItems,
      summary: {
        total: sentenceEntries.length,
        pending: filtered.filter(entry => pending.has(entry)).length,
        shown: filtered.length
      },
      helpers
    }));
    ctx.applyPagePatch({
      html: {
        sentencePagination: paginationControls({ page: paged.page, totalPages: paged.totalPages, pageName: "sentences" })
      }
    });
  }

  function setSentenceFilter(name, value) {
    if (name === "status") {
      sentenceStatusFilter = value;
    } else {
      sentencePeriodFilter = value;
    }
    document.querySelectorAll(`[data-sentence-${name}]`).forEach(button => {
      const active = button.dataset[name === "status" ? "sentenceStatus" : "sentencePeriod"] === value;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    ctx.resetPageIndex("sentences");
    ctx.markDirtyAndFlushIfActive("sentences");
  }

  async function registerVisibleSentences() {
    const targets = sentenceNoteEntries().filtered.flatMap(sentenceRegistrationTargets);
    if (!targets.length) {
      ctx.toast.show("등록할 문장이 없습니다.", { tone: "info" });
      return;
    }
    await ctx.registerEntries([...new Set(targets.map(entry => entry.id))]);
  }

  async function registerSentenceById(id) {
    const state = ctx.getState();
    const entry = (state.allDailyEntries || state.dailyEntries).find(candidate => candidate.id === id);
    if (entry) {
      await ctx.registerEntries(sentenceRegistrationTargets(entry).map(target => target.id), { quiet: true });
    }
  }

  // 원본 문장 링크: 문장 탭에서 해당 문장 카드를 펼쳐 보여 준다.
  function jumpToSentence(id, sourceDate) {
    ctx.setSearch("");
    if (sentenceStatusFilter !== "all") {
      setSentenceFilter("status", "all");
    }
    if (sentencePeriodFilter !== "all") {
      setSentenceFilter("period", "all");
    }
    const index = sentenceNoteEntries().filtered.findIndex(entry => entry.id === id);
    if (index < 0) {
      const targetDate = sourceDate || ctx.getSelectedDate();
      ctx.setSelectedDate(targetDate);
      ctx.setCalendarMonth(targetDate.slice(0, 7));
      ctx.markDirty("today");
      ctx.openPage("today");
      window.setTimeout(() => {
        ctx.byId(`daily-entry-${id}`)?.scrollIntoView({ block: "center" });
      }, 0);
      return;
    }
    ctx.setPageIndex("sentences", Math.floor(index / ctx.pageSizeFor("sentences")) + 1);
    ctx.markDirty("sentences");
    ctx.openPage("sentences");
    window.setTimeout(() => {
      const card = ctx.byId(`sentence-card-${id}`);
      if (!card) {
        return;
      }
      card.open = true;
      card.scrollIntoView({ block: "center" });
      card.classList.add("is-jump-target");
      window.setTimeout(() => card.classList.remove("is-jump-target"), 1600);
    }, 0);
  }

  function bindEvents() {
    ctx.byId("registerSentencesBtn")?.addEventListener("click", registerVisibleSentences);
    ctx.byId("sentenceHideMeaning")?.addEventListener("change", event => {
      ctx.byId("sentenceCards")?.classList.toggle("hide-meaning", event.target.checked);
    });
  }

  return {
    sentenceNoteEntries,
    sentenceRegistrationTargets,
    renderSentences,
    setSentenceFilter,
    registerVisibleSentences,
    registerSentenceById,
    jumpToSentence,
    bindEvents
  };
}
