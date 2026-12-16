// In-app feedback helpers: bottom toast (with optional Undo action), confirm
// dialog, task form dialog and source/general-item form dialog. Keeps modal
// state, validation and DOM wiring out of apps/web/src/main.js.

const TOAST_TONES = new Set(["info", "success", "error"]);
const DEFAULT_TOAST_MS = { info: 4200, success: 4200, error: 5500, action: 6000 };

/**
 * Truncates long item/sentence titles for concise delete-undo toast labels.
 */
export function formatDeleteUndoMessage(kind, label, maxLength = 24) {
  const raw = String(label || "").replace(/\s+/g, " ").trim();
  const short = raw.length > maxLength ? `${raw.slice(0, maxLength).trimEnd()}…` : raw;
  const suffix = kind === "note"
    ? "노트를 삭제했습니다."
    : kind === "dailyEntry"
      ? "기록을 삭제했습니다."
      : kind === "task"
        ? "할 일을 삭제했습니다."
        : "항목을 삭제했습니다.";
  return short ? `'${short}' ${suffix}` : suffix;
}

/**
 * Validates and normalizes the 할 일 추가 form inputs.
 */
export function validateAndNormalizeTaskInput(values = {}) {
  const title = String(values.title ?? "").trim();
  if (!title) {
    return { valid: false, field: "title", error: "할 일 제목을 입력해 주세요." };
  }
  const tag = String(values.tag ?? "").trim() || "일반";
  const note = String(values.note ?? "").trim();
  return { valid: true, data: { title, tag, note } };
}

/**
 * Validates and normalizes the 문장 수정 form inputs.
 */
export function validateAndNormalizeSentenceInput(values = {}) {
  const title = String(values.title ?? "").trim();
  if (!title) {
    return { valid: false, field: "title", error: "일본어 원문을 입력해 주세요." };
  }
  const reading = String(values.reading ?? "").trim();
  const meaning = String(values.meaning ?? "").trim();
  return { valid: true, data: { title, reading, meaning } };
}

/**
 * Validates and normalizes 자료 / 일반 항목 form inputs without closing on error.
 */
export function validateAndNormalizeItemInput({ kind, values = {}, safeSourceUrl }) {
  const title = String(values.title ?? "").trim();
  if (!title) {
    return { valid: false, field: "title", error: "제목을 입력해 주세요." };
  }
  const reading = String(values.reading ?? "").trim();
  const meaning = String(values.meaning ?? "").trim();

  if (kind !== "source") {
    return { valid: true, data: { title, reading, meaning } };
  }

  const rawSource = String(values.source ?? "").trim();
  let source = "";
  if (rawSource) {
    source = safeSourceUrl(rawSource);
    if (!source) {
      return {
        valid: false,
        field: "source",
        error: "자료 링크는 http:// 또는 https:// URL만 사용할 수 있습니다."
      };
    }
  }

  const rawProgress = String(values.progress ?? "").trim();
  let kanji = "";
  if (rawProgress) {
    const progress = Number(rawProgress);
    if (!Number.isFinite(progress) || progress < 0 || progress > 100) {
      return {
        valid: false,
        field: "progress",
        error: "진행률은 0에서 100 사이의 숫자로 입력해 주세요."
      };
    }
    kanji = String(Math.round(progress));
  }

  return {
    valid: true,
    data: {
      title,
      reading: reading || "자료",
      meaning,
      source,
      kanji
    }
  };
}

/**
 * Renders the form fields for 자료 or 일반 항목 dialogs using the shared
 * .form-grid / .form-field markup pattern.
 */
