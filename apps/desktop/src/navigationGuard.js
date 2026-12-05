const { APP_HOST, APP_SCHEME } = require("./appProtocol");

// Allows only http(s) URLs to be handed off to the OS browser. Everything else
// (file:, javascript:, data:, custom OS URI handlers, app:, malformed strings)
// is rejected before shell.openExternal() is ever called.
function safeExternalUrl(rawUrl) {
  const value = String(rawUrl || "").trim();
  if (!value) {
    return "";
  }
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

// Checks whether a navigation stays inside the desktop app's own origin
// (`app://nihongo`). Custom schemes yield `url.origin === "null"` under WHATWG
// URL parsing, so protocol + hostname + empty port are checked directly (same
// rule as resolveAppRequest in appProtocol.js).
function isAppOriginUrl(rawUrl) {
  const value = String(rawUrl || "").trim();
  if (!value) {
    return false;
  }
  try {
    const url = new URL(value);
    return url.protocol === `${APP_SCHEME}:` && url.hostname === APP_HOST && !url.port;
  } catch {
    return false;
  }
}

// Attaches Electron window-open and navigation guards to a BrowserWindow's
// webContents:
//   - target="_blank" / window.open(): never spawns a new Electron window;
//     valid http(s) links are forwarded to the OS default browser.
//   - will-navigate / will-redirect: allows in-app `app://nihongo` navigations,
//     blocks everything else and forwards valid http(s) links to the OS browser.
function attachNavigationGuards(webContents, { openExternal, warn = console.warn } = {}) {
  function openIfSafeExternal(rawUrl) {
    const safeUrl = safeExternalUrl(rawUrl);
    if (!safeUrl || typeof openExternal !== "function") {
      return false;
    }
    try {
      Promise.resolve(openExternal(safeUrl)).catch(error => {
        warn("외부 링크 열기에 실패했습니다:", error);
      });
    } catch (error) {
      warn("외부 링크 열기에 실패했습니다:", error);
    }
    return true;
  }

  webContents.setWindowOpenHandler(({ url } = {}) => {
    openIfSafeExternal(url);
    return { action: "deny" };
  });

  const guardNavigation = (event, url) => {
    if (isAppOriginUrl(url)) {
      return;
    }
    event?.preventDefault?.();
    openIfSafeExternal(url);
  };

  webContents.on("will-navigate", guardNavigation);
  webContents.on("will-redirect", guardNavigation);
}

module.exports = {
  safeExternalUrl,
  isAppOriginUrl,
  attachNavigationGuards
};
