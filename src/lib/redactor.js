const REDACTED = "[REDACTED]";

const SENSITIVE_HEADERS = new Set([
  "authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "x-goog-api-key",
  "x-server-token",
  "x-auth-token",
  "proxy-authorization",
]);

const SENSITIVE_PARAMS = new Set([
  "token",
  "access_token",
  "api_key",
  "apikey",
  "key",
  "secret",
  "password",
  "auth",
  "jwt",
  "sid",
  "headers",
]);

const SENSITIVE_PARAM_RE = /^\$?httpheaders$/i;

function isSensitiveParam(name) {
  const lower = name.toLowerCase();
  return (
    SENSITIVE_PARAMS.has(lower) ||
    SENSITIVE_PARAM_RE.test(lower) ||
    lower.includes("session") ||
    lower.includes("sessid")
  );
}

function safeDecode(raw) {
  try {
    return decodeURIComponent(raw.replace(/\+/g, " "));
  } catch {
    // Keep raw text if percent-encoding is malformed.
    return raw;
  }
}

const SENSITIVE_KEYS = new Set([
  "password",
  "passwd",
  "secret",
  "token",
  "access_token",
  "refresh_token",
  "apikey",
  "api_key",
  "authorization",
  "creditcard",
  "cvv",
]);

// Bound multi-line PEM length to avoid ReDoS on unclosed blocks.
const PEM_PRIVATE_KEY_RE = /-----BEGIN [A-Z0-9 ]{0,32}PRIVATE KEY-----[\s\S]{0,16384}?-----END [A-Z0-9 ]{0,32}PRIVATE KEY-----/g;
// Insert literal [REDACTED] rather than percent-encoding it to %5BREDACTED%5D.
const URL_AUTH_RE = /([a-z][a-z0-9+.-]*:\/\/)([^/\s?#@:]+)(?::([^/\s?#@]*))?@/gi;
const BEARER_RE = /\b(Bearer)\s+(?!\[REDACTED\])[^\s"',;)]+/gi;
// Match high-signal prefixes instead of entropy to avoid false positives on UUIDs, trace IDs and hashes.
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const GOOGLE_API_KEY_RE = /\bAIza[0-9A-Za-z_-]{20,}/g;
const AWS_KEY_RE = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g;
const GITHUB_TOKEN_RE = /\b(?:(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g;
const STRIPE_KEY_RE = /\b(?:(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9]{20,})\b/g;
const SLACK_TOKEN_RE = /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g;
const LLM_KEY_RE = /\bsk-(?:proj|ant)-[A-Za-z0-9_-]{20,}\b/g;
const SAPISID_HASH_RE = /\b(SAPISID(?:1P|3P)?HASH)\s+(?!\[REDACTED\])[0-9]+_[0-9A-Za-z_]+/gi;
const INLINE_SECRET_RE = /\b(api_key|apikey|api-key|x-api-key|x-goog-api-key|x-server-token|x-auth-token|access_token|refresh_token|client_secret|token|secret|password|passwd|auth|jwt)(["']?\s*[:=]\s*)(["']?)(?!(?:Bearer\s+)?\[REDACTED\])([^\s"',;)}&\]]+)(\3|$)/gi;
const EMBEDDED_SECRET_VAL_RE = /(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-goog-api-key|x-server-token|x-auth-token)\s*:|\bSAPISID(?:1P|3P)?HASH\b|\bAIza[0-9A-Za-z_-]{20,}|\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b|\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\b(?:(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b|\b(?:(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9]{20,})\b|\bxox[baprs]-[A-Za-z0-9-]{10,}\b|\bsk-(?:proj|ant)-[A-Za-z0-9_-]{20,}\b/i;
const AUTH_SCHEME_RE = /^(Bearer|Basic)\s+.+$/i;

export function redactText(text) {
  if (typeof text !== "string") return text ?? "";
  return text
    .replace(PEM_PRIVATE_KEY_RE, REDACTED)
    .replace(URL_AUTH_RE, (_, scheme, _user, pass) =>
      pass !== undefined ? `${scheme}${REDACTED}:${REDACTED}@` : `${scheme}${REDACTED}@`)
    .replace(BEARER_RE, "$1 [REDACTED]")
    .replace(JWT_RE, REDACTED)
    .replace(SAPISID_HASH_RE, "$1 [REDACTED]")
    .replace(GOOGLE_API_KEY_RE, REDACTED)
    .replace(AWS_KEY_RE, REDACTED)
    .replace(GITHUB_TOKEN_RE, REDACTED)
    .replace(STRIPE_KEY_RE, REDACTED)
    .replace(SLACK_TOKEN_RE, REDACTED)
    .replace(LLM_KEY_RE, REDACTED)
    .replace(INLINE_SECRET_RE, `$1$2$3${REDACTED}$5`);
}

export function redactHeaders(headers) {
  if (!headers || typeof headers !== "object") return {};
  const out = {};
  for (const [key, rawValue] of Object.entries(headers)) {
    const value = String(rawValue ?? "");
    if (SENSITIVE_HEADERS.has(key.toLowerCase())) {
      const scheme = value.match(AUTH_SCHEME_RE)?.[1];
      out[key] = scheme ? `${scheme} ${REDACTED}` : REDACTED;
    } else {
      out[key] = redactText(value);
    }
  }
  return out;
}

export function redactUrl(url) {
  if (typeof url !== "string" || !url) return url ?? "";
  const hashIdx = url.indexOf("#");
  const hash = hashIdx >= 0 ? redactText(url.slice(hashIdx)) : "";
  const beforeHash = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
  const queryIdx = beforeHash.indexOf("?");
  if (queryIdx < 0) return redactText(beforeHash) + hash;

  const base = redactText(beforeHash.slice(0, queryIdx));
  const query = beforeHash.slice(queryIdx + 1);
  const redactedQuery = query
    .split("&")
    .map((part) => {
      if (!part) return part;
      const eqIdx = part.indexOf("=");
      if (eqIdx < 0) return part;
      const rawKey = part.slice(0, eqIdx);
      const rawVal = part.slice(eqIdx + 1);
      const decodedKey = safeDecode(rawKey);
      if (isSensitiveParam(decodedKey)) {
        return `${rawKey}=${REDACTED}`;
      }
      const decodedVal = safeDecode(rawVal);
      if (EMBEDDED_SECRET_VAL_RE.test(decodedVal)) {
        return `${rawKey}=${REDACTED}`;
      }
      return `${rawKey}=${redactText(rawVal)}`;
    })
    .join("&");

  return `${base}?${redactedQuery}${hash}`;
}

function redactValue(value, seen = new WeakSet()) {
  if (Array.isArray(value)) {
    if (seen.has(value)) return "[Circular]";
    seen.add(value);
    const out = value.map((item) => redactValue(item, seen));
    seen.delete(value);
    return out;
  }
  if (value && typeof value === "object") {
    if (seen.has(value)) return "[Circular]";
    seen.add(value);
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEYS.has(k.toLowerCase()) ? REDACTED : redactValue(v, seen);
    }
    seen.delete(value);
    return out;
  }
  return typeof value === "string" ? redactText(value) : value;
}

export function redactBody(body) {
  if (body == null || body === "") return body;
  if (typeof body === "object") return redactValue(body);
  if (typeof body !== "string") return body;

  const trimmed = body.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.stringify(redactValue(JSON.parse(trimmed)));
    } catch {
      // Not valid JSON; fall through to inline text redaction.
    }
  }
  return redactText(body);
}
