import { formatCurl, formatJiraWiki, formatMarkdown } from "../lib/formatter.js";

const ORIGINS_KEY = "enabledOrigins";
const FORMAT_KEY = "reportFormat";
const THEME_KEY = "theme";

const el = {
  themeToggle: document.getElementById("theme-toggle"),
  statusPill: document.getElementById("status-pill"),
  unsupported: document.getElementById("unsupported"),
  main: document.getElementById("main"),
  siteOrigin: document.getElementById("site-origin"),
  toggleSite: document.getElementById("toggle-site"),
  fmtMarkdown: document.getElementById("fmt-markdown"),
  fmtJira: document.getElementById("fmt-jira"),
  btnCopy: document.getElementById("btn-copy"),
  btnShot: document.getElementById("btn-shot"),
  btnClear: document.getElementById("btn-clear"),
  tabConsole: document.getElementById("tab-console"),
  tabNetwork: document.getElementById("tab-network"),
  panelConsole: document.getElementById("panel-console"),
  panelNetwork: document.getElementById("panel-network"),
  errorsCount: document.getElementById("errors-count"),
  errorsList: document.getElementById("errors-list"),
  requestsCount: document.getElementById("requests-count"),
  requestsList: document.getElementById("requests-list"),
};

let activeTab = null;
let hostPattern = null;
let enabled = false;
let format = "markdown";
let theme = "dark";
let captured = { errors: [], requests: [] };
const expandedKeys = new Set();

function toHostPattern(rawUrl) {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.hostname === "chromewebstore.google.com") return null;
    if (parsed.hostname === "chrome.google.com" && parsed.pathname.startsWith("/webstore")) return null;
    // Chrome match patterns forbid ports, so use hostname for permissions.
    return `${parsed.protocol}//${parsed.hostname}/*`;
  } catch {
    return null;
  }
}

function flash(button, label) {
  const original = button.textContent;
  button.textContent = label;
  setTimeout(() => { button.textContent = original; }, 1200);
}

function fileTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function applyTheme(next) {
  theme = next === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = theme;
  el.themeToggle.setAttribute("aria-checked", String(theme === "light"));
}

function setFormatUI(next) {
  format = next === "jira" ? "jira" : "markdown";
  el.fmtMarkdown.classList.toggle("active", format === "markdown");
  el.fmtJira.classList.toggle("active", format === "jira");
}

function setEnabledUI(isOn) {
  enabled = isOn;
  el.statusPill.textContent = isOn ? "Active" : "Off";
  el.statusPill.className = `pill ${isOn ? "on" : "off"}`;
  el.toggleSite.textContent = isOn ? "Disable on this site" : "Enable on this site";
  el.toggleSite.classList.toggle("primary", !isOn);
}

function setActiveTab(name) {
  const isNetwork = name === "network";
  el.tabConsole.classList.toggle("active", !isNetwork);
  el.tabConsole.setAttribute("aria-selected", String(!isNetwork));
  el.panelConsole.hidden = isNetwork;

  el.tabNetwork.classList.toggle("active", isNetwork);
  el.tabNetwork.setAttribute("aria-selected", String(isNetwork));
  el.panelNetwork.hidden = !isNetwork;

  markExpandableCards();
}

function markExpandableCards() {
  const visiblePanel = el.panelNetwork.hidden ? el.panelConsole : el.panelNetwork;
  for (const li of visiblePanel.querySelectorAll(".item")) {
    const isExpanded = li.classList.contains("expanded");
    const bodyEl = li.querySelector(".item-body");
    const overflows = bodyEl ? bodyEl.scrollHeight > bodyEl.clientHeight + 1 : false;
    const expandable = isExpanded || overflows;
    li.classList.toggle("is-expandable", expandable);
    if (expandable) {
      li.title = "Click to expand / collapse";
    } else {
      li.removeAttribute("title");
    }
  }
}

function renderList(listEl, countEl, tabEl, items, makeRow) {
  countEl.textContent = String(items.length);
  tabEl.classList.toggle("has-items", items.length > 0);
  listEl.innerHTML = "";
  if (items.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = "None captured.";
    listEl.append(empty);
    return;
  }
  for (let i = items.length - 1; i >= 0; i--) {
    listEl.append(makeRow(items[i], i));
  }
}