export function itemFormFields({
  kind,
  item = {},
  safeSourceUrl,
  sourceProgressInputValue,
  escapeHtml
}) {
  const value = key => escapeHtml(item[key] || "");
  if (kind === "source") {
    const readingValue = item.id ? escapeHtml(item.reading || "자료") : "자료";
    const linkValue = escapeHtml(safeSourceUrl(item.source) || item.source || "");
    const progressValue = escapeHtml(sourceProgressInputValue(item));
    return `
      <div class="form-grid">
        <label class="form-field form-field-wide"><span>제목 <em>*</em></span><input name="title" required maxlength="160" value="${value("title")}" placeholder="예: NHK NEWS WEB EASY" /></label>
        <label class="form-field"><span>분류</span><input name="reading" maxlength="40" value="${readingValue}" placeholder="예: 교재, 영상, 기사" /></label>
        <label class="form-field"><span>진행률 (0~100)</span><input name="progress" type="number" min="0" max="100" step="1" inputmode="numeric" value="${progressValue}" placeholder="0~100" /></label>
        <label class="form-field form-field-wide"><span>자료 링크</span><input name="source" type="url" inputmode="url" value="${linkValue}" placeholder="https://..." /></label>
        <label class="form-field form-field-wide"><span>뜻 · 요약</span><textarea name="meaning" rows="2" placeholder="자료 설명이나 메모">${value("meaning")}</textarea></label>
      </div>
    `;
  }

  return `
    <div class="form-grid">
      <label class="form-field"><span>제목 <em>*</em></span><input name="title" required maxlength="200" value="${value("title")}" placeholder="제목" /></label>
      <label class="form-field"><span>읽기 · 분류</span><input name="reading" maxlength="120" value="${value("reading")}" placeholder="읽기 또는 분류" /></label>
      <label class="form-field form-field-wide"><span>뜻 · 요약</span><textarea name="meaning" rows="2" placeholder="뜻이나 요약">${value("meaning")}</textarea></label>
    </div>
  `;
}

function setDialogError(errorEl, form, fieldName, message) {
  if (form?.elements) {
    for (const control of form.elements) {
      control.removeAttribute?.("aria-invalid");
    }
  }
  if (errorEl) {
    errorEl.textContent = message || "";
    errorEl.hidden = !message;
  }
  if (message && fieldName && form?.elements?.[fieldName]) {
    const field = form.elements[fieldName];
    field.setAttribute?.("aria-invalid", "true");
    field.focus?.();
  }
}

async function runWithSubmitLock(form, callback) {
  const submitBtn = form?.querySelector?.('[type="submit"]');
  if (submitBtn?.disabled) {
    return;
  }
  if (submitBtn) {
    submitBtn.disabled = true;
  }
  try {
    await callback();
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
    }
  }
}

/**
 * Manages the single app-wide bottom toast notification region (#appToastHost / #appToast).
 */
export function createToastController({
  byId,
  setTimer = (callback, delay) => window.setTimeout(callback, delay),
  clearTimer = id => window.clearTimeout(id)
} = {}) {
  let timer = null;
  let current = null;
  let actionBusy = false;

  function elements() {
    return {
      host: byId("appToastHost"),
      toast: byId("appToast"),
      message: byId("appToastMessage"),
      action: byId("appToastAction"),
      close: byId("appToastClose")
    };
  }

  function clearActiveTimer() {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  }

  function hide(reason = "manual") {
    clearActiveTimer();
    const previous = current;
    current = null;

    const { toast, message, action } = elements();
    if (toast) {
      toast.hidden = true;
      toast.className = "app-toast";
    }
    if (message) {
      message.textContent = "";
    }
    if (action) {
      action.hidden = true;
      action.disabled = false;
      action.textContent = "";
    }
    if (previous?.onDismiss) {
      previous.onDismiss({ reason });
    }
  }

  function show(text, options = {}) {
    clearActiveTimer();
    if (current?.onDismiss) {
      const replaced = current;
      current = null;
      replaced.onDismiss({ reason: "replaced" });
    }

    const tone = TOAST_TONES.has(options.tone) ? options.tone : "info";
    const hasAction = Boolean(options.actionLabel && typeof options.onAction === "function");
    const durationMs = options.durationMs ?? (hasAction ? DEFAULT_TOAST_MS.action : DEFAULT_TOAST_MS[tone]);

    const { host, toast, message, action } = elements();
    if (host) {
      host.setAttribute("role", tone === "error" ? "alert" : "status");
      host.setAttribute("aria-live", tone === "error" ? "assertive" : "polite");
    }
    if (toast) {
      toast.className = `app-toast app-toast--${tone}`;
      toast.dataset.tone = tone;
      toast.hidden = false;
    }
    if (message) {
      message.textContent = String(text ?? "");
    }
    if (action) {
      action.hidden = !hasAction;
      action.disabled = false;
      action.textContent = hasAction ? options.actionLabel : "";
    }

    current = {
      tone,
      onAction: hasAction ? options.onAction : null,
      onDismiss: typeof options.onDismiss === "function" ? options.onDismiss : null
    };

    if (Number.isFinite(durationMs) && durationMs > 0) {
      timer = setTimer(() => {
        timer = null;
        hide("timeout");
      }, durationMs);
    }
  }

  async function triggerAction() {
    if (!current || typeof current.onAction !== "function" || actionBusy) {
      return false;
    }
    const active = current;
    hide("action");
    actionBusy = true;
    try {
      await active.onAction();
      return true;
    } catch (error) {
      show(`실행 취소 실패: ${error?.message || String(error)}`, { tone: "error" });
      return false;
    } finally {
      actionBusy = false;
    }
  }

  function bind() {
    const { action, close } = elements();
    action?.addEventListener("click", () => { void triggerAction(); });
    close?.addEventListener("click", () => hide("close"));
  }

  function hasActiveAction() {
    return Boolean(current?.onAction);
  }

  return { show, hide, triggerAction, bind, hasActiveAction };
}

