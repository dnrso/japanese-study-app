export function isGlobalSearchShortcut(event) {
  if (!event || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) {
    return false;
  }
  const key = String(event.key || "").toLowerCase();
  if (key === "f") {
    return true;
  }
  // Handle non-Latin IME layouts (e.g. Korean "ㄹ" or IME "Process") without
  // misfiring on alternative Latin layouts such as Dvorak/Colemak.
  return event.code === "KeyF" && !/^[a-z]$/.test(key);
}

export function createGlobalKeydownHandler({
  hasOpenDialog = () => false,
  getSearchInput = () => null,
  getSearchTerm = () => "",
  clearSearch = () => {},
  isEditingNote = () => false,
  canUndoReview = () => false,
  undoReview = () => {},
  hasDeleteUndo = () => false,
  triggerDeleteUndo = () => {},
  openAddWordDialog = () => {}
} = {}) {
  return function handleGlobalKeydown(event) {
    if (!event || event.defaultPrevented) {
      return;
    }

    const dialogOpen = hasOpenDialog();

    if (event.key === "Escape" && !dialogOpen) {
      const searchInputEl = getSearchInput();
      if (searchInputEl && (event.target === searchInputEl ? searchInputEl.value : getSearchTerm())) {
        event.preventDefault();
        clearSearch();
        searchInputEl.focus();
        return;
      }
    }

    if (isGlobalSearchShortcut(event) && !dialogOpen) {
      const searchInputEl = getSearchInput();
      if (searchInputEl) {
        event.preventDefault();
        searchInputEl.focus();
        searchInputEl.select?.();
      }
      return;
    }

    if ((event.ctrlKey || event.metaKey) && String(event.key || "").toLowerCase() === "z"
      && !dialogOpen
      && !isEditingNote()
      && !event.target?.closest?.("input, textarea, select, [contenteditable='true']")) {
      if (canUndoReview()) {
        event.preventDefault();
        undoReview();
      } else if (hasDeleteUndo()) {
        event.preventDefault();
        triggerDeleteUndo();
      }
      return;
    }

    if (event.ctrlKey && String(event.key || "").toLowerCase() === "n" && !dialogOpen) {
      event.preventDefault();
      openAddWordDialog();
    }
  };
}