function makeExpandableCard(li, key) {
  li.className = expandedKeys.has(key) ? "item expanded is-expandable" : "item";
  li.addEventListener("click", () => {
    if (!li.classList.contains("is-expandable")) return;
    if (window.getSelection()?.toString()) return;
    if (expandedKeys.has(key)) {
      expandedKeys.delete(key);
      li.classList.remove("expanded");
    } else {
      expandedKeys.add(key);
      li.classList.add("expanded");
    }
  });
  return li;
}

function makeChevron() {
  const ns = "http://www.w3.org/2000/svg";
  const span = document.createElement("span");
  span.className = "chevron";
  span.setAttribute("aria-hidden", "true");
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.25");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "m6 9 6 6 6-6");
  svg.append(path);
  span.append(svg);
  return span;
}

function renderData() {
  renderList(el.errorsList, el.errorsCount, el.tabConsole, captured.errors, (err, idx) => {
    const key = `err:${idx}:${err.timestamp || ""}`;
    const li = makeExpandableCard(document.createElement("li"), key);
    const head = document.createElement("div");
    head.className = "item-head";
    const tag = document.createElement("span");
    tag.className = "status";
    tag.textContent = err.kind;
    const body = document.createElement("div");
    body.className = "item-body";
    body.textContent = err.message;
    head.append(tag, makeChevron());
    li.append(head, body);
    return li;
  });

  renderList(el.requestsList, el.requestsCount, el.tabNetwork, captured.requests, (req, idx) => {
    const key = `req:${idx}:${req.timestamp || ""}`;
    const li = makeExpandableCard(document.createElement("li"), key);
    const head = document.createElement("div");
    head.className = "item-head";
    const meta = document.createElement("div");
    meta.className = "item-meta";

    const method = document.createElement("span");
    method.className = "method";
    method.textContent = req.method;
    const status = document.createElement("span");
    status.className = req.isGraphqlError ? "status gql" : "status";
    if (req.status === 0) {
      status.textContent = "ERR";
    } else if (req.isGraphqlError) {
      status.textContent = `${req.status} GQL`;
      status.title = "HTTP 200 GraphQL Error";
    } else {
      status.textContent = String(req.status);
    }
    const dur = document.createElement("span");
    dur.className = "duration";
    dur.textContent = `${req.durationMs}ms`;
    meta.append(method, status, dur);

    const right = document.createElement("div");
    right.className = "item-head-right";

    const copyCurl = document.createElement("button");
    copyCurl.type = "button";
    copyCurl.className = "btn tiny";
    copyCurl.textContent = "Copy cURL";
    copyCurl.addEventListener("click", async (event) => {
      event.stopPropagation();
      await navigator.clipboard.writeText(formatCurl(req));
      flash(copyCurl, "Copied");
    });
    right.append(copyCurl, makeChevron());

    const body = document.createElement("div");
    body.className = "item-body";
    body.textContent = req.url;

    head.append(meta, right);
    li.append(head, body);
    return li;
  });

  markExpandableCards();
}

async function loadData() {
  captured = await chrome.runtime.sendMessage({ type: "BUGTRACER_GET_DATA", tabId: activeTab.id });
  renderData();
}

async function getViewport() {
  if (!enabled) return "N/A";
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      func: () => `${window.innerWidth}x${window.innerHeight}`,
    });
    return res?.result || "N/A";
  } catch {
    return "N/A";
  }
}

el.themeToggle.addEventListener("click", async () => {
  applyTheme(theme === "dark" ? "light" : "dark");
  await chrome.storage.local.set({ [THEME_KEY]: theme });
});

el.tabConsole.addEventListener("click", () => setActiveTab("console"));
el.tabNetwork.addEventListener("click", () => setActiveTab("network"));

