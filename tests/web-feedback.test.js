import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { kindLabels, safeSourceUrl } from "@nihongo-study/ui";
import { escapeHtml, renderAppShell } from "../apps/web/src/templates.js";
import {
  createConfirmDialog,
  createItemDialog,
  createSentenceDialog,
  createTaskDialog,
  createToastController,
  formatDeleteUndoMessage,
  itemFormFields,
  validateAndNormalizeItemInput,
  validateAndNormalizeSentenceInput,
  validateAndNormalizeTaskInput
} from "../apps/web/src/feedback.js";

function createFakeElement(tagName = "div", initial = {}) {
  const listeners = new Map();
  const attributes = new Map();
  const element = {
    tagName: tagName.toUpperCase(),
    hidden: false,
    disabled: false,
    className: "",
    textContent: "",
    innerHTML: "",
    value: "",
    returnValue: "",
    open: false,
    dataset: {},
    elements: [],
    focused: false,
    ...initial,
    addEventListener(type, handler) {
      if (!listeners.has(type)) {
        listeners.set(type, []);
      }
      listeners.get(type).push(handler);
    },
    dispatchEvent(event) {
      const evt = {
        type: event.type,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        ...event
      };
      for (const handler of listeners.get(evt.type) || []) {
        handler(evt);
      }
      return evt;
    },
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    removeAttribute(name) {
      attributes.delete(name);
    },
    focus() {
      element.focused = true;
    },
    showModal() {
      element.open = true;
    },
    close(returnValue = "") {
      element.open = false;
      if (returnValue !== undefined) {
        element.returnValue = String(returnValue);
      }
      element.dispatchEvent({ type: "close" });
    },
    click() {
      element.dispatchEvent({ type: "click" });
    },
    querySelector(selector) {
      if (selector === '[type="submit"]') {
        return element.submitBtn || null;
      }
      return null;
    }
  };
  return element;
}