/**
 * Promise-based in-app confirmation modal backed by #confirmDialog.
 */
export function createConfirmDialog({ byId } = {}) {
  let pending = null;

  function resetOptionUi() {
    const optionWrap = byId("confirmDialogOption");
    const checkbox = byId("confirmDialogCheckbox");
    const optionLabelEl = byId("confirmDialogOptionLabel");
    const optionDetailEl = byId("confirmDialogOptionDetail");
    const optionHintEl = byId("confirmDialogOptionHint");
    if (optionWrap) optionWrap.hidden = true;
    if (checkbox) checkbox.checked = false;
    if (optionLabelEl) optionLabelEl.textContent = "";
    if (optionDetailEl) {
      optionDetailEl.textContent = "";
      optionDetailEl.hidden = true;
    }
    if (optionHintEl) {
      optionHintEl.textContent = "";
      optionHintEl.hidden = true;
    }
  }

  function settle(confirmed) {
    const active = pending;
    pending = null;
    const checked = Boolean(confirmed) && Boolean(byId("confirmDialogCheckbox")?.checked);
    resetOptionUi();
    if (!active) {
      return;
    }
    if (active.withOption) {
      active.resolve({ confirmed: Boolean(confirmed), checked });
    } else {
      active.resolve(Boolean(confirmed));
    }
  }

  function bind() {
    const dialog = byId("confirmDialog");
    const form = byId("confirmDialogForm");
    const cancelBtn = byId("confirmDialogCancel");
    if (!dialog || !form || !cancelBtn) {
      return;
    }
    cancelBtn.addEventListener("click", () => dialog.close("cancel"));
    form.addEventListener("submit", event => {
      event.preventDefault();
      dialog.close("confirm");
    });
    dialog.addEventListener("cancel", () => {
      dialog.returnValue = "cancel";
    });
    dialog.addEventListener("close", () => {
      settle(dialog.returnValue === "confirm");
    });
  }

  function openConfirm({
    title = "확인",
    message = "",
    confirmLabel = "확인",
    cancelLabel = "취소",
    tone = "primary",
    withOption = false,
    optionLabel = "",
    optionDetail = "",
    optionHint = "",
    defaultChecked = false
  } = {}) {
    if (pending) {
      settle(false);
    }
    const dialog = byId("confirmDialog");
    const titleEl = byId("confirmDialogTitle");
    const messageEl = byId("confirmDialogMessage");
    const cancelBtn = byId("confirmDialogCancel");
    const confirmBtn = byId("confirmDialogConfirm");
    if (!dialog) {
      return Promise.resolve(withOption ? { confirmed: false, checked: false } : false);
    }

    if (titleEl) {
      titleEl.textContent = title;
    }
    if (messageEl) {
      messageEl.textContent = message;
    }
    if (cancelBtn) {
      cancelBtn.textContent = cancelLabel;
    }
    if (confirmBtn) {
      confirmBtn.textContent = confirmLabel;
      confirmBtn.className = tone === "danger" ? "danger-btn danger-solid-btn" : "primary-btn";
    }

    const optionWrap = byId("confirmDialogOption");
    const checkbox = byId("confirmDialogCheckbox");
    const optionLabelEl = byId("confirmDialogOptionLabel");
    const optionDetailEl = byId("confirmDialogOptionDetail");
    const optionHintEl = byId("confirmDialogOptionHint");
    if (withOption && optionWrap) {
      optionWrap.hidden = false;
      if (checkbox) checkbox.checked = Boolean(defaultChecked);
      if (optionLabelEl) optionLabelEl.textContent = optionLabel;
      if (optionDetailEl) {
        optionDetailEl.textContent = optionDetail;
        optionDetailEl.hidden = !optionDetail;
      }
      if (optionHintEl) {
        optionHintEl.textContent = optionHint;
        optionHintEl.hidden = !optionHint;
      }
    } else {
      resetOptionUi();
    }

    dialog.returnValue = "";

    return new Promise(resolve => {
      pending = { resolve, withOption };
      dialog.showModal();
      // Keep focus on Cancel for destructive confirmations so a stray Enter cannot wipe data.
      (tone === "danger" ? cancelBtn : confirmBtn)?.focus?.();
    });
  }

  function confirm(options = {}) {
    return openConfirm({ ...options, withOption: false });
  }

  function confirmWithOption(options = {}) {
    return openConfirm({ ...options, withOption: true });
  }

  return { bind, confirm, confirmWithOption };
}

