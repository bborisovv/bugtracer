import { redactBody, redactHeaders, redactText, redactUrl } from "./redactor.js";

function shellQuote(str) {
  return `'${String(str).replace(/'/g, "'\\''")}'`;
}

function formatEnvLines(env = {}, bold, bullet = "-") {
  return [
    `${bullet} ${bold("URL")}: ${env.url || "N/A"}`,
    `${bullet} ${bold("Browser / OS")}: ${env.userAgent || "N/A"}`,
    `${bullet} ${bold("Viewport")}: ${env.viewport || "N/A"}`,
    `${bullet} ${bold("Timestamp")}: ${env.timestamp || new Date().toISOString()}`,
  ];
}

function groupEntries(items, keyFn) {
  const map = new Map();
  for (const item of items) {
    const key = keyFn(item);
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      map.set(key, { item, count: 1 });
    }
  }
  return [...map.values()];
}

function sectionCountLabel(total, unique) {
  return unique < total ? `${total} total, ${unique} unique` : String(total);
}

const stringifyBody = (body) =>
  typeof body === "object" ? JSON.stringify(redactBody(body)) : redactBody(body || "");

function summarizeHtmlResponse(text) {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!/^<!doctype\s+html\b|^<html\b/i.test(trimmed)) return null;
  const titleMatch = trimmed.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (!titleMatch) return "[HTML response omitted]";
  const title = titleMatch[1].replace(/\s+/g, " ").trim().slice(0, 80);
  return title ? `[HTML response: ${title}]` : "[HTML response omitted]";
}

const errorKey = (err) => `${err.kind || "error"}\0${redactText(err.message || "")}`;

const requestKey = (req) => {
  const statusText = req.statusText || (req.isGraphqlError ? "GraphQL Error" : "");
  const preview = req.isGraphqlError ? stringifyBody(req.responsePreview) : "";
  return `${(req.method || "GET").toUpperCase()}\0${redactUrl(req.url || "")}\0${req.status ?? 0}\0${statusText}\0${stringifyBody(req.requestBody)}\0${preview}`;
};

function requestStatusLabel(req) {
  if (!req.status) return "NETWORK ERROR";
  if (req.isGraphqlError) return `${req.status} ${req.statusText || "GraphQL Error"}`.trim();
  return `${req.status} ${req.statusText || ""}`.trim();
}

function mdFence(content) {
  let maxRun = 0;
  for (const match of String(content).matchAll(/`+/g)) {
    if (match[0].length > maxRun) maxRun = match[0].length;
  }
  return "`".repeat(Math.max(3, maxRun + 1));
}

function escapeJiraCode(content) {
  return String(content).replace(/\{(?=code)/gi, "{\u200B");
}

function repeatSuffix(count) {
  return count > 1 ? ` (×${count})` : "";
}

function formatErrorDetails(err, count = 1) {
  const loc = err.source ? ` (${err.source}${err.line ? `:${err.line}${err.col ? `:${err.col}` : ""}` : ""})` : "";
  return `[${err.timestamp || ""}] ${err.kind || "error"}${loc}${repeatSuffix(count)}\n${redactText(err.message || "")}`;
}

export function formatMarkdown({ env = {}, errors = [], requests = [] } = {}) {
  const groupedErrors = groupEntries(errors, errorKey);
  const groupedRequests = groupEntries(requests, requestKey);

  const lines = [
    "## Bug Report",
    "",
    "### Environment",
    ...formatEnvLines(env, (label) => `**${label}**`, "-"),
    "",
    `### Console Errors (${sectionCountLabel(errors.length, groupedErrors.length)})`,
  ];

  if (groupedErrors.length === 0) {
    lines.push("_None captured._");
  } else {
    for (const { item: err, count } of groupedErrors) {
      const details = formatErrorDetails(err, count);
      const fence = mdFence(details);
      lines.push(`${fence}text`, details, fence);
    }
  }

  lines.push("", `### Failed Network Requests (${sectionCountLabel(requests.length, groupedRequests.length)})`);
  if (groupedRequests.length === 0) {
    lines.push("_None captured._");
  } else {
    for (const { item: req, count } of groupedRequests) {
      const statusLabel = requestStatusLabel(req);
      lines.push(`- **${req.method || "GET"}** \`${redactUrl(req.url)}\` — **${statusLabel}** (${req.durationMs ?? 0}ms)${repeatSuffix(count)}`);
      if (req.requestBody) {
        const body = stringifyBody(req.requestBody);
        const fence = mdFence(body);
        lines.push("  Request body:", `  ${fence}text`, `  ${body}`, `  ${fence}`);
      }
      if (req.responsePreview) {
        const preview = stringifyBody(req.responsePreview);
        const htmlSummary = summarizeHtmlResponse(preview);
        if (htmlSummary) {
          lines.push(`  Response preview: ${htmlSummary}`);
        } else {
          const fence = mdFence(preview);
          lines.push("  Response preview:", `  ${fence}text`, `  ${preview}`, `  ${fence}`);
        }
      }
    }
  }

  return lines.join("\n");
}

export function formatJiraWiki({ env = {}, errors = [], requests = [] } = {}) {
  const groupedErrors = groupEntries(errors, errorKey);
  const groupedRequests = groupEntries(requests, requestKey);

  const lines = [
    "h2. Bug Report",
    "",
    "h3. Environment",
    ...formatEnvLines(env, (label) => `*${label}*`, "*"),
    "",
    `h3. Console Errors (${sectionCountLabel(errors.length, groupedErrors.length)})`,
  ];

  if (groupedErrors.length === 0) {
    lines.push("_None captured._");
  } else {
    for (const { item: err, count } of groupedErrors) {
      lines.push("{code}", escapeJiraCode(formatErrorDetails(err, count)), "{code}");
    }
  }

  lines.push("", `h3. Failed Network Requests (${sectionCountLabel(requests.length, groupedRequests.length)})`);
  if (groupedRequests.length === 0) {
    lines.push("_None captured._");
  } else {
    for (const { item: req, count } of groupedRequests) {
      const statusLabel = requestStatusLabel(req);
      lines.push(`* *${req.method || "GET"}* {{${redactUrl(req.url)}}} — *${statusLabel}* (${req.durationMs ?? 0}ms)${repeatSuffix(count)}`);
      if (req.requestBody) {
        lines.push("Request body:", "{code}", escapeJiraCode(stringifyBody(req.requestBody)), "{code}");
      }
      if (req.responsePreview) {
        const preview = stringifyBody(req.responsePreview);
        const htmlSummary = summarizeHtmlResponse(preview);
        if (htmlSummary) {
          lines.push(`Response preview: ${htmlSummary}`);
        } else {
          lines.push("Response preview:", "{code}", escapeJiraCode(preview), "{code}");
        }
      }
    }
  }

  return lines.join("\n");
}

export function formatCurl(req = {}) {
  const method = (req.method || "GET").toUpperCase();
  const url = redactUrl(req.url || "");
  const headers = redactHeaders(req.requestHeaders);
  const parts = [`curl -X ${shellQuote(method)}`];

  for (const [key, value] of Object.entries(headers)) {
    parts.push(`  -H ${shellQuote(`${key}: ${value}`)}`);
  }

  if (req.requestBody) {
    parts.push(`  --data-raw ${shellQuote(stringifyBody(req.requestBody))}`);
  }

  parts.push(`  ${shellQuote(url)}`);
  return parts.join(" \\\n");
}