describe("feedback pure helpers and validation", () => {
  it("formats concise delete undo messages across kinds", () => {
    expect(formatDeleteUndoMessage("item", "傘")).toBe("'傘' 항목을 삭제했습니다.");
    expect(formatDeleteUndoMessage("dailyEntry", "今日疲れた")).toBe("'今日疲れた' 기록을 삭제했습니다.");
    expect(formatDeleteUndoMessage("task", "단어 복습")).toBe("'단어 복습' 할 일을 삭제했습니다.");
    expect(formatDeleteUndoMessage("note", "제목 없는 노트")).toBe("'제목 없는 노트' 노트를 삭제했습니다.");
    expect(formatDeleteUndoMessage("item", "あ".repeat(40), 10)).toBe(`'${"あ".repeat(10)}…' 항목을 삭제했습니다.`);
    expect(formatDeleteUndoMessage("note", "")).toBe("노트를 삭제했습니다.");
  });

  it("validates and normalizes task form inputs", () => {
    expect(validateAndNormalizeTaskInput({ title: "   ", tag: "", note: "" })).toEqual({
      valid: false,
      field: "title",
      error: "할 일 제목을 입력해 주세요."
    });
    expect(validateAndNormalizeTaskInput({ title: "  단어 복습  ", tag: " ", note: " 10분 " })).toEqual({
      valid: true,
      data: { title: "단어 복습", tag: "일반", note: "10분" }
    });
  });

  it("validates and normalizes sentence edit form inputs", () => {
    expect(validateAndNormalizeSentenceInput({ title: "  ", reading: "あ", meaning: "뜻" })).toEqual({
      valid: false,
      field: "title",
      error: "일본어 원문을 입력해 주세요."
    });
    expect(validateAndNormalizeSentenceInput({ title: " 今日疲れた ", reading: " きょう つかれた ", meaning: " 오늘 피곤했어 " })).toEqual({
      valid: true,
      data: { title: "今日疲れた", reading: "きょう つかれた", meaning: "오늘 피곤했어" }
    });
  });

  it("createSentenceDialog validates and submits updated sentence fields", async () => {
    const titleInput = createFakeElement("input");
    const readingInput = createFakeElement("input");
    const meaningInput = createFakeElement("textarea");
    const submitBtn = createFakeElement("button");
    const form = createFakeElement("form", {
      submitBtn,
      elements: Object.assign([titleInput, readingInput, meaningInput], {
        title: titleInput,
        reading: readingInput,
        meaning: meaningInput
      })
    });
    const dialog = createFakeElement("dialog");
    const cancelBtn = createFakeElement("button");
    const errorEl = createFakeElement("p", { hidden: true });
    const map = {
      sentenceDialog: dialog,
      sentenceDialogForm: form,
      sentenceDialogCancel: cancelBtn,
      sentenceDialogError: errorEl
    };
    const modal = createSentenceDialog({ byId: id => map[id] || null });
    modal.bind();

    const onSave = vi.fn(async () => {});
    modal.open({ entry: { title: "元文", reading: "もとぶん", meaning: "원래 문장" }, onSave });
    expect(dialog.open).toBe(true);
    expect(titleInput.value).toBe("元文");

    titleInput.value = "   ";
    form.dispatchEvent({ type: "submit" });
    await Promise.resolve();
    expect(onSave).not.toHaveBeenCalled();
    expect(errorEl.hidden).toBe(false);
    expect(titleInput.getAttribute("aria-invalid")).toBe("true");

    titleInput.value = "新しい文";
    readingInput.value = "あたらしいぶん";
    meaningInput.value = "새 문장";
    form.dispatchEvent({ type: "submit" });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(onSave).toHaveBeenCalledWith({ title: "新しい文", reading: "あたらしいぶん", meaning: "새 문장" });
    expect(dialog.open).toBe(false);
  });

  it("validates source and general item inputs in one pass", () => {
    expect(validateAndNormalizeItemInput({
      kind: "source",
      values: { title: "   " },
      safeSourceUrl
    })).toEqual({ valid: false, field: "title", error: "제목을 입력해 주세요." });

    expect(validateAndNormalizeItemInput({
      kind: "source",
      values: { title: "뉴스", source: "javascript:alert(1)" },
      safeSourceUrl
    })).toEqual({
      valid: false,
      field: "source",
      error: "자료 링크는 http:// 또는 https:// URL만 사용할 수 있습니다."
    });

    expect(validateAndNormalizeItemInput({
      kind: "source",
      values: { title: "뉴스", source: "https://example.com/news", progress: "120" },
      safeSourceUrl
    })).toEqual({
      valid: false,
      field: "progress",
      error: "진행률은 0에서 100 사이의 숫자로 입력해 주세요."
    });

    expect(validateAndNormalizeItemInput({
      kind: "source",
      values: { title: "뉴스", source: "https://example.com/news", progress: "__invalid__" },
      safeSourceUrl
    }).field).toBe("progress");

    expect(validateAndNormalizeItemInput({
      kind: "source",
      values: { title: " NHK ", reading: "", meaning: " 쉬운 뉴스 ", source: " https://nhk.or.jp ", progress: "42.6" },
      safeSourceUrl
    })).toEqual({
      valid: true,
      data: {
        title: "NHK",
        reading: "자료",
        meaning: "쉬운 뉴스",
        source: "https://nhk.or.jp/",
        kanji: "43"
      }
    });

    expect(validateAndNormalizeItemInput({
      kind: "sentence",
      values: { title: " 例文 ", reading: " れいぶん ", meaning: " 예문 " },
      safeSourceUrl
    })).toEqual({
      valid: true,
      data: { title: "例文", reading: "れいぶん", meaning: "예문" }
    });
  });

  it("renders unified .form-grid fields for source and general items with escaped values", () => {
    const sourceHtml = itemFormFields({
      kind: "source",
      item: { id: "s1", title: 'A"B', reading: "<교재>", meaning: "뜻", source: "https://example.com", kanji: "80" },
      safeSourceUrl,
      sourceProgressInputValue: item => item.kanji || "",
      escapeHtml
    });
    expect(sourceHtml).toContain('class="form-grid"');
    expect(sourceHtml).toContain('name="title"');
    expect(sourceHtml).toContain('name="reading"');
    expect(sourceHtml).toContain('name="progress"');
    expect(sourceHtml).toContain('name="source"');
    expect(sourceHtml).toContain('name="meaning"');
    expect(sourceHtml).toContain("&lt;교재&gt;");
    expect(sourceHtml).toContain("A&quot;B");

    const generalHtml = itemFormFields({
      kind: "sentence",
      item: { title: "文" },
      safeSourceUrl,
      sourceProgressInputValue: () => "",
      escapeHtml
    });
    expect(generalHtml).toContain('name="title"');
    expect(generalHtml).toContain('name="reading"');
    expect(generalHtml).toContain('name="meaning"');
    expect(generalHtml).not.toContain('name="progress"');
    expect(generalHtml).not.toContain('name="source"');
  });
});

