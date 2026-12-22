(() => {
  if (window.__bugtracer_installed__) return;
  window.__bugtracer_installed__ = true;

  const MAX_REQ_BODY = 2048;
  const MAX_RES_PREVIEW = 1024;
  const MAX_GRAPHQL_INSPECT_BYTES = 512 * 1024;
  const EVENT_NAME = "__bugtracer_event__";

  const truncate = (str, max) => (typeof str === "string" && str.length > max ? `${str.slice(0, max)}…` : str || "");
  const isJsonHeader = (header) => {
    const ct = String(header || "").toLowerCase();
    return ct.includes("application/json") || ct.includes("application/graphql-response+json");
  };
  const hasGraphqlError = (data) => {
    const isErrEntry = (e) => e && typeof e === "object" && typeof e.message === "string" && e.message.trim().length > 0;
    const isGqlErrObj = (obj) => Boolean(obj && typeof obj === "object" && Array.isArray(obj.errors) && obj.errors.some(isErrEntry));
    return Array.isArray(data) ? data.some(isGqlErrObj) : isGqlErrObj(data);
  };
  const isGraphqlErrorText = (text) => {
    if (!text || text.length > MAX_GRAPHQL_INSPECT_BYTES) return false;
    const trimmed = text.trim();
    if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return false;
    try {
      return hasGraphqlError(JSON.parse(trimmed));
    } catch {
      return false;
    }
  };
  const resolveUrl = (raw) => {
    try {
      return new URL(raw, window.location.href).href;
    } catch {
      return String(raw);
    }
  };

  function formatArg(arg) {
    if (arg instanceof Error) return arg.stack || `${arg.name}: ${arg.message}`;
    if (typeof arg === "string") return arg;
    try {
      return JSON.stringify(arg);
    } catch {
      return String(arg);
    }
  }

  function readBody(body) {
    if (body == null) return "";
    if (typeof body === "string") return truncate(body, MAX_REQ_BODY);
    if (body instanceof URLSearchParams) return truncate(body.toString(), MAX_REQ_BODY);
    if (body instanceof FormData) return "[FormData]";
    if (body instanceof Blob) return `[Blob ${body.type || "unknown"} ${body.size}B]`;
    if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return "[Binary data]";
    return truncate(formatArg(body), MAX_REQ_BODY);
  }

  function headersToObject(headers) {
    const out = {};
    if (!headers) return out;
    if (headers instanceof Headers) {
      headers.forEach((v, k) => { out[k] = v; });
    } else if (Array.isArray(headers)) {
      for (const [k, v] of headers) out[k] = v;
    } else if (typeof headers === "object") {
      for (const [k, v] of Object.entries(headers)) out[k] = String(v);
    }
    return out;
  }

  function emit(kind, payload) {
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { kind, payload } }));
  }

  const origConsoleError = console.error;
  console.error = function (...args) {
    emit("error", {
      kind: "console.error",
      message: args.map(formatArg).join(" "),
      timestamp: new Date().toISOString(),
    });
    return origConsoleError.apply(this, args);
  };

  // Use capture phase because resource load errors (e.g., broken <img>) do not bubble.
  window.addEventListener("error", (event) => {
    const target = event.target;
    const isResource = target && target !== window && (target.src || target.href);
    const message = isResource
      ? `Resource load error: <${target.tagName.toLowerCase()}> ${target.src || target.href}`
      : event.message || String(event.error || "Unknown error");

    emit("error", {
      kind: "error",
      message,
      source: event.filename || "",
      line: event.lineno || 0,
      col: event.colno || 0,
      timestamp: new Date().toISOString(),
    });
  }, true);

  window.addEventListener("unhandledrejection", (event) => {
    emit("error", {
      kind: "unhandledrejection",
      message: formatArg(event.reason),
      timestamp: new Date().toISOString(),
    });
  });

  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = async function (input, init = {}) {
      const start = performance.now();
      const isReq = input instanceof Request;
      const url = resolveUrl(isReq ? input.url : String(input));
      const method = (init.method || (isReq ? input.method : "GET")).toUpperCase();
      const requestHeaders = {
        ...(isReq ? headersToObject(input.headers) : {}),
        ...headersToObject(init.headers),
      };

      let requestBody = "";
      if (init.body != null) {
        requestBody = readBody(init.body);
      } else if (isReq && method !== "GET" && method !== "HEAD" && input.body) {
        requestBody = truncate(await input.clone().text().catch(() => ""), MAX_REQ_BODY);
      }

      try {
        const res = await origFetch.call(this, input, init);
        const durationMs = Math.round(performance.now() - start);
        if (res.status >= 400) {
          res.clone().text().then(
            (text) => emit("request", {
              method, url, status: res.status, statusText: res.statusText,
              durationMs, requestHeaders, requestBody,
              responsePreview: truncate(text, MAX_RES_PREVIEW),
              timestamp: new Date().toISOString(),
            }),
            () => emit("request", {
              method, url, status: res.status, statusText: res.statusText,
              durationMs, requestHeaders, requestBody,
              responsePreview: "",
              timestamp: new Date().toISOString(),
            }),
          );
        } else if (
          res.status >= 200 && res.status < 300 &&
          isJsonHeader(res.headers.get("content-type")) &&
          Number(res.headers.get("content-length") || 0) <= MAX_GRAPHQL_INSPECT_BYTES
        ) {
          // Clone before reading so the page's own response body stream stays readable.
          res.clone().text().then((text) => {
            if (!isGraphqlErrorText(text)) return;
            emit("request", {
              method, url, status: res.status, statusText: "GraphQL Error",
              isGraphqlError: true, durationMs, requestHeaders, requestBody,
              responsePreview: truncate(text, MAX_RES_PREVIEW),
              timestamp: new Date().toISOString(),
            });
          }, () => {});
        }
        return res;
      } catch (err) {
        emit("request", {
          method, url, status: 0, statusText: err?.message || "Network Error",
          durationMs: Math.round(performance.now() - start),
          requestHeaders, requestBody, responsePreview: "",
          timestamp: new Date().toISOString(),
        });
        throw err;
      }
    };
  }

  const xhrMeta = new WeakMap();
  const origOpen = XMLHttpRequest.prototype.open;
  const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    xhrMeta.set(this, { method: String(method).toUpperCase(), url: resolveUrl(url), headers: {}, start: 0, body: "" });
    return origOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    const meta = xhrMeta.get(this);
    if (meta) meta.headers[name] = value;
    return origSetHeader.call(this, name, value);
  };

  XMLHttpRequest.prototype.send = function (body) {
    const meta = xhrMeta.get(this);
    if (meta) {
      meta.start = performance.now();
      meta.body = readBody(body);
      this.addEventListener("loadend", () => {
        const durationMs = Math.round(performance.now() - meta.start);
        if (this.status === 0 || this.status >= 400) {
          let preview = "";
          if (this.responseType === "" || this.responseType === "text") {
            preview = truncate(this.responseText, MAX_RES_PREVIEW);
          } else if (this.responseType === "json" && this.response != null) {
            preview = truncate(formatArg(this.response), MAX_RES_PREVIEW);
          } else if (this.response != null) {
            preview = `[${this.responseType} response]`;
          }
          emit("request", {
            method: meta.method,
            url: meta.url,
            status: this.status,
            statusText: this.status === 0 ? "Network Error" : this.statusText,
            durationMs,
            requestHeaders: meta.headers,
            requestBody: meta.body,
            responsePreview: preview,
            timestamp: new Date().toISOString(),
          });
          return;
        }

        if (
          this.status >= 200 && this.status < 300 &&
          isJsonHeader(this.getResponseHeader("content-type")) &&
          Number(this.getResponseHeader("content-length") || 0) <= MAX_GRAPHQL_INSPECT_BYTES
        ) {
          let isGqlError = false;
          let preview = "";
          if (this.responseType === "" || this.responseType === "text") {
            if (isGraphqlErrorText(this.responseText)) {
              isGqlError = true;
              preview = truncate(this.responseText, MAX_RES_PREVIEW);
            }
          } else if (this.responseType === "json" && hasGraphqlError(this.response)) {
            isGqlError = true;
            preview = truncate(formatArg(this.response), MAX_RES_PREVIEW);
          }
          if (isGqlError) {
            emit("request", {
              method: meta.method,
              url: meta.url,
              status: this.status,
              statusText: "GraphQL Error",
              isGraphqlError: true,
              durationMs,
              requestHeaders: meta.headers,
              requestBody: meta.body,
              responsePreview: preview,
              timestamp: new Date().toISOString(),
            });
          }
        }
      }, { once: true });
    }
    return origSend.call(this, body);
  };
})();
