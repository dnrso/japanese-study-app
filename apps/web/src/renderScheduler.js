// Active-tab lazy render scheduler.
// Instead of re-rendering every hidden page whenever state or search changes,
// callers invalidate affected pages (or all pages); only shared chrome and the
// currently visible page re-render immediately, while hidden pages stay marked
// dirty and flush synchronously when activated.

export function createPageRenderScheduler({
  pageIds = [],
  getActivePage,
  renderChrome = () => {},
  renderPage = () => {}
} = {}) {
  const knownPages = [...pageIds];
  const knownSet = new Set(knownPages);
  const dirtyPages = new Set(knownPages);

  function markAllDirty() {
    knownPages.forEach(pageId => dirtyPages.add(pageId));
  }

  function markDirty(...pages) {
    if (!pages.length) {
      markAllDirty();
      return;
    }
    pages.flat().forEach(pageId => {
      if (!knownSet.size || knownSet.has(pageId)) {
        dirtyPages.add(pageId);
      }
    });
  }

  function isDirty(pageId) {
    return dirtyPages.has(pageId);
  }

  function getDirtyPages() {
    return [...dirtyPages];
  }

  function flushPage(pageId, { force = false } = {}) {
    if (!pageId) {
      return false;
    }
    if (!force && !dirtyPages.has(pageId)) {
      return false;
    }
    dirtyPages.delete(pageId);
    renderPage(pageId);
    return true;
  }

  function renderActive({ force = false } = {}) {
    renderChrome();
    return flushPage(getActivePage(), { force });
  }

  function invalidateAll() {
    markAllDirty();
    return renderActive();
  }

  function invalidatePages(pages) {
    markDirty(pages);
    return renderActive();
  }

  function activatePage(pageId, { force = false } = {}) {
    renderChrome();
    return flushPage(pageId, { force });
  }

  return {
    markAllDirty,
    markDirty,
    isDirty,
    getDirtyPages,
    flushPage,
    renderActive,
    invalidateAll,
    invalidatePages,
    activatePage
  };
}
