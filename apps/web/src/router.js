const ROUTE_HASH_PREFIX = "#/";
const ROUTE_HASH_PATTERN = /^#\/([a-z0-9-]+)$/i;

// Parses `#/<pageId>` hashes while ignoring in-page TOC anchors (`#home-overview`,
// `#note-heading-1`) and OAuth implicit fragments (`#access_token=...`).
export function parsePageFromHash(hash, validPages = []) {
  const match = ROUTE_HASH_PATTERN.exec(String(hash || "").trim());
  if (!match) {
    return null;
  }
  const pageId = match[1];
  if (validPages.length && !validPages.includes(pageId)) {
    return null;
  }
  return pageId;
}

export function formatPageHash(pageId) {
  return `${ROUTE_HASH_PREFIX}${pageId}`;
}

// Hash + History API router for the single-page shell. Uses `#/<pageId>` so
// reloads restore the active tab and browser/Android Back steps through tab
// history cleanly across web, GitHub Pages subpaths, Electron `app://`, and
// Capacitor WebView without colliding with `#section-id` TOC links.
export function createRouter({
  pageIds = [],
  defaultPage = "home",
  windowRef = globalThis.window,
  historyRef = windowRef?.history,
  onRouteChange = () => {}
} = {}) {
  const validPages = [...pageIds];
  const validSet = new Set(validPages);

  function isValidPage(pageId) {
    return Boolean(pageId) && (!validSet.size || validSet.has(pageId));
  }

  function resolveInitialPage() {
    const fromHash = parsePageFromHash(windowRef?.location?.hash, validPages);
    if (fromHash && isValidPage(fromHash)) {
      return fromHash;
    }
    return isValidPage(defaultPage) ? defaultPage : (validPages[0] || defaultPage);
  }

  let currentPage = resolveInitialPage();

  function writeHistory(pageId, { replace = false } = {}) {
    if (!historyRef) {
      return;
    }
    const targetHash = formatPageHash(pageId);
    try {
      if (replace) {
        historyRef.replaceState?.({ pageId }, "", targetHash);
      } else {
        historyRef.pushState?.({ pageId }, "", targetHash);
      }
    } catch {
      // Opaque origins or restricted test environments: navigation still works in-memory.
    }
  }

  function navigate(pageId, { replace = false, force = false, notify = true } = {}) {
    if (!isValidPage(pageId)) {
      return false;
    }
    const unchanged = pageId === currentPage;
    currentPage = pageId;
    writeHistory(pageId, { replace: replace || unchanged });
    if (notify) {
      onRouteChange(pageId, { force, fromHistory: false });
    }
    return true;
  }

  function handlePopState(event) {
    const candidate = event?.state?.pageId || parsePageFromHash(windowRef?.location?.hash, validPages);
    if (!isValidPage(candidate) || candidate === currentPage) {
      return;
    }
    currentPage = candidate;
    onRouteChange(candidate, { force: false, fromHistory: true });
  }

  function bind() {
    // Only stamp the initial route hash when the URL has no hash (never clobber
    // an OAuth `#access_token=` fragment or an explicit `#/page` deep link).
    const existingHash = String(windowRef?.location?.hash || "");
    if (!existingHash || parsePageFromHash(existingHash, validPages)) {
      writeHistory(currentPage, { replace: true });
    }
    windowRef?.addEventListener?.("popstate", handlePopState);
    return () => {
      windowRef?.removeEventListener?.("popstate", handlePopState);
    };
  }

  return {
    getCurrentPage: () => currentPage,
    navigate,
    bind
  };
}
