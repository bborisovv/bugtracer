import { redactBody, redactHeaders, redactText, redactUrl } from "../lib/redactor.js";

// Keep separate caps so a burst in one category doesn't evict the other.
const MAX_ERRORS = 50;
const MAX_REQUESTS = 50;
const BADGE_COLOR = "#d93025";
const ORIGINS_KEY = "enabledOrigins";
const SCRIPT_IDS = ["bugtracer-page-hook", "bugtracer-content"];

const tabKey = (tabId) => `tab:${tabId}`;
const tabQueues = new Map();
let syncQueue = Promise.resolve();

function toHostPattern(raw) {
  if (typeof raw !== "string") return null;
  try {
    const parsed = new URL(raw.replace(/\/\*$/, ""));
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return `${parsed.protocol}//${parsed.hostname}/*`;
  } catch {
    return null;
  }
}

function toHostPatterns(list = []) {
  return [...new Set(list.map(toHostPattern).filter(Boolean))];
}

function redactError(payload) {
  return {
    kind: payload.kind || "error",
    message: redactText(payload.message || ""),
    source: redactUrl(payload.source || ""),
    line: payload.line || 0,
    col: payload.col || 0,
    timestamp: payload.timestamp || new Date().toISOString(),
  };
}

function redactRequest(payload) {
  return {
    method: (payload.method || "GET").toUpperCase(),
    url: redactUrl(payload.url || ""),
    status: Number(payload.status) || 0,
    statusText: redactText(payload.statusText || ""),
    ...(payload.isGraphqlError ? { isGraphqlError: true } : {}),
    durationMs: Number(payload.durationMs) || 0,
    requestHeaders: redactHeaders(payload.requestHeaders),
    requestBody: redactBody(payload.requestBody || ""),
    responsePreview: redactBody(payload.responsePreview || ""),
    timestamp: payload.timestamp || new Date().toISOString(),
  };
}

async function updateBadge(tabId, count) {
  await chrome.action.setBadgeBackgroundColor({ tabId, color: BADGE_COLOR });
  await chrome.action.setBadgeText({ tabId, text: count > 0 ? String(count) : "" });
}

function enqueue(tabId, task) {
  const prev = tabQueues.get(tabId) || Promise.resolve();
  const next = prev.then(task).finally(() => {
    if (tabQueues.get(tabId) === next) tabQueues.delete(tabId);
  });
  tabQueues.set(tabId, next);
  return next;
}

async function clearTab(tabId) {
  return enqueue(tabId, async () => {
    await chrome.storage.session.remove(tabKey(tabId));
    await updateBadge(tabId, 0);
  });
}

async function recordEvent(tabId, kind, payload) {
  const key = tabKey(tabId);
  return enqueue(tabId, async () => {
    const stored = await chrome.storage.session.get(key);
    const data = stored[key] || { errors: [], requests: [] };

    if (kind === "error") {
      data.errors.push(redactError(payload));
      if (data.errors.length > MAX_ERRORS) data.errors = data.errors.slice(-MAX_ERRORS);
    } else if (kind === "request") {
      data.requests.push(redactRequest(payload));
      if (data.requests.length > MAX_REQUESTS) data.requests = data.requests.slice(-MAX_REQUESTS);
    }

    await chrome.storage.session.set({ [key]: data });
    await updateBadge(tabId, data.errors.length + data.requests.length);
  });
}

async function applyContentScripts() {
  const { [ORIGINS_KEY]: stored = [] } = await chrome.storage.local.get(ORIGINS_KEY);
  const origins = toHostPatterns(stored);
  if (origins.length !== stored.length || origins.some((o, i) => o !== stored[i])) {
    await chrome.storage.local.set({ [ORIGINS_KEY]: origins });
  }

  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: SCRIPT_IDS });
  if (existing.length > 0) {
    await chrome.scripting.unregisterContentScripts({ ids: existing.map((s) => s.id) });
  }
  if (origins.length === 0) return;

  await chrome.scripting.registerContentScripts([
    {
      id: SCRIPT_IDS[0],
      matches: origins,
      js: ["src/content/page-hook.js"],
      runAt: "document_start",
      world: "MAIN",
      persistAcrossSessions: true,
    },
    {
      id: SCRIPT_IDS[1],
      matches: origins,
      js: ["src/content/content.js"],
      runAt: "document_start",
      world: "ISOLATED",
      persistAcrossSessions: true,
    },
  ]);
}