/**
 * In-app 할 일 추가/수정 form dialog controller backed by #taskDialog.
 */
export function createTaskDialog({ byId } = {}) {
  let activeSession = null;

  function bind() {
    const dialog = byId("taskDialog");
    const form = byId("taskDialogForm");
    const cancelBtn = byId("taskDialogCancel");
    const deleteBtn = byId("taskDialogDelete");
    const errorEl = byId("taskDialogError");
    if (!dialog || !form || !cancelBtn) {
      return;
    }

    cancelBtn.addEventListener("click", () => dialog.close("cancel"));
    deleteBtn?.addEventListener("click", async () => {
      const target = activeSession?.task;
      const onDelete = activeSession?.onDelete;
      if (!target || typeof onDelete !== "function") {
        return;
      }
      const deleted = await onDelete(target);
      if (deleted !== false) {
        dialog.close("delete");
      }
    });
    form.addEventListener("input", () => setDialogError(errorEl, form, "", ""));
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const result = validateAndNormalizeTaskInput({
        title: form.elements.title?.value,
        tag: form.elements.tag?.value,
        note: form.elements.note?.value
      });
      if (!result.valid) {
        setDialogError(errorEl, form, result.field, result.error);
        return;
      }
      await runWithSubmitLock(form, async () => {
        try {
          await activeSession?.onSave?.(result.data);
          dialog.close("save");
        } catch (error) {
          setDialogError(errorEl, form, "", error?.message || String(error));
        }
      });
    });
    dialog.addEventListener("close", () => {
      activeSession = null;
      setDialogError(errorEl, form, "", "");
    });
  }

  function open({ task = null, onSave, onDelete } = {}) {
    const dialog = byId("taskDialog");
    const form = byId("taskDialogForm");
    const titleEl = byId("taskDialogTitle");
    const deleteBtn = byId("taskDialogDelete");
    const errorEl = byId("taskDialogError");
    if (!dialog || !form) {
      return;
    }
    activeSession = {
      task,
      onSave: typeof onSave === "function" ? onSave : null,
      onDelete: typeof onDelete === "function" ? onDelete : null
    };
    if (titleEl) {
      titleEl.textContent = task ? "할 일 수정" : "할 일 추가";
    }
    if (deleteBtn) {
      deleteBtn.hidden = !task || typeof onDelete !== "function";
    }
    if (form.elements.title) form.elements.title.value = task?.title || "";
    if (form.elements.tag) form.elements.tag.value = task?.tag || "일반";
    if (form.elements.note) form.elements.note.value = task?.note || "";
    setDialogError(errorEl, form, "", "");
    dialog.returnValue = "";
    dialog.showModal();
    form.elements.title?.focus?.();
  }

  return { bind, open };
}

/**
 * In-app 저장된 문장 수정 form dialog controller backed by #sentenceDialog.
 */
