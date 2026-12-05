import * as core from "@nihongo-study/core";
import {
  kanjiMemo,
  noteFormFields,
  partOptions,
  scriptOptions,
  wordFormFields
} from "@nihongo-study/ui";
import { escapeHtml } from "./templates.js";

export function sourceProgressInputValue(item) {
  const progress = core.sourceProgress(item);
  return progress > 0 ? String(progress) : "";
}

function affectedPagesForKind(kind) {
  if (kind === "source") {
    return ["sources", "stats"];
  }
  if (kind === "word") {
    return ["home", "words", "kanji", "sentences", "quiz", "review", "notes", "stats"];
  }
  const ownPage = kind === "expression" ? "expressions" : kind;
  return ["home", ownPage, "sentences", "quiz", "review", "notes", "stats"];
}

// Controller for wordDialog, noteDialog (문법/표현/한자), itemModal (자료/일반
// 항목) and item deletion with Undo toast.
export function createItemDialogsController(ctx) {
  const invalidate = pages => (ctx.invalidatePages ? ctx.invalidatePages(pages) : ctx.renderAll());
  let wordDialogItemId = "";
  let noteDialogItemId = "";
  let noteDialogKind = "grammar";

  function openWordDialog(word = null) {
    wordDialogItemId = word?.id || "";
    ctx.byId("wordDialogTitle").textContent = word ? "단어 수정" : "단어 추가";
    ctx.byId("wordDialogFields").innerHTML = wordFormFields({
      word: word || {},
      partOptions,
      scriptOptions,
      escapeHtml
    });
    ctx.byId("wordDialog").showModal();
    ctx.byId("wordDialogForm").elements.title.focus();
  }

  async function saveWordDialog(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(
      ["title", "reading", "meaning", "kanji", "part", "script"]
        .map(name => [name, String(form.elements[name].value || "").trim()])
    );
    if (!fields.title || !fields.meaning) {
      form.reportValidity();
      return;
    }
    const existing = ctx.getState().items.find(item => item.id === wordDialogItemId);
    ctx.setState(await ctx.store.upsertItem(existing
      ? { ...existing, ...fields, studyDate: ctx.getSelectedDate() }
      : {
          id: ctx.nextId("word"),
          kind: "word",
          ...fields,
          review: "대기",
          source: "웹 미리보기",
          note: "",
          studyDate: ctx.getSelectedDate()
        }));
    ctx.byId("wordDialog").close();
    invalidate(affectedPagesForKind("word"));
    if (!existing) {
      ctx.openPage("words");
    }
  }

  function openNoteDialog(kind, item = null) {
    noteDialogKind = kind;
    noteDialogItemId = item?.id || "";
    ctx.byId("noteDialogTitle").textContent = `${ctx.cardLabels[kind]} ${item ? "수정" : "추가"}`;
    ctx.byId("noteDialogDelete").hidden = !item;
    ctx.byId("noteDialogFields").innerHTML = noteFormFields({
      kind,
      item: item || {},
      escapeHtml,
      linkedWords: kind === "kanji" && item
        ? ctx.wordsUsingKanji(item, core.itemsByKind(ctx.getState().items, "word"))
        : []
    });
    ctx.byId("noteDialog").showModal();
    ctx.byId("noteDialogForm").elements.title.focus();
  }

  async function saveNoteDialog(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const names = noteDialogKind === "grammar"
      ? ["title", "meaning", "note"]
      : ["title", "reading", "meaning", "note"];
    const fields = Object.fromEntries(names.map(name => [name, String(form.elements[name].value || "").trim()]));
    // 한자 only needs the character; 뜻/읽기 can be filled in later.
    if (!fields.title || (noteDialogKind !== "kanji" && !fields.meaning)) {
      form.reportValidity();
      return;
    }
    const items = ctx.getState().items;
    const existing = items.find(item => item.id === noteDialogItemId);
    if (existing && noteDialogKind === "kanji" && !fields.note && existing.note) {
      // The auto-generated source-word note is hidden in the form; an empty memo
      // field must not wipe it.
      const linked = ctx.wordsUsingKanji(existing, core.itemsByKind(items, "word"));
      if (!kanjiMemo(existing, linked)) {
        fields.note = existing.note;
      }
    }
    ctx.setState(await ctx.store.upsertItem(existing
      ? { ...existing, ...fields, studyDate: ctx.getSelectedDate() }
      : {
          id: ctx.nextId(noteDialogKind),
          kind: noteDialogKind,
          reading: "",
          ...fields,
          part: "",
          script: "",
          review: "대기",
          source: "웹 미리보기",
          kanji: "",
          studyDate: ctx.getSelectedDate()
        }));
    ctx.byId("noteDialog").close();
    invalidate(affectedPagesForKind(noteDialogKind));
    if (!existing) {
      ctx.openPage(ctx.pageForKind(noteDialogKind));
    }
  }

  async function deleteItem(id) {
    const item = ctx.getState().items.find(candidate => candidate.id === id);
    if (!item) {
      return false;
    }
    const affected = affectedPagesForKind(item.kind);
    ctx.setState(await ctx.store.deleteItem(id, ctx.getSelectedDate()));
    invalidate(affected);
    ctx.showDeleteUndoToast({
      kind: "item",
      label: item.title,
      onUndo: async () => {
        ctx.setState(await ctx.store.restoreItem(id, ctx.getSelectedDate()));
        invalidate(affected);
      }
    });
    return true;
  }

  function openAddItemDialog(kind) {
    if (kind === "word") {
      openWordDialog();
      return;
    }
    if (ctx.noteDialogKinds.includes(kind)) {
      openNoteDialog(kind);
      return;
    }
    ctx.itemModal.open({
      kind,
      onSave: async fields => {
        ctx.setState(await ctx.store.upsertItem({
          id: ctx.nextId(kind),
          kind,
          title: fields.title,
          reading: fields.reading,
          meaning: fields.meaning,
          // No `level`: this used to stamp "N3" on every new item and "웹" on every
          // 자료, neither of which the user asked for. 레벨/난이도 is free text the user
          // fills in from the edit dialog, so it starts empty.
          part: "",
          script: "",
          review: kind === "source" ? "" : "대기",
          source: kind === "source" ? fields.source : "웹 미리보기",
          note: "",
          kanji: kind === "source" ? fields.kanji : "",
          studyDate: ctx.getSelectedDate()
        }));
        invalidate(affectedPagesForKind(kind));
        ctx.openPage(ctx.pageForKind(kind));
      }
    });
  }

  function openEditItemDialog(id) {
    const item = ctx.getState().items.find(candidate => candidate.id === id);
    if (!item) {
      return;
    }
    if (item.kind === "word") {
      openWordDialog(item);
      return;
    }
    if (ctx.noteDialogKinds.includes(item.kind)) {
      openNoteDialog(item.kind, item);
      return;
    }
    ctx.itemModal.open({
      kind: item.kind,
      item,
      onSave: async fields => {
        const payload = {
          ...item,
          title: fields.title,
          reading: fields.reading,
          meaning: fields.meaning,
          studyDate: ctx.getSelectedDate()
        };
        if (item.kind === "source") {
          payload.source = fields.source;
          payload.kanji = fields.kanji;
        }
        ctx.setState(await ctx.store.upsertItem(payload));
        invalidate(affectedPagesForKind(item.kind));
      },
      onDelete: target => deleteItem(target.id)
    });
  }

  function bindEvents() {
    ctx.byId("noteDialogCancel")?.addEventListener("click", () => ctx.byId("noteDialog")?.close());
    ctx.byId("noteDialogDelete")?.addEventListener("click", async () => {
      const id = noteDialogItemId;
      if (!id) {
        return;
      }
      const deleted = await deleteItem(id);
      if (deleted) {
        ctx.byId("noteDialog")?.close();
      }
    });
    ctx.byId("noteDialogForm")?.addEventListener("submit", saveNoteDialog);
    ctx.byId("wordDialogCancel")?.addEventListener("click", () => ctx.byId("wordDialog")?.close());
    ctx.byId("wordDialogForm")?.addEventListener("submit", saveWordDialog);
  }

  return {
    openAddItemDialog,
    openEditItemDialog,
    openWordDialog,
    openNoteDialog,
    deleteItem,
    bindEvents
  };
}
