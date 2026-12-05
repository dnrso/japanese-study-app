import * as core from "@nihongo-study/core";
import {
  kindLabels,
  noteCardPopover,
  paginate,
  paginationControls,
  renderMarkdown,
  renderNoteLinkEditor,
  renderNotesPage
} from "@nihongo-study/ui";

const NOTE_DRAFT_STORAGE_KEY = "nihongo-study.noteDraft";
const NOTE_SORT_STORAGE_KEY = "nihongo-study.noteSort";
const KANJI_TOOLTIP_WORD_LIMIT = 2;

function loadNoteSort(storage = globalThis.localStorage) {
  try {
    return core.normalizeNoteSort(storage?.getItem(NOTE_SORT_STORAGE_KEY));
  } catch {
    return core.DEFAULT_NOTE_SORT;
  }
}

const NOTE_MUTATION_PAGES = ["notes", "quiz"];

// Notes tab controller: list/read/edit views, markdown preview, draft
// persistence, card link editor, card preview popover and note CRUD/pin/copy.
export function createNotesController(ctx) {
  const invalidate = pages => (ctx.invalidatePages ? ctx.invalidatePages(pages) : ctx.renderAll());
  let notesView = "list"; // "list" | "read" | "edit"
  let activeNoteId = null;
  let noteEditorIsNew = false;
  let noteSort = loadNoteSort();
  let noteEditorLinks = [];
  let noteEditorExcluded = [];
  let noteHeadings = [];

  // Card links per note, computed once per loaded state: both the note objects
  // and state.items are replaced together by every getState().
  const noteLinksCache = new WeakMap();
  const noteQuizCache = new WeakMap();

  function allNotes() {
    return ctx.getState().notes || [];
  }

  function noteById(id) {
    return allNotes().find(note => note.id === id) || null;
  }

  function noteLinksFor(note) {
    let links = noteLinksCache.get(note);
    if (!links) {
      links = core.noteCardLinks(note, ctx.getState().items);
      noteLinksCache.set(note, links);
    }
    return links;
  }

  function noteQuizFor(note) {
    const items = ctx.getState().items;
    const cached = noteQuizCache.get(note);
    if (cached && cached.items === items) {
      return cached.counts;
    }
    const counts = core.NOTE_QUIZ_KINDS.map(kind => ({
      kind,
      askable: core.noteQuizQuestionIds(note, items, kind).length,
      linked: core.noteQuizLinkedCount(note, items, kind)
    }));
    noteQuizCache.set(note, { items, counts });
    return counts;
  }

  // The kind a [[제목]] is coloured as: the first registered card with that
  // title, in 한자 → 단어 → 문법 → 표현 order.
  function wikiLinkKind(title) {
    const cards = core.cardsByTitle(ctx.getState().items, title);
    return core.NOTE_LINK_KINDS.find(kind => cards.some(card => card.kind === kind)) || "";
  }

  function hideNoteCardPopover() {
    const popover = ctx.byId("noteCardPopover");
    if (popover && !popover.hidden) {
      popover.hidden = true;
      popover.anchor = null;
    }
  }

  // The 문장 tab's kanji tooltip lists a couple of other word cards that use the
  // kanji; the word the tooltip was opened from is already on screen.
  function kanjiTooltipWords(char, fromWord) {
    return ctx.wordsUsingKanji({ title: char }, core.itemsByKind(ctx.getState().items, "word"))
      .filter(word => String(word.title || "").trim() !== fromWord)
      .slice(0, KANJI_TOOLTIP_WORD_LIMIT);
  }

  // Shows the card preview under the chip / [[link]] that was clicked (above it
  // when there is no room below); clicking the same one again closes it.
  function toggleNoteCardPopover(anchor) {
    let popover = ctx.byId("noteCardPopover");
    if (popover && !popover.hidden && popover.anchor === anchor) {
      hideNoteCardPopover();
      return;
    }
    if (!popover) {
      popover = document.createElement("div");
      popover.id = "noteCardPopover";
      popover.className = "notebook-popover";
      popover.setAttribute("role", "dialog");
      popover.setAttribute("aria-label", "카드 미리보기");
      document.body.appendChild(popover);
    }
    const title = anchor.dataset.noteCardTitle;
    const kind = anchor.dataset.noteCardKind;
    const item = kind ? core.cardByLink(ctx.getState().items, { kind, title }) : null;
    popover.innerHTML = noteCardPopover({
      title,
      item,
      pageLabel: item ? kindLabels[item.kind] : "",
      meaning: anchor.dataset.noteCardMeaning || "",
      words: "noteCardWord" in anchor.dataset ? kanjiTooltipWords(title, anchor.dataset.noteCardWord) : null,
      helpers: ctx.renderHelpers()
    });
    popover.hidden = false;
    popover.anchor = anchor;
    const margin = 8;
    const rect = anchor.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = popover;
    const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));
    const below = rect.bottom + 6;
    const top = below + height + margin <= window.innerHeight ? below : Math.max(margin, rect.top - height - 6);
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  }

  function noteEditorDraftNote() {
    return {
      body: ctx.byId("noteBodyInput").value,
      links: noteEditorLinks,
      excludedLinks: noteEditorExcluded
    };
  }

  function renderNoteEditorLinks() {
    const items = ctx.getState().items;
    const draft = noteEditorDraftNote();
    const links = core.noteCardLinks(draft, items);
    const query = ctx.byId("noteLinkSearch").value;
    // Only an exclusion that still switches something off is worth showing.
    const excluded = core.normalizeNoteLinks(noteEditorExcluded).filter(link => {
      const item = core.cardByLink(items, link);
      const needle = item ? core.autoLinkNeedle(item) : "";
      return Boolean(needle) && draft.body.includes(needle);
    });
    ctx.applyPagePatch(renderNoteLinkEditor({
      links,
      excluded,
      query,
      results: core.searchLinkableCards(items, query, { exclude: links.filter(link => link.item) }),
      helpers: ctx.renderHelpers()
    }));
  }

  function renderNotes() {
    // The note being read can disappear underneath us (deleted on another
    // device and synced in, or a backup loaded): fall back to the list.
    if (notesView === "read" && !noteById(activeNoteId)) {
      notesView = "list";
      activeNoteId = null;
    }
    const note = notesView === "read" ? noteById(activeNoteId) : null;
    const rendered = note ? renderMarkdown(note.body, { cardKind: wikiLinkKind }) : null;
    noteHeadings = rendered ? rendered.headings : [];
    const searchTerm = ctx.getSearchTerm();
    const matching = core.visibleNotes(allNotes(), searchTerm, noteSort);
    const paged = paginate(matching, ctx.getPageIndex("notes"), ctx.pageSizeFor("notes"));
    ctx.setPageIndex("notes", paged.page);
    ctx.applyPagePatch(renderNotesPage({
      view: notesView,
      notes: paged.pageItems,
      total: allNotes().length,
      matched: matching.length,
      sort: noteSort,
      pagination: paginationControls({ page: paged.page, totalPages: paged.totalPages, pageName: "notes" }),
      note,
      rendered,
      searchTerm,
      linksFor: noteLinksFor,
      quizFor: noteQuizFor,
      helpers: ctx.renderHelpers()
    }));
    if (notesView === "edit") {
      // Cards may have been registered or deleted since the editor opened.
      renderNoteEditorLinks();
    }
    if (ctx.getCurrentPage() === "notes") {
      ctx.renderToc("notes");
    }
  }

  function sameNoteLink(left, right) {
    return core.noteLinkKey(left) === core.noteLinkKey(right);
  }

  function loadNoteDraft() {
    try {
      const parsed = JSON.parse(localStorage.getItem(NOTE_DRAFT_STORAGE_KEY) || "null");
      if (parsed && typeof parsed === "object" && typeof parsed.body === "string") {
        return {
          noteId: String(parsed.noteId || ""),
          title: String(parsed.title || ""),
          body: parsed.body,
          links: core.normalizeNoteLinks(parsed.links),
          excludedLinks: core.normalizeNoteLinks(parsed.excludedLinks)
        };
      }
    } catch {
      // localStorage unavailable or a malformed value - there is no draft.
    }
    return null;
  }

  // `noteId` is "" for a note that has never been saved, so a draft of a new
  // note is offered again the next time 새 노트 is pressed.
  function saveNoteDraft() {
    if (notesView !== "edit") {
      return;
    }
    try {
      localStorage.setItem(NOTE_DRAFT_STORAGE_KEY, JSON.stringify({
        noteId: noteEditorIsNew ? "" : activeNoteId,
        title: ctx.byId("noteTitleInput").value,
        body: ctx.byId("noteBodyInput").value,
        links: noteEditorLinks,
        excludedLinks: noteEditorExcluded
      }));
    } catch {
      // Ignore write failures - the draft just won't survive a reload.
    }
  }

  function clearNoteDraft() {
    try {
      localStorage.removeItem(NOTE_DRAFT_STORAGE_KEY);
    } catch {
      // Nothing to clear.
    }
  }

  function noteEditorLinksChanged() {
    hideNoteCardPopover();
    saveNoteDraft();
    renderNoteEditorLinks();
  }

  function addNoteEditorLink(link) {
    noteEditorExcluded = noteEditorExcluded.filter(candidate => !sameNoteLink(candidate, link));
    noteEditorLinks = core.normalizeNoteLinks([...noteEditorLinks, link]);
    ctx.byId("noteLinkSearch").value = "";
    noteEditorLinksChanged();
    ctx.byId("noteLinkSearch").focus();
  }

  // A hand-added link is simply dropped; an auto-detected one would come
  // straight back, so it is remembered as excluded instead.
  function removeNoteEditorLink(link, origin) {
    noteEditorLinks = noteEditorLinks.filter(candidate => !sameNoteLink(candidate, link));
    if (origin === "auto") {
      noteEditorExcluded = core.normalizeNoteLinks([...noteEditorExcluded, link]);
    }
    noteEditorLinksChanged();
  }

  function restoreNoteEditorLink(link) {
    noteEditorExcluded = noteEditorExcluded.filter(candidate => !sameNoteLink(candidate, link));
    noteEditorLinksChanged();
  }

  function scrollNotesToTop() {
    ctx.byId("notes")?.scrollIntoView({ block: "start" });
  }

  function showNotesList() {
    notesView = "list";
    activeNoteId = null;
    renderNotes();
    scrollNotesToTop();
  }

  function openNote(id) {
    if (!noteById(id)) {
      return;
    }
    notesView = "read";
    activeNoteId = id;
    renderNotes();
    scrollNotesToTop();
  }

  function selectNoteForReturn(noteId) {
    if (notesView !== "edit") {
      const note = noteById(noteId);
      notesView = note ? "read" : "list";
      activeNoteId = note ? note.id : null;
    }
  }

  function setNoteEditorStatus(message, { draft = false } = {}) {
    ctx.byId("noteEditorStatusText").textContent = message;
    ctx.byId("noteDiscardDraftBtn").hidden = !draft;
    ctx.byId("noteEditorStatus").hidden = !message;
  }

  function renderNotePreview() {
    const body = ctx.byId("noteBodyInput").value;
    ctx.byId("notePreview").innerHTML = body.trim()
      ? renderMarkdown(body, { cardKind: wikiLinkKind }).html
      : `<p class="muted">본문을 입력하면 여기에 미리보기가 나타납니다.</p>`;
  }

  function fillNoteEditor({ title = "", body = "", links = [], excludedLinks = [] }) {
    ctx.byId("noteTitleInput").value = title || "";
    ctx.byId("noteBodyInput").value = body || "";
    ctx.byId("noteLinkSearch").value = "";
    noteEditorLinks = core.normalizeNoteLinks(links);
    noteEditorExcluded = core.normalizeNoteLinks(excludedLinks);
    renderNotePreview();
    renderNoteEditorLinks();
  }

  // 편집/미리보기 toggle. Only matters on narrow screens; wide screens show
  // both panes side by side regardless of the selected one.
  function setNoteEditorPane(pane) {
    const active = pane === "preview" ? "preview" : "write";
    ctx.byId("noteEditor").dataset.pane = active;
    document.querySelectorAll("[data-note-pane]").forEach(tab => {
      const selected = tab.dataset.notePane === active;
      tab.classList.toggle("active", selected);
      tab.setAttribute("aria-selected", String(selected));
    });
  }

  // Opens the editor on an existing note, or on a blank one when `id` matches
  // no note. A leftover draft for the same note is restored instead of the
  // stored text - that is the whole point of keeping it.
  function openNoteEditor(id) {
    const note = id ? noteById(id) : null;
    noteEditorIsNew = !note;
    activeNoteId = note ? note.id : ctx.nextId("note");
    const draft = loadNoteDraft();
    const restoreDraft = Boolean(draft)
      && draft.noteId === (note ? note.id : "")
      && core.noteDraftIsDirty(note, draft);
    ctx.byId("noteEditorHeading").textContent = note ? "노트 수정" : "새 노트";
    fillNoteEditor(restoreDraft ? draft : (note || {}));
    setNoteEditorStatus(restoreDraft ? "저장하지 않은 초안을 불러왔습니다." : "", { draft: restoreDraft });
    setNoteEditorPane("write");
    notesView = "edit";
    renderNotes();
    scrollNotesToTop();
    ctx.byId(note ? "noteBodyInput" : "noteTitleInput").focus();
  }

  function noteEditorIsDirty() {
    return core.noteDraftIsDirty(noteEditorIsNew ? null : noteById(activeNoteId), {
      title: ctx.byId("noteTitleInput").value,
      body: ctx.byId("noteBodyInput").value,
      links: noteEditorLinks,
      excludedLinks: noteEditorExcluded
    });
  }

  function leaveNoteEditor() {
    hideNoteCardPopover();
    clearNoteDraft();
    setNoteEditorStatus("");
    if (noteEditorIsNew || !noteById(activeNoteId)) {
      notesView = "list";
      activeNoteId = null;
    } else {
      notesView = "read";
    }
    renderNotes();
    scrollNotesToTop();
  }

  async function cancelNoteEdit() {
    if (noteEditorIsDirty()) {
      const confirmed = await ctx.confirmModal.confirm({
        title: "변경 내용 버리기",
        message: "저장하지 않은 변경 내용을 버릴까요?",
        confirmLabel: "버리기",
        cancelLabel: "계속 편집",
        tone: "danger"
      });
      if (!confirmed) {
        return;
      }
    }
    leaveNoteEditor();
  }

  // Throws the restored draft away and goes back to the stored text, staying
  // in the editor.
  function discardNoteDraft() {
    const note = noteEditorIsNew ? null : noteById(activeNoteId);
    clearNoteDraft();
    fillNoteEditor(note || {});
    setNoteEditorStatus("");
    ctx.byId("noteBodyInput").focus();
  }

  async function saveNoteFromEditor(event) {
    event.preventDefault();
    const title = ctx.byId("noteTitleInput").value.trim();
    const body = ctx.byId("noteBodyInput").value;
    if (!title && !body.trim()) {
      setNoteEditorStatus("제목이나 본문을 입력한 뒤 저장하세요.");
      ctx.byId("noteBodyInput").focus();
      return;
    }
    try {
      ctx.setState(await ctx.store.upsertNote({
        id: activeNoteId,
        title,
        body,
        links: noteEditorLinks,
        excludedLinks: noteEditorExcluded
      }, ctx.getSelectedDate()));
    } catch (error) {
      // The draft stays in localStorage, so nothing typed is lost.
      setNoteEditorStatus(`저장하지 못했습니다: ${error?.message || String(error)}`);
      return;
    }
    hideNoteCardPopover();
    clearNoteDraft();
    setNoteEditorStatus("");
    noteEditorIsNew = false;
    notesView = "read";
    invalidate(NOTE_MUTATION_PAGES);
    scrollNotesToTop();
  }

  function closeNoteMenus() {
    document.querySelectorAll("details.notebook-menu[open]").forEach(menu => {
      menu.open = false;
    });
  }

  // The menu list is position: fixed (the list and .main clip overflow, which
  // would cut a menu hanging off the last row): place it under the ⋯ button,
  // right-aligned, or above it when there is no room below.
  function positionNoteMenu(menu) {
    if (!menu.open) {
      return;
    }
    const list = menu.querySelector(".notebook-menu-list");
    const rect = menu.querySelector("summary").getBoundingClientRect();
    const margin = 8;
    const { offsetWidth: width, offsetHeight: height } = list;
    const below = rect.bottom + 4;
    const top = below + height + margin <= window.innerHeight ? below : Math.max(margin, rect.top - height - 4);
    const left = Math.max(margin, Math.min(rect.right - width, window.innerWidth - width - margin));
    list.style.top = `${Math.round(top)}px`;
    list.style.left = `${Math.round(left)}px`;
  }

  async function toggleNotePinned(id) {
    const note = noteById(id);
    if (!note) {
      return;
    }
    ctx.setState(await ctx.store.upsertNote({ id, pinned: !note.pinned }, ctx.getSelectedDate()));
    invalidate(NOTE_MUTATION_PAGES);
  }

  // Saves a copy and leaves the user where they were: the copy shows up in the
  // list (first, under the default sort) rather than opening in the editor.
  async function duplicateNote(id) {
    const note = noteById(id);
    if (!note) {
      return;
    }
    ctx.setState(await ctx.store.upsertNote({ id: ctx.nextId("note"), ...core.duplicateNoteFields(note) }, ctx.getSelectedDate()));
    if (notesView === "read") {
      notesView = "list";
      activeNoteId = null;
    }
    ctx.resetPageIndex("notes");
    invalidate(NOTE_MUTATION_PAGES);
    scrollNotesToTop();
  }

  async function deleteNote(id) {
    const note = noteById(id);
    if (!note) {
      return;
    }
    const displayTitle = core.noteDisplayTitle(note);
    const wasReading = activeNoteId === id && notesView === "read";
    ctx.setState(await ctx.store.deleteNote(id, ctx.getSelectedDate()));
    if (activeNoteId === id && notesView !== "edit") {
      notesView = "list";
      activeNoteId = null;
    }
    invalidate(NOTE_MUTATION_PAGES);
    ctx.showDeleteUndoToast({
      kind: "note",
      label: displayTitle,
      onUndo: async () => {
        ctx.setState(await ctx.store.restoreNote(id, ctx.getSelectedDate()));
        if (wasReading && ctx.getCurrentPage() === "notes" && notesView === "list") {
          notesView = "read";
          activeNoteId = id;
        }
        invalidate(NOTE_MUTATION_PAGES);
      }
    });
  }

  function bindEvents() {
    ctx.byId("newNoteBtn")?.addEventListener("click", () => openNoteEditor(null));
    ctx.byId("noteEditBtn")?.addEventListener("click", () => openNoteEditor(activeNoteId));
    ctx.byId("notePinBtn")?.addEventListener("click", () => toggleNotePinned(activeNoteId));
    ctx.byId("noteDuplicateBtn")?.addEventListener("click", () => duplicateNote(activeNoteId));
    ctx.byId("noteSortSelect")?.addEventListener("change", event => {
      noteSort = core.normalizeNoteSort(event.target.value);
      try {
        localStorage.setItem(NOTE_SORT_STORAGE_KEY, noteSort);
      } catch {
        // The choice just won't survive a reload.
      }
      ctx.resetPageIndex("notes");
      renderNotes();
    });
    // <details> toggle events do not bubble, hence the capture listener.
    document.addEventListener("toggle", event => {
      if (event.target instanceof Element && event.target.matches("details.notebook-menu")) {
        positionNoteMenu(event.target);
      }
    }, true);
    ctx.byId("noteDeleteBtn")?.addEventListener("click", () => deleteNote(activeNoteId));
    ctx.byId("noteCancelBtn")?.addEventListener("click", cancelNoteEdit);
    ctx.byId("noteDiscardDraftBtn")?.addEventListener("click", discardNoteDraft);
    ctx.byId("notesEditView")?.addEventListener("submit", saveNoteFromEditor);
    ctx.byId("notesEditView")?.addEventListener("keydown", event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        ctx.byId("notesEditView").requestSubmit();
      }
    });
    ["noteTitleInput", "noteBodyInput"].forEach(id => {
      ctx.byId(id)?.addEventListener("input", () => {
        saveNoteDraft();
        if (id === "noteBodyInput") {
          renderNotePreview();
          renderNoteEditorLinks();
        }
      });
    });
    ctx.byId("noteLinkSearch")?.addEventListener("input", renderNoteEditorLinks);
    // Enter in the card search must not submit (save) the note.
    ctx.byId("noteLinkSearch")?.addEventListener("keydown", event => {
      if (event.key === "Enter") {
        event.preventDefault();
        ctx.byId("noteLinkResults").querySelector("[data-note-link-add-title]")?.click();
      }
    });
    // The card preview is positioned against the chip that opened it, so it is
    // dismissed rather than left behind when the page moves under it.
    document.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        hideNoteCardPopover();
        closeNoteMenus();
      }
    });
    window.addEventListener("scroll", event => {
      if (!(event.target instanceof Element) || !event.target.closest("#noteCardPopover")) {
        hideNoteCardPopover();
      }
      closeNoteMenus();
    }, true);
    window.addEventListener("resize", () => {
      hideNoteCardPopover();
      closeNoteMenus();
    });
  }

  return {
    getView: () => notesView,
    getActiveNoteId: () => activeNoteId,
    getNoteHeadings: () => noteHeadings,
    allNotes,
    noteById,
    renderNotes,
    renderNoteEditorLinks,
    hideNoteCardPopover,
    toggleNoteCardPopover,
    addNoteEditorLink,
    removeNoteEditorLink,
    restoreNoteEditorLink,
    showNotesList,
    openNote,
    selectNoteForReturn,
    openNoteEditor,
    cancelNoteEdit,
    setNoteEditorPane,
    toggleNotePinned,
    duplicateNote,
    deleteNote,
    closeNoteMenus,
    bindEvents
  };
}