describe("createToastController", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function setupToast() {
    const map = new Map([
      ["appToastHost", createFakeElement("div")],
      ["appToast", createFakeElement("div", { hidden: true })],
      ["appToastMessage", createFakeElement("span")],
      ["appToastAction", createFakeElement("button", { hidden: true })],
      ["appToastClose", createFakeElement("button")]
    ]);
    const toast = createToastController({
      byId: id => map.get(id),
      setTimer: (cb, ms) => setTimeout(cb, ms),
      clearTimer: id => clearTimeout(id)
    });
    toast.bind();
    return { map, toast };
  }

  it("sets aria-live / tone classes, auto-closes and supports manual close", () => {
    const { map, toast } = setupToast();
    const onDismiss = vi.fn();

    toast.show("저장했습니다.", { tone: "success", durationMs: 3000, onDismiss });
    expect(map.get("appToastHost").getAttribute("role")).toBe("status");
    expect(map.get("appToastHost").getAttribute("aria-live")).toBe("polite");
    expect(map.get("appToast").className).toContain("app-toast--success");
    expect(map.get("appToast").hidden).toBe(false);

    vi.advanceTimersByTime(3000);
    expect(map.get("appToast").hidden).toBe(true);
    expect(onDismiss).toHaveBeenCalledWith({ reason: "timeout" });

    toast.show("오류 발생", { tone: "error", durationMs: 5000 });
    expect(map.get("appToastHost").getAttribute("role")).toBe("alert");
    expect(map.get("appToastHost").getAttribute("aria-live")).toBe("assertive");
    expect(map.get("appToast").className).toContain("app-toast--error");

    map.get("appToastClose").click();
    expect(map.get("appToast").hidden).toBe(true);
  });

  it("runs undo action once, notifies replacement, and surfaces action errors", async () => {
    const { map, toast } = setupToast();
    const firstDismiss = vi.fn();
    toast.show("첫번째", { actionLabel: "실행 취소", onAction: vi.fn(), onDismiss: firstDismiss });

    const undo = vi.fn(async () => {});
    toast.show("삭제함", { actionLabel: "실행 취소", onAction: undo, durationMs: 6000 });
    expect(firstDismiss).toHaveBeenCalledWith({ reason: "replaced" });
    expect(toast.hasActiveAction()).toBe(true);
    expect(map.get("appToastAction").hidden).toBe(false);

    map.get("appToastAction").click();
    map.get("appToastAction").click();
    await Promise.resolve();
    expect(undo).toHaveBeenCalledTimes(1);
    expect(toast.hasActiveAction()).toBe(false);
    expect(map.get("appToast").hidden).toBe(true);

    toast.show("복원 실패 테스트", {
      actionLabel: "실행 취소",
      onAction: async () => {
        throw new Error("IDB failure");
      }
    });
    await toast.triggerAction();
    expect(map.get("appToast").hidden).toBe(false);
    expect(map.get("appToast").className).toContain("app-toast--error");
    expect(map.get("appToastMessage").textContent).toContain("IDB failure");
  });
});