function syncContentScripts() {
  syncQueue = syncQueue.then(applyContentScripts, applyContentScripts);
  return syncQueue;
}

async function injectMatchingTabs(patterns) {
  if (patterns.length === 0) return;
  const tabs = await chrome.tabs.query({ url: patterns });
  await Promise.all(tabs.map(async (tab) => {
    if (tab.id == null) return;
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["src/content/page-hook.js"],
      world: "MAIN",
    }).catch(() => {});
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["src/content/content.js"],
      world: "ISOLATED",
    }).catch(() => {});
  }));
}

async function enableOrigins(rawOrigins = []) {
  const added = toHostPatterns(rawOrigins);
  if (added.length === 0) return;
  const { [ORIGINS_KEY]: stored = [] } = await chrome.storage.local.get(ORIGINS_KEY);
  const merged = toHostPatterns([...stored, ...added]);
  await chrome.storage.local.set({ [ORIGINS_KEY]: merged });
  await syncContentScripts();
  await injectMatchingTabs(added);
}

async function disableOrigins(rawOrigins = []) {
  const removed = new Set(toHostPatterns(rawOrigins));
  if (removed.size === 0) return;
  const { [ORIGINS_KEY]: stored = [] } = await chrome.storage.local.get(ORIGINS_KEY);
  const remaining = toHostPatterns(stored).filter((origin) => !removed.has(origin));
  await chrome.storage.local.set({ [ORIGINS_KEY]: remaining });
  await syncContentScripts();
}

chrome.runtime.onInstalled.addListener(() => { syncContentScripts(); });
chrome.runtime.onStartup.addListener(() => { syncContentScripts(); });

// Chrome closes the extension popup when chrome.permissions.request() opens its prompt,
// so persist, register and inject from permissions.onAdded in the service worker.
chrome.permissions.onAdded.addListener((permissions) => {
  if (permissions.origins?.length) enableOrigins(permissions.origins);
});

chrome.permissions.onRemoved.addListener((permissions) => {
  if (permissions.origins?.length) disableOrigins(permissions.origins);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") clearTab(tabId);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.session.remove(tabKey(tabId));
  tabQueues.delete(tabId);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "BUGTRACER_EVENT" && sender.tab?.id != null) {
    recordEvent(sender.tab.id, msg.kind, msg.payload).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg?.type === "BUGTRACER_GET_DATA" && msg.tabId != null) {
    const key = tabKey(msg.tabId);
    chrome.storage.session.get(key).then((stored) => {
      sendResponse(stored[key] || { errors: [], requests: [] });
    });
    return true;
  }
  if (msg?.type === "BUGTRACER_CLEAR_TAB" && msg.tabId != null) {
    clearTab(msg.tabId).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg?.type === "BUGTRACER_ENABLE_ORIGINS") {
    enableOrigins(msg.origins).then(
      () => sendResponse({ ok: true }),
      (err) => sendResponse({ ok: false, error: err.message }),
    );
    return true;
  }
  if (msg?.type === "BUGTRACER_DISABLE_ORIGINS") {
    disableOrigins(msg.origins).then(
      () => sendResponse({ ok: true }),
      (err) => sendResponse({ ok: false, error: err.message }),
    );
    return true;
  }
  if (msg?.type === "BUGTRACER_SYNC_SCRIPTS") {
    syncContentScripts().then(
      () => sendResponse({ ok: true }),
      (err) => sendResponse({ ok: false, error: err.message }),
    );
    return true;
  }
});