el.toggleSite.addEventListener("click", async () => {
  if (!hostPattern) return;
  if (!enabled) {
    // Request permission directly from the click handler to preserve user gesture.
    // The service worker also handles permissions.onAdded because Chrome may close this popup.
    const granted = await chrome.permissions.request({ origins: [hostPattern] });
    if (!granted) return;
    await chrome.runtime.sendMessage({ type: "BUGTRACER_ENABLE_ORIGINS", origins: [hostPattern] });
    setEnabledUI(true);
  } else {
    await chrome.runtime.sendMessage({ type: "BUGTRACER_DISABLE_ORIGINS", origins: [hostPattern] });
    await chrome.permissions.remove({ origins: [hostPattern] });
    setEnabledUI(false);
  }
});

el.fmtMarkdown.addEventListener("click", async () => {
  setFormatUI("markdown");
  await chrome.storage.local.set({ [FORMAT_KEY]: "markdown" });
});

el.fmtJira.addEventListener("click", async () => {
  setFormatUI("jira");
  await chrome.storage.local.set({ [FORMAT_KEY]: "jira" });
});

el.btnCopy.addEventListener("click", async () => {
  const env = {
    url: activeTab.url,
    userAgent: navigator.userAgent,
    viewport: await getViewport(),
    timestamp: new Date().toISOString(),
  };
  const report = format === "jira"
    ? formatJiraWiki({ env, ...captured })
    : formatMarkdown({ env, ...captured });
  await navigator.clipboard.writeText(report);
  flash(el.btnCopy, "Copied");
});

function downloadDataUrl(dataUrl, filename) {
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = filename;
  a.click();
}

el.btnShot.addEventListener("click", async () => {
  const dataUrl = await chrome.tabs.captureVisibleTab(null, { format: "png" });
  const filename = `bugtracer-${fileTimestamp()}.png`;
  const key = `screenshot_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  try {
    // Hand off via session storage so large data URLs stay out of persistent storage.
    await chrome.storage.session.set({ [key]: { dataUrl, filename } });
    const tabOpts = {
      url: chrome.runtime.getURL(`src/editor/editor.html?id=${encodeURIComponent(key)}`),
    };
    if (activeTab) {
      if (typeof activeTab.index === "number") tabOpts.index = activeTab.index + 1;
      if (activeTab.id != null) tabOpts.openerTabId = activeTab.id;
      if (activeTab.windowId != null) tabOpts.windowId = activeTab.windowId;
    }
    await chrome.tabs.create(tabOpts);
  } catch {
    // Fall back to direct download if session storage quota is exceeded.
    await chrome.storage.session.remove(key).catch(() => {});
    downloadDataUrl(dataUrl, filename);
  }
});

el.btnClear.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "BUGTRACER_CLEAR_TAB", tabId: activeTab.id });
  captured = { errors: [], requests: [] };
  expandedKeys.clear();
  renderData();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && activeTab && changes[`tab:${activeTab.id}`]) {
    captured = changes[`tab:${activeTab.id}`].newValue || { errors: [], requests: [] };
    renderData();
  }
});

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab;

  const {
    [FORMAT_KEY]: savedFormat = "markdown",
    [THEME_KEY]: savedTheme = "dark",
    [ORIGINS_KEY]: origins = [],
  } = await chrome.storage.local.get([FORMAT_KEY, THEME_KEY, ORIGINS_KEY]);

  applyTheme(savedTheme);
  setFormatUI(savedFormat);

  hostPattern = toHostPattern(tab?.url);
  if (!tab || !hostPattern) {
    el.main.hidden = true;
    el.unsupported.hidden = false;
    return;
  }

  const parsed = new URL(tab.url);
  el.siteOrigin.textContent = parsed.origin;
  el.siteOrigin.title = parsed.origin;

  const hasPerm = await chrome.permissions.contains({ origins: [hostPattern] });
  if (hasPerm && !origins.includes(hostPattern)) {
    // Backfill storage if Chrome already holds the host permission.
    await chrome.runtime.sendMessage({ type: "BUGTRACER_ENABLE_ORIGINS", origins: [hostPattern] });
  }
  setEnabledUI(hasPerm);
  await loadData();
}

init();