export function createSentenceDialog({ byId } = {}) {
  let activeSession = null;

  function bind() {
    const dialog = byId("sentenceDialog");
    const form = byId("sentenceDialogForm");
    const cancelBtn = byId("sentenceDialogCancel");
    const errorEl = byId("sentenceDialogError");
    if (!dialog || !form || !cancelBtn) {
      return;
    }

    cancelBtn.addEventListener("click", () => dialog.close("cancel"));
    form.addEventListener("input", () => setDialogError(errorEl, form, "", ""));
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const result = validateAndNormalizeSentenceInput({
        title: form.elements.title?.value,
        reading: form.elements.reading?.value,
        meaning: form.elements.meaning?.value
      });
      if (!result.valid) {
        setDialogError(errorEl, form, result.field, result.error);
        return;
      }
      await runWithSubmitLock(form, async () => {
        try {
          await activeSession?.onSave?.(result.data);
          dialog.close("save");
        } catch (error) {
          setDialogError(errorEl, form, "", error?.message || String(error));
        }
      });
    });
    dialog.addEventListener("close", () => {
      activeSession = null;
      setDialogError(errorEl, form, "", "");
    });
  }

  function open({ entry = null, onSave } = {}) {
    const dialog = byId("sentenceDialog");
    const form = byId("sentenceDialogForm");
    const errorEl = byId("sentenceDialogError");
    if (!dialog || !form) {
      return;
    }
    activeSession = {
      entry,
      onSave: typeof onSave === "function" ? onSave : null
    };
    if (form.elements.title) form.elements.title.value = entry?.title || "";
    if (form.elements.reading) form.elements.reading.value = entry?.reading || "";
    if (form.elements.meaning) form.elements.meaning.value = entry?.meaning || "";
    setDialogError(errorEl, form, "", "");
    dialog.returnValue = "";
    dialog.showModal();
    form.elements.title?.focus?.();
  }

  return { bind, open };
}

/**
 * In-app 자료 / 일반 항목 add & edit form dialog backed by #itemDialog.
 */
export function createItemDialog({
  byId,
  kindLabels = {},
  safeSourceUrl,
  sourceProgressInputValue,
  escapeHtml
} = {}) {
  let activeSession = null;

  function bind() {
    const dialog = byId("itemDialog");
    const form = byId("itemDialogForm");
    const cancelBtn = byId("itemDialogCancel");
    const deleteBtn = byId("itemDialogDelete");
    const errorEl = byId("itemDialogError");
    if (!dialog || !form || !cancelBtn) {
      return;
    }

    cancelBtn.addEventListener("click", () => dialog.close("cancel"));
    deleteBtn?.addEventListener("click", async () => {
      const target = activeSession?.item;
      const onDelete = activeSession?.onDelete;
      if (!target || typeof onDelete !== "function") {
        return;
      }
      const deleted = await onDelete(target);
      if (deleted) {
        dialog.close("delete");
      }
    });
    form.addEventListener("input", () => setDialogError(errorEl, form, "", ""));
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (!activeSession) {
        return;
      }
      const progressEl = form.elements.progress;
      const progressValue = progressEl?.validity?.badInput ? "__invalid__" : progressEl?.value;
      const result = validateAndNormalizeItemInput({
        kind: activeSession.kind,
        values: {
          title: form.elements.title?.value,
          reading: form.elements.reading?.value,
          meaning: form.elements.meaning?.value,
          source: form.elements.source?.value,
          progress: progressValue
        },
        safeSourceUrl
      });
      if (!result.valid) {
        setDialogError(errorEl, form, result.field, result.error);
        return;
      }
      await runWithSubmitLock(form, async () => {
        try {
          await activeSession.onSave?.(result.data);
          dialog.close("save");
        } catch (error) {
          setDialogError(errorEl, form, "", error?.message || String(error));
        }
      });
    });
    dialog.addEventListener("close", () => {
      activeSession = null;
      setDialogError(errorEl, form, "", "");
    });
  }

  function open({ kind, item = null, onSave, onDelete } = {}) {
    const dialog = byId("itemDialog");
    const form = byId("itemDialogForm");
    const titleEl = byId("itemDialogTitle");
    const fieldsEl = byId("itemDialogFields");
    const deleteBtn = byId("itemDialogDelete");
    const errorEl = byId("itemDialogError");
    if (!dialog || !form || !fieldsEl) {
      return;
    }

    activeSession = {
      kind,
      item,
      onSave: typeof onSave === "function" ? onSave : null,
      onDelete: typeof onDelete === "function" ? onDelete : null
    };
    if (titleEl) {
      titleEl.textContent = `${kindLabels[kind] || "항목"} ${item ? "수정" : "추가"}`;
    }
    if (deleteBtn) {
      deleteBtn.hidden = !item || typeof onDelete !== "function";
    }
    fieldsEl.innerHTML = itemFormFields({
      kind,
      item: item || {},
      safeSourceUrl,
      sourceProgressInputValue,
      escapeHtml
    });
    setDialogError(errorEl, form, "", "");
    dialog.returnValue = "";
    dialog.showModal();
    form.elements.title?.focus?.();
  }

  return { bind, open };
}
