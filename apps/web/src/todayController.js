import * as core from "@nihongo-study/core";
import { dateKey as toDateKey, todayKey } from "@nihongo-study/storage-core";
import {
  entryFormatHelp,
  kindLabels,
  manualEntryPlaceholders,
  renderCalendarPage,
  renderLearnedSectionsPage,
  renderTodayPage,
  sentenceEntryExample
} from "@nihongo-study/ui";
import { escapeHtml } from "./templates.js";

const AI_SENTENCE_ANALYSIS_PLACEHOLDER = "한국어 또는 일본어 문장을 입력하세요 *AI 문장 분석 사용";
const AI_SENTENCE_ANALYSIS_MAX_LENGTH = core.AI_ANALYSIS_LIMITS.maxChars;
const AI_SENTENCE_ANALYSIS_TOO_LONG_MESSAGE = "문장은 300자 이내로 입력해 주세요.";

const DAILY_MUTATION_PAGES = [
  "home",
  "today",
  "sentences",
  "words",
  "grammar",
  "expressions",
  "kanji",
  "quiz",
  "review",
  "notes",
  "stats"
];

// Controller for 오늘 공부 tab: study calendar, sentence/manual entry input,
// AI sentence analysis, registration, daily tasks and entry deletion.
export function createTodayController(ctx) {
  const invalidate = pages => (ctx.invalidatePages ? ctx.invalidatePages(pages) : ctx.renderAll());
  let calendarCollapsed = false;
  let entryMode = "sentence";
  let aiSentenceAnalysisInProgress = false;
  let aiSentenceAnalysisEnabled = false;
  let dailyEntryInputDefaultPlaceholder = "";

  function updateDailyEntryPlaceholder() {
    const input = ctx.byId("dailyEntryInput");
    if (!input) {
      return;
    }
    input.placeholder = aiSentenceAnalysisEnabled
      ? AI_SENTENCE_ANALYSIS_PLACEHOLDER
      : dailyEntryInputDefaultPlaceholder;
  }

  function updateDailyEntryMaxLength() {
    const input = ctx.byId("dailyEntryInput");
    if (!input) {
      return;
    }
    if (aiSentenceAnalysisEnabled) {
      input.maxLength = AI_SENTENCE_ANALYSIS_MAX_LENGTH;
    } else {
      input.removeAttribute("maxlength");
    }
  }

  function updateManualEntryPlaceholder() {
    if (entryMode !== "sentence") {
      const input = ctx.byId("manualEntryInput");
      if (input) {
        input.placeholder = manualEntryPlaceholders[entryMode];
      }
    }
  }

  function activeEntryInput() {
    return ctx.byId(entryMode === "sentence" ? "dailyEntryInput" : "manualEntryInput");
  }

  function setAiSentenceAnalysisBusy(busy) {
    aiSentenceAnalysisInProgress = busy;
    const addButton = ctx.byId("addDailyEntryBtn");
    const checkbox = ctx.byId("aiSentenceAnalysisCheckbox");
    if (addButton) {
      addButton.disabled = busy;
      addButton.textContent = busy ? "분석 중" : "문장 추가";
    }
    if (checkbox) {
      checkbox.disabled = busy;
    }
  }

  function setAiSentenceAnalysisStatus(message) {
    const element = ctx.byId("aiSentenceAnalysisStatus");
    if (element) {
      element.textContent = message;
    }
  }

  function aiAnalysisLimitsMessage() {
    const { perMinute, perDay, maxChars } = core.AI_ANALYSIS_LIMITS;
    return `AI 문장 분석 사용 중 — 제한: 분당 ${perMinute}회 · 하루 ${perDay}회 · 최대 ${maxChars}자`;
  }

  // 오늘 공부 input tabs: 문장 uses the structured sentence box (+ AI analysis);
  // 단어/문법/표현 share the single-item box.
  function setEntryMode(mode) {
    entryMode = mode;
    const manual = mode !== "sentence";
    document.querySelectorAll("[data-entry-mode]").forEach(tab => {
      const active = tab.dataset.entryMode === mode;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
    });
    ctx.byId("sentenceEntryFields").hidden = manual;
    ctx.byId("manualEntryFields").hidden = !manual;
    ctx.byId("addDailyEntryBtn").hidden = manual;
    ctx.byId("addManualEntryBtn").hidden = !manual;
    ctx.byId("addManualEntryBtn").textContent = `${kindLabels[mode] || "항목"} 추가`;
    ctx.byId("aiSentenceAnalysisStatus").hidden = manual;
    updateManualEntryPlaceholder();
    ctx.byId("entryFormatHelp").innerHTML = entryFormatHelp(mode, { escapeHtml });
    activeEntryInput().focus();
  }

  function applyCalendarCollapsedState() {
    const panel = ctx.byId("today-calendar");
    const toggleBtn = ctx.byId("calendarToggleBtn");
    if (!panel || !toggleBtn) {
      return;
    }
    panel.classList.toggle("calendar-collapsed", calendarCollapsed);
    toggleBtn.setAttribute("aria-expanded", String(!calendarCollapsed));
  }

  function toggleCalendarCollapsed() {
    calendarCollapsed = !calendarCollapsed;
    applyCalendarCollapsedState();
  }

  function renderCalendar() {
    const state = ctx.getState();
    ctx.applyPagePatch(renderCalendarPage({
      calendarMonth: ctx.getCalendarMonth(),
      selectedDate: ctx.getSelectedDate(),
      todayDate: todayKey(),
      studyDays: state.studyDays,
      toDateKey,
      unregisteredDates: core.unregisteredStudyDates(state.allDailyEntries || state.dailyEntries)
    }));
    applyCalendarCollapsedState();
  }

  function moveCalendarMonth(offset) {
    const [year, month] = ctx.getCalendarMonth().split("-").map(Number);
    const next = new Date(year, month - 1 + offset, 1);
    ctx.setCalendarMonth(toDateKey(next).slice(0, 7));
    renderCalendar();
  }

  function renderToday() {
    updateManualEntryPlaceholder();
    const entries = ctx.dailyEntriesForSelectedDate();
    ctx.applyPagePatch(renderTodayPage({
      selectedDate: ctx.getSelectedDate(),
      sentenceEntries: core.rootSentenceEntries(entries),
      unregisteredCount: entries.filter(entry => core.entryNeedsRegistration(entry)).length,
      helpers: {
        ...ctx.renderHelpers({ marks: false }),
        entryToCandidate: core.dailyEntryToCandidate,
        linkedEntriesForSentence: ctx.linkedEntriesForSentence
      }
    }));
  }

  function renderLearnedSections() {
    ctx.applyPagePatch(renderLearnedSectionsPage({
      entriesByKind: {
        word: ctx.dailyEntriesByKind("word"),
        grammar: ctx.dailyEntriesByKind("grammar"),
        expression: ctx.dailyEntriesByKind("expression")
      },
      helpers: ctx.renderHelpers({ marks: false })
    }));
  }

  function addTask() {
    ctx.taskModal.open({
      onSave: async ({ title, tag, note }) => {
        ctx.setState(await ctx.store.addTask({
          id: ctx.nextId("task"),
          title,
          note,
          tag,
          done: false,
          studyDate: ctx.getSelectedDate()
        }));
        invalidate(["home"]);
        ctx.toast.show(`'${title}' 할 일을 추가했습니다.`, { tone: "success" });
      }
    });
  }

  function editTask(id) {
    const task = ctx.getState().tasks.find(candidate => candidate.id === id);
    if (!task) {
      return;
    }
    ctx.taskModal.open({
      task,
      onSave: async ({ title, tag, note }) => {
        ctx.setState(await ctx.store.updateTask(task.id, { title, tag, note }, ctx.getSelectedDate()));
        invalidate(["home"]);
        ctx.toast.show(`'${title}' 할 일을 수정했습니다.`, { tone: "success" });
      },
      onDelete: target => deleteTask(target.id)
    });
  }

  async function deleteTask(id) {
    const task = ctx.getState().tasks.find(candidate => candidate.id === id);
    if (!task) {
      return false;
    }
    ctx.setState(await ctx.store.deleteTask(task.id, ctx.getSelectedDate()));
    invalidate(["home"]);
    ctx.showDeleteUndoToast({
      kind: "task",
      label: task.title,
      onUndo: async () => {
        ctx.setState(await ctx.store.restoreTask(task.id, ctx.getSelectedDate()));
        invalidate(["home"]);
      }
    });
    return true;
  }

  async function toggleTask(id) {
    const task = ctx.getState().tasks.find(candidate => candidate.id === id);
    if (!task) {
      return;
    }
    ctx.setState(await ctx.store.updateTaskDone(task.id, !task.done, ctx.getSelectedDate()));
    invalidate(["home"]);
  }

  async function addDailyEntryFromInput() {
    if (aiSentenceAnalysisInProgress) {
      return;
    }
    const input = ctx.byId("dailyEntryInput");
    const rawInput = input.value.trim();
    if (!rawInput) {
      input.focus();
      return;
    }

    let rawText = rawInput;
    if (!aiSentenceAnalysisEnabled && core.looksLikeSentenceBlockAttempt(rawInput)) {
      const diagnosis = core.diagnoseSentenceBlockStructure(rawInput);
      if (!diagnosis.valid) {
        setAiSentenceAnalysisStatus(`문장 형식이 올바르지 않습니다. 누락: ${diagnosis.missing.join(", ")}`);
        return;
      }
    }
    if (aiSentenceAnalysisEnabled) {
      if (!ctx.getAccountSession()) {
        setAiSentenceAnalysisStatus("로그인 유저만 사용 가능합니다. (설정탭)");
        return;
      }
      if (rawInput.length > AI_SENTENCE_ANALYSIS_MAX_LENGTH) {
        setAiSentenceAnalysisStatus(AI_SENTENCE_ANALYSIS_TOO_LONG_MESSAGE);
        return;
      }

      setAiSentenceAnalysisBusy(true);
      setAiSentenceAnalysisStatus("AI 문장 분석 중입니다.");
      try {
        const invokeResult = await ctx.sync.invokeFunction("analyze-sentence", { sentence: rawInput });
        if (invokeResult.skipped) {
          const message = invokeResult.reason === "no-session"
            ? "로그인 유저만 사용 가능합니다."
            : invokeResult.reason === "disabled"
              ? "Supabase 환경변수가 설정되지 않았습니다."
              : `AI 분석 요청이 실패했습니다: ${invokeResult.error?.message || invokeResult.reason}`;
          setAiSentenceAnalysisStatus(message);
          return;
        }

        const result = invokeResult.data;
        if (!result?.ok) {
          const reasonMessages = {
            "too-long": AI_SENTENCE_ANALYSIS_TOO_LONG_MESSAGE,
            "rate-limited-minute": "AI 분석은 1분에 한 번만 사용할 수 있습니다. 잠시 후 다시 시도해 주세요.",
            "rate-limited-daily": "오늘의 AI 분석 사용량(100회)을 모두 사용했습니다."
          };
          setAiSentenceAnalysisStatus(result?.message || reasonMessages[result?.reason] || "AI 분석 요청이 실패했습니다.");
          return;
        }
        if (!core.hasValidSentenceBlockStructure(result.rawText)) {
          setAiSentenceAnalysisStatus("AI 분석 결과가 올바른 형식이 아닙니다. 다시 시도해 주세요.");
          return;
        }
        rawText = result.rawText;
        setAiSentenceAnalysisStatus("AI 분석 결과를 문장 카드에 추가했습니다.");
      } catch (error) {
        const message = error.message || String(error);
        setAiSentenceAnalysisStatus(`AI 분석 요청이 실패했습니다: ${message}`);
        return;
      } finally {
        setAiSentenceAnalysisBusy(false);
      }
    }

    const selectedDate = ctx.getSelectedDate();
    const blockCount = Math.max(1, core.splitSentenceBlocks(rawText).length);
    let nextState = await ctx.store.addDailyEntry({
      studyDate: selectedDate,
      kind: "sentence",
      rawText
    });
    nextState = await ctx.store.saveStudyLog({
      studyDate: selectedDate,
      minutes: Math.min(90, Number(nextState.studyLog.minutes || 0) + 10 * blockCount),
      summary: nextState.studyLog.summary || "오늘 추가한 문장을 복습하세요.",
      note: nextState.studyLog.note || ""
    });
    ctx.setState(nextState);
    input.value = "";
    if (!aiSentenceAnalysisEnabled) {
      setAiSentenceAnalysisStatus("");
    }
    if (blockCount > 1) {
      ctx.toast.show(`${blockCount}개 문장을 저장했습니다.`, { tone: "success" });
    }
    invalidate(DAILY_MUTATION_PAGES);
  }

  async function addManualEntryFromInput() {
    const input = ctx.byId("manualEntryInput");
    const rawText = input.value.trim();
    const kind = entryMode;
    if (!rawText) {
      input.focus();
      return;
    }
    ctx.setState(await ctx.store.addDailyEntry({
      studyDate: ctx.getSelectedDate(),
      kind,
      rawText
    }));
    input.value = "";
    invalidate(DAILY_MUTATION_PAGES);
  }

  // A single row's 등록 button only speaks up when something went wrong; the
  // row's own check mark is the success feedback.
  async function registerEntries(ids, { quiet = false } = {}) {
    const response = await ctx.store.registerDailyEntries(ids, ctx.getSelectedDate());
    ctx.setState(response.state);
    const registered = response.result.registered || [];
    const linked = response.result.linked || [];
    const duplicates = response.result.duplicates || [];
    const errors = response.result.errors || [];
    if (!quiet || duplicates.length || errors.length) {
      const message = [
        registered.length ? `등록 ${registered.length}개` : "",
        linked.length ? `원본 문장 추가 ${linked.length}개` : "",
        duplicates.length ? `중복 ${duplicates.length}개` : "",
        errors.length ? `오류: ${errors.join(", ")}` : ""
      ].filter(Boolean).join("\n") || "등록된 항목이 없습니다.";
      const tone = errors.length ? "error" : registered.length || linked.length ? "success" : "info";
      ctx.toast.show(message, { tone });
    }
    invalidate(DAILY_MUTATION_PAGES);
  }

  async function registerLearnedEntries() {
    // Sentences are registerable too (they become 문장 items), so the
    // button collects unregistered entries of every kind, not just the
    // word/grammar/expression children.
    const targets = ctx.dailyEntriesForSelectedDate().filter(entry => core.entryNeedsRegistration(entry));
    if (!targets.length) {
      ctx.toast.show("등록할 문장, 새 단어, 새 문법, 새 표현이 없습니다.", { tone: "info" });
      return;
    }
    await registerEntries(targets.map(entry => entry.id));
  }

  function editDailyEntry(id) {
    const state = ctx.getState();
    const entry = (state.allDailyEntries || state.dailyEntries).find(candidate => candidate.id === id);
    if (!entry || !ctx.sentenceModal) {
      return;
    }
    ctx.sentenceModal.open({
      entry,
      onSave: async ({ title, reading, meaning }) => {
        ctx.setState(await ctx.store.updateDailyEntry(entry.id, { title, reading, meaning }, ctx.getSelectedDate()));
        invalidate(DAILY_MUTATION_PAGES);
        ctx.toast.show("문장을 수정했습니다.", { tone: "success" });
      }
    });
  }

  function formatPreviewTitles(items, limit = 6) {
    const titles = items.map(item => String(item.title || "").trim()).filter(Boolean);
    if (!titles.length) {
      return "";
    }
    if (titles.length <= limit) {
      return titles.join(", ");
    }
    return `${titles.slice(0, limit).join(", ")} 외 ${titles.length - limit}개`;
  }

  async function deleteDailyEntry(id) {
    const state = ctx.getState();
    const entries = state.allDailyEntries || state.dailyEntries || [];
    const entry = entries.find(candidate => candidate.id === id);
    if (!entry) {
      return;
    }
    const { removable, shared } = core.linkedRegisteredItemsForDailyEntry({
      entryId: id,
      entries,
      items: state.items || []
    });

    let deleteLinkedItems = false;
    if (removable.length > 0 && typeof ctx.confirmModal?.confirmWithOption === "function") {
      const rawTitle = String(entry.title || "").replace(/\s+/g, " ").trim();
      const shortTitle = rawTitle.length > 36 ? `${rawTitle.slice(0, 36).trimEnd()}…` : rawTitle;
      const unit = entry.kind === "sentence" ? "문장" : "기록";
      const summary = core.formatLinkedItemsSummary(removable);
      const preview = formatPreviewTitles(removable);
      const sharedPreview = formatPreviewTitles(shared, 4);
      const { confirmed, checked } = await ctx.confirmModal.confirmWithOption({
        title: `${unit} 삭제`,
        message: shortTitle
          ? `'${shortTitle}' ${unit}을 삭제할까요?\n기본으로 이 ${unit}만 삭제되며, 아래 옵션을 선택하면 연결된 등록 항목도 함께 삭제됩니다.`
          : `이 ${unit}을 삭제할까요?\n기본으로 이 ${unit}만 삭제되며, 아래 옵션을 선택하면 연결된 등록 항목도 함께 삭제됩니다.`,
        optionLabel: `연결된 등록 항목도 함께 삭제 (${summary})`,
        optionDetail: preview ? `삭제 대상: ${preview}` : "",
        optionHint: shared.length
          ? `다른 문장이나 단어에서도 사용 중인 ${shared.length}개 항목(${sharedPreview})은 유지됩니다.`
          : "",
        defaultChecked: false,
        confirmLabel: "삭제",
        cancelLabel: "취소",
        tone: "danger"
      });
      if (!confirmed) {
        return;
      }
      deleteLinkedItems = checked;
    }

    const selectedDate = ctx.getSelectedDate();
    ctx.setState(
      deleteLinkedItems
        ? await ctx.store.deleteDailyEntry(id, selectedDate, { deleteLinkedItems: true })
        : await ctx.store.deleteDailyEntry(id, selectedDate)
    );
    invalidate(DAILY_MUTATION_PAGES);
    const shortToastTitle = String(entry.title || "").replace(/\s+/g, " ").trim();
    const truncated = shortToastTitle.length > 24 ? `${shortToastTitle.slice(0, 24).trimEnd()}…` : shortToastTitle;
    ctx.showDeleteUndoToast({
      kind: "dailyEntry",
      label: entry.title,
      ...(deleteLinkedItems
        ? {
            message: truncated
              ? `'${truncated}' 기록과 연결된 등록 항목 ${removable.length}개를 삭제했습니다.`
              : `기록과 연결된 등록 항목 ${removable.length}개를 삭제했습니다.`
          }
        : {}),
      onUndo: async () => {
        ctx.setState(await ctx.store.restoreDailyEntry(id, ctx.getSelectedDate()));
        invalidate(DAILY_MUTATION_PAGES);
      }
    });
  }

  function bindEvents() {
    dailyEntryInputDefaultPlaceholder = ctx.byId("dailyEntryInput")?.placeholder || "";

    ctx.byId("addTaskBtn")?.addEventListener("click", addTask);
    ctx.byId("prevMonthBtn")?.addEventListener("click", () => moveCalendarMonth(-1));
    ctx.byId("nextMonthBtn")?.addEventListener("click", () => moveCalendarMonth(1));
    ctx.byId("calendarToggleBtn")?.addEventListener("click", toggleCalendarCollapsed);
    ctx.byId("todayBtn")?.addEventListener("click", async () => {
      const today = todayKey();
      ctx.setSelectedDate(today);
      ctx.setCalendarMonth(today.slice(0, 7));
      await ctx.refreshState();
    });

    ctx.byId("addDailyEntryBtn")?.addEventListener("click", addDailyEntryFromInput);
    ctx.byId("aiSentenceAnalysisCheckbox")?.addEventListener("click", event => {
      if (event.target.checked && !ctx.getAccountSession()) {
        event.preventDefault();
        event.target.checked = false;
        setAiSentenceAnalysisStatus("로그인 유저만 사용 가능합니다.");
      }
    });
    ctx.byId("aiSentenceAnalysisCheckbox")?.addEventListener("change", event => {
      aiSentenceAnalysisEnabled = event.target.checked;
      updateDailyEntryPlaceholder();
      updateDailyEntryMaxLength();
      setAiSentenceAnalysisStatus(aiSentenceAnalysisEnabled && ctx.getAccountSession() ? aiAnalysisLimitsMessage() : "");
    });
    ctx.byId("addManualEntryBtn")?.addEventListener("click", addManualEntryFromInput);
    ctx.byId("registerLearnedBtn")?.addEventListener("click", registerLearnedEntries);

    const helpEl = ctx.byId("entryFormatHelp");
    if (helpEl) {
      helpEl.innerHTML = entryFormatHelp(entryMode, { escapeHtml });
      helpEl.addEventListener("click", event => {
        if (!event.target.closest("#insertEntryExampleBtn")) {
          return;
        }
        const input = activeEntryInput();
        input.value = entryMode === "sentence" ? sentenceEntryExample : manualEntryPlaceholders[entryMode];
        input.focus();
      });
    }
    document.querySelectorAll("[data-entry-mode]").forEach(tab => {
      tab.addEventListener("click", () => setEntryMode(tab.dataset.entryMode));
    });
    ctx.byId("entryHelpToggle")?.addEventListener("click", event => {
      const expanded = event.currentTarget.getAttribute("aria-expanded") !== "true";
      event.currentTarget.setAttribute("aria-expanded", String(expanded));
      ctx.byId("entryFormatHelp").hidden = !expanded;
    });
    ["dailyEntryInput", "manualEntryInput"].forEach(id => {
      ctx.byId(id)?.addEventListener("keydown", event => {
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          if (entryMode === "sentence") {
            addDailyEntryFromInput();
          } else {
            addManualEntryFromInput();
          }
        }
      });
    });
  }

  return {
    getEntryMode: () => entryMode,
    getAiSentenceAnalysisEnabled: () => aiSentenceAnalysisEnabled,
    setAiSentenceAnalysisEnabled: enabled => { aiSentenceAnalysisEnabled = Boolean(enabled); },
    updateDailyEntryPlaceholder,
    updateDailyEntryMaxLength,
    updateManualEntryPlaceholder,
    activeEntryInput,
    setEntryMode,
    renderToday,
    renderCalendar,
    applyCalendarCollapsedState,
    toggleCalendarCollapsed,
    moveCalendarMonth,
    renderLearnedSections,
    addTask,
    editTask,
    deleteTask,
    toggleTask,
    addDailyEntryFromInput,
    addManualEntryFromInput,
    registerLearnedEntries,
    registerEntries,
    editDailyEntry,
    deleteDailyEntry,
    bindEvents
  };
}