describe("dialog controllers", () => {
  it("confirmDialog resolves true on confirm, false on cancel/Esc, and styles danger tone", async () => {
    const dialog = createFakeElement("dialog");
    const form = createFakeElement("form");
    const cancelBtn = createFakeElement("button");
    const confirmBtn = createFakeElement("button");
    const titleEl = createFakeElement("h2");
    const messageEl = createFakeElement("p");
    const elements = new Map([
      ["confirmDialog", dialog],
      ["confirmDialogForm", form],
      ["confirmDialogCancel", cancelBtn],
      ["confirmDialogConfirm", confirmBtn],
      ["confirmDialogTitle", titleEl],
      ["confirmDialogMessage", messageEl]
    ]);
    const modal = createConfirmDialog({ byId: id => elements.get(id) });
    modal.bind();

    const p1 = modal.confirm({ title: "초기화", message: "모두 지울까요?", confirmLabel: "지우기", tone: "danger" });
    expect(dialog.open).toBe(true);
    expect(confirmBtn.className).toContain("danger-solid-btn");
    expect(cancelBtn.focused).toBe(true);
    form.dispatchEvent({ type: "submit" });
    expect(await p1).toBe(true);

    cancelBtn.focused = false;
    const p2 = modal.confirm({ title: "병합", message: "합칠까요?" });
    expect(confirmBtn.className).toBe("primary-btn");
    expect(confirmBtn.focused).toBe(true);
    cancelBtn.click();
    expect(await p2).toBe(false);

    const p3 = modal.confirm({ title: "Esc", message: "닫기" });
    dialog.dispatchEvent({ type: "cancel" });
    dialog.close("");
    expect(await p3).toBe(false);
  });

  it("confirmDialog.confirmWithOption toggles checkbox state, resets on plain confirm, and handles cancel", async () => {
    const dialog = createFakeElement("dialog");
    const form = createFakeElement("form");
    const cancelBtn = createFakeElement("button");
    const confirmBtn = createFakeElement("button");
    const titleEl = createFakeElement("h2");
    const messageEl = createFakeElement("p");
    const optionWrap = createFakeElement("div", { hidden: true });
    const checkbox = createFakeElement("input", { checked: false });
    const optionLabelEl = createFakeElement("span");
    const optionDetailEl = createFakeElement("p", { hidden: true });
    const optionHintEl = createFakeElement("p", { hidden: true });
    const elements = new Map([
      ["confirmDialog", dialog],
      ["confirmDialogForm", form],
      ["confirmDialogCancel", cancelBtn],
      ["confirmDialogConfirm", confirmBtn],
      ["confirmDialogTitle", titleEl],
      ["confirmDialogMessage", messageEl],
      ["confirmDialogOption", optionWrap],
      ["confirmDialogCheckbox", checkbox],
      ["confirmDialogOptionLabel", optionLabelEl],
      ["confirmDialogOptionDetail", optionDetailEl],
      ["confirmDialogOptionHint", optionHintEl]
    ]);
    const modal = createConfirmDialog({ byId: id => elements.get(id) });
    modal.bind();

    const p1 = modal.confirmWithOption({
      title: "문장 삭제",
      message: "삭제할까요?",
      optionLabel: "연결된 등록 항목도 함께 삭제 (단어 1)",
      optionDetail: "삭제 대상: 天気",
      optionHint: "공유 항목 1개 유지",
      defaultChecked: false,
      tone: "danger"
    });
    expect(optionWrap.hidden).toBe(false);
    expect(checkbox.checked).toBe(false);
    expect(optionLabelEl.textContent).toContain("단어 1");
    expect(optionDetailEl.hidden).toBe(false);
    expect(optionHintEl.hidden).toBe(false);
    checkbox.checked = true;
    form.dispatchEvent({ type: "submit" });
    expect(await p1).toEqual({ confirmed: true, checked: true });
    expect(optionWrap.hidden).toBe(true);

    const p2 = modal.confirmWithOption({
      title: "문장 삭제",
      message: "삭제할까요?",
      optionLabel: "연결된 등록 항목도 함께 삭제",
      defaultChecked: false
    });
    form.dispatchEvent({ type: "submit" });
    expect(await p2).toEqual({ confirmed: true, checked: false });

    const p3 = modal.confirmWithOption({
      title: "문장 삭제",
      message: "삭제할까요?",
      optionLabel: "연결된 등록 항목도 함께 삭제",
      defaultChecked: true
    });
    cancelBtn.click();
    expect(await p3).toEqual({ confirmed: false, checked: false });
    expect(optionWrap.hidden).toBe(true);

    const p4 = modal.confirm({ title: "일반 확인", message: "진행할까요?" });
    expect(optionWrap.hidden).toBe(true);
    form.dispatchEvent({ type: "submit" });
    expect(await p4).toBe(true);
  });

  it("taskDialog validates inline without closing and submits normalized values", async () => {
    const titleInput = createFakeElement("input");
    const tagInput = createFakeElement("input");
    const noteInput = createFakeElement("input");
    const submitBtn = createFakeElement("button");
    const form = createFakeElement("form", { submitBtn });
    form.elements = [titleInput, tagInput, noteInput];
    form.elements.title = titleInput;
    form.elements.tag = tagInput;
    form.elements.note = noteInput;

    const dialog = createFakeElement("dialog");
    const cancelBtn = createFakeElement("button");
    const errorEl = createFakeElement("p", { hidden: true });
    const elements = new Map([
      ["taskDialog", dialog],
      ["taskDialogForm", form],
      ["taskDialogCancel", cancelBtn],
      ["taskDialogError", errorEl]
    ]);
    const taskDialog = createTaskDialog({ byId: id => elements.get(id) });
    taskDialog.bind();

    const onSave = vi.fn();
    taskDialog.open({ onSave });
    expect(dialog.open).toBe(true);
    expect(tagInput.value).toBe("일반");

    titleInput.value = "   ";
    await form.dispatchEvent({ type: "submit" });
    expect(dialog.open).toBe(true);
    expect(errorEl.hidden).toBe(false);
    expect(titleInput.getAttribute("aria-invalid")).toBe("true");
    expect(onSave).not.toHaveBeenCalled();

    form.dispatchEvent({ type: "input" });
    expect(errorEl.hidden).toBe(true);

    titleInput.value = "  복습하기  ";
    tagInput.value = "";
    noteInput.value = " 메모 ";
    form.dispatchEvent({ type: "submit" });
    await vi.waitFor(() => expect(dialog.open).toBe(false));
    expect(onSave).toHaveBeenCalledWith({ title: "복습하기", tag: "일반", note: "메모" });
  });

  it("itemDialog validates source URL/progress inline, saves valid items and handles delete", async () => {
    const titleInput = createFakeElement("input");
    const readingInput = createFakeElement("input");
    const progressInput = createFakeElement("input");
    const sourceInput = createFakeElement("input");
    const meaningInput = createFakeElement("textarea");
    const submitBtn = createFakeElement("button");
    const form = createFakeElement("form", { submitBtn });
    form.elements = [titleInput, readingInput, progressInput, sourceInput, meaningInput];
    form.elements.title = titleInput;
    form.elements.reading = readingInput;
    form.elements.progress = progressInput;
    form.elements.source = sourceInput;
    form.elements.meaning = meaningInput;

    const dialog = createFakeElement("dialog");
    const cancelBtn = createFakeElement("button");
    const deleteBtn = createFakeElement("button", { hidden: true });
    const titleEl = createFakeElement("h2");
    const fieldsEl = createFakeElement("div");
    const errorEl = createFakeElement("p", { hidden: true });
    const elements = new Map([
      ["itemDialog", dialog],
      ["itemDialogForm", form],
      ["itemDialogCancel", cancelBtn],
      ["itemDialogDelete", deleteBtn],
      ["itemDialogTitle", titleEl],
      ["itemDialogFields", fieldsEl],
      ["itemDialogError", errorEl]
    ]);
    const itemDialog = createItemDialog({
      byId: id => elements.get(id),
      kindLabels,
      safeSourceUrl,
      sourceProgressInputValue: item => item.kanji || "",
      escapeHtml
    });
    itemDialog.bind();

    const onSave = vi.fn();
    itemDialog.open({ kind: "source", onSave });
    expect(titleEl.textContent).toBe("자료 추가");
    expect(deleteBtn.hidden).toBe(true);

    titleInput.value = "NHK 뉴스";
    sourceInput.value = "ftp://bad";
    form.dispatchEvent({ type: "submit" });
    expect(dialog.open).toBe(true);
    expect(errorEl.hidden).toBe(false);
    expect(sourceInput.getAttribute("aria-invalid")).toBe("true");
    expect(onSave).not.toHaveBeenCalled();

    sourceInput.value = "https://www3.nhk.or.jp/news/easy/";
    progressInput.value = "75";
    readingInput.value = "뉴스";
    meaningInput.value = "쉬운 일본어 뉴스";
    form.dispatchEvent({ type: "submit" });
    await vi.waitFor(() => expect(dialog.open).toBe(false));
    expect(onSave).toHaveBeenCalledWith({
      title: "NHK 뉴스",
      reading: "뉴스",
      meaning: "쉬운 일본어 뉴스",
      source: "https://www3.nhk.or.jp/news/easy/",
      kanji: "75"
    });

    const onDelete = vi.fn(async () => true);
    itemDialog.open({
      kind: "source",
      item: { id: "src-1", title: "기존 자료" },
      onSave: vi.fn(),
      onDelete
    });
    expect(titleEl.textContent).toBe("자료 수정");
    expect(deleteBtn.hidden).toBe(false);
    deleteBtn.click();
    await vi.waitFor(() => expect(dialog.open).toBe(false));
    expect(onDelete).toHaveBeenCalledWith({ id: "src-1", title: "기존 자료" });
  });
});

describe("app shell template and native popup elimination", () => {
  it("renders unified toast and dialog markup without #reviewToast", () => {
    const app = { innerHTML: "" };
    renderAppShell(id => (id === "app" ? app : null));
    expect(app.innerHTML).toContain('id="appToastHost"');
    expect(app.innerHTML).toContain('id="appToast"');
    expect(app.innerHTML).toContain('id="confirmDialog"');
    expect(app.innerHTML).toContain('id="taskDialog"');
    expect(app.innerHTML).toContain('id="itemDialog"');
    expect(app.innerHTML).not.toContain('id="reviewToast"');
  });

  it("contains zero native alert/confirm/prompt calls in apps/web/src", () => {
    const webSrcDir = path.resolve(process.cwd(), "apps/web/src");
    const files = fs.readdirSync(webSrcDir).filter(name => name.endsWith(".js"));
    for (const file of files) {
      const content = fs.readFileSync(path.join(webSrcDir, file), "utf8");
      expect(content).not.toMatch(/\b(window|globalThis)\.(alert|confirm|prompt)\s*\(/);
      expect(content).not.toMatch(/(?<![.\w$]|function\s+)\b(alert|confirm|prompt)\s*\(/);
    }
  });
});
