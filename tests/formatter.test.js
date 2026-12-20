import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatCurl, formatJiraWiki, formatMarkdown } from "../src/lib/formatter.js";

const ENV = {
  url: "https://app.example.com/checkout",
  userAgent: "Mozilla/5.0 TestBrowser",
  viewport: "1440x900",
  timestamp: "2026-12-19T19:00:00.000Z",
};

const ERROR_SAMPLE = {
  kind: "error",
  message: "TypeError: Cannot read properties of null",
  source: "https://app.example.com/app.js",
  line: 42,
  col: 7,
  timestamp: "2026-12-19T19:00:01.000Z",
};

const REQUEST_SAMPLE = {
  method: "POST",
  url: "https://api.example.com/orders?token=supersecret&item=book",
  status: 500,
  statusText: "Internal Server Error",
  durationMs: 215,
  requestHeaders: {
    "Content-Type": "application/json",
    Authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig",
  },
  requestBody: JSON.stringify({ card: "ok", cvv: "999", note: "it's broken" }),
  responsePreview: JSON.stringify({ error: "db down", token: "leak" }),
};

describe("formatMarkdown", () => {
  it("formats environment, console errors, and failed requests", () => {
    const md = formatMarkdown({ env: ENV, errors: [ERROR_SAMPLE], requests: [REQUEST_SAMPLE] });
    assert.match(md, /## Bug Report/);
    assert.match(md, /### Environment/);
    assert.match(md, /\*\*URL\*\*: https:\/\/app\.example\.com\/checkout/);
    assert.match(md, /### Console Errors \(1\)/);
    assert.match(md, /```text[\s\S]*TypeError: Cannot read properties of null/);
    assert.match(md, /### Failed Network Requests \(1\)/);
    assert.match(md, /\*\*POST\*\* `https:\/\/api\.example\.com\/orders\?token=\[REDACTED\]&item=book`/);
    assert.match(md, /500 Internal Server Error/);
    assert.match(md, /"cvv":"\[REDACTED\]"/);
    assert.match(md, /"token":"\[REDACTED\]"/);
  });

  it("handles empty state cleanly", () => {
    const md = formatMarkdown({ env: ENV, errors: [], requests: [] });
    assert.match(md, /### Console Errors \(0\)\n_None captured\._/);
    assert.match(md, /### Failed Network Requests \(0\)\n_None captured\._/);
  });

  it("deduplicates repeated console errors and failed requests with repeat counts", () => {
    const otherReq = { ...REQUEST_SAMPLE, method: "GET", status: 404, statusText: "Not Found", requestBody: "" };
    const md = formatMarkdown({
      env: ENV,
      errors: [ERROR_SAMPLE, ERROR_SAMPLE, ERROR_SAMPLE],
      requests: [REQUEST_SAMPLE, REQUEST_SAMPLE, otherReq],
    });
    assert.match(md, /### Console Errors \(3 total, 1 unique\)/);
    assert.match(md, /\(×3\)/);
    assert.match(md, /### Failed Network Requests \(3 total, 2 unique\)/);
    assert.match(md, /500 Internal Server Error\*\* \(215ms\) \(×2\)/);
    assert.equal(md.match(/TypeError: Cannot read properties of null/g)?.length, 1);
  });
});

describe("formatJiraWiki", () => {
  it("formats using Jira wiki headings, bullets, and code blocks", () => {
    const wiki = formatJiraWiki({ env: ENV, errors: [ERROR_SAMPLE], requests: [REQUEST_SAMPLE] });
    assert.match(wiki, /h2\. Bug Report/);
    assert.match(wiki, /h3\. Environment/);
    assert.match(wiki, /\* \*URL\*: https:\/\/app\.example\.com\/checkout/);
    assert.match(wiki, /\* \*Browser \/ OS\*: Mozilla\/5\.0 TestBrowser/);
    assert.match(wiki, /\* \*Viewport\*: 1440x900/);
    assert.match(wiki, /\* \*Timestamp\*: 2026-12-19T19:00:00\.000Z/);
    assert.doesNotMatch(wiki, /^- \*URL\*/m);
    assert.match(wiki, /h3\. Console Errors \(1\)/);
    assert.match(wiki, /\{code\}[\s\S]*app\.js:42:7[\s\S]*\{code\}/);
    assert.match(wiki, /h3\. Failed Network Requests \(1\)/);
    assert.match(wiki, /\* \*POST\* \{\{https:\/\/api\.example\.com\/orders\?token=\[REDACTED\]&item=book\}\}/);
  });

  it("handles empty state cleanly", () => {
    const wiki = formatJiraWiki({ env: ENV, errors: [], requests: [] });
    assert.match(wiki, /h3\. Console Errors \(0\)\n_None captured\._/);
    assert.match(wiki, /h3\. Failed Network Requests \(0\)\n_None captured\._/);
  });

  it("deduplicates repeated entries in Jira Wiki output", () => {
    const wiki = formatJiraWiki({
      env: ENV,
      errors: [ERROR_SAMPLE, ERROR_SAMPLE],
      requests: [REQUEST_SAMPLE, REQUEST_SAMPLE, REQUEST_SAMPLE],
    });
    assert.match(wiki, /h3\. Console Errors \(2 total, 1 unique\)/);
    assert.match(wiki, /\(×2\)/);
    assert.match(wiki, /h3\. Failed Network Requests \(3 total, 1 unique\)/);
    assert.match(wiki, /\(×3\)/);
  });

  it("handles omitted args, network errors, mixed GraphQL + REST, and object bodies", () => {
    const mdEmpty = formatMarkdown();
    assert.match(mdEmpty, /- \*\*URL\*\*: N\/A/);
    assert.match(mdEmpty, /- \*\*Browser \/ OS\*\*: N\/A/);
    assert.match(mdEmpty, /- \*\*Viewport\*\*: N\/A/);
    assert.match(mdEmpty, /### Console Errors \(0\)/);

    const wikiEmpty = formatJiraWiki();
    assert.match(wikiEmpty, /\* \*URL\*: N\/A/);

    const mixedErrors = [
      { message: "Boom no metadata" },
      { kind: "error", message: "Line only", source: "a.js", line: 10 },
      { kind: "error", message: "Source only", source: "b.js" },
    ];
    const mixedRequests = [
      { url: "https://api.example.com/down" },
      {
        method: "POST",
        url: "https://api.example.com/graphql",
        status: 200,
        isGraphqlError: true,
        requestBody: { query: "{ me }", token: "obj-secret" },
        responsePreview: { errors: [{ message: "Denied" }], api_key: "res-secret" },
      },
      {
        method: "GET",
        url: "https://api.example.com/items",
        status: 503,
      },
    ];

    const md = formatMarkdown({ errors: mixedErrors, requests: mixedRequests });
    assert.match(md, /\[.*\] error\nBoom no metadata/);
    assert.match(md, /\(a\.js:10\)/);
    assert.match(md, /\(b\.js\)/);
    assert.match(md, /\*\*GET\*\* `https:\/\/api\.example\.com\/down` — \*\*NETWORK ERROR\*\* \(0ms\)/);
    assert.match(md, /\*\*200 GraphQL Error\*\* \(0ms\)/);
    assert.match(md, /"token":"\[REDACTED\]"/);
    assert.match(md, /"api_key":"\[REDACTED\]"/);
    assert.match(md, /\*\*503\*\* \(0ms\)/);
    assert.ok(!md.includes("obj-secret"));
    assert.ok(!md.includes("res-secret"));

    const wiki = formatJiraWiki({ errors: mixedErrors, requests: mixedRequests });
    assert.match(wiki, /\*NETWORK ERROR\*/);
    assert.match(wiki, /\*200 GraphQL Error\*/);
    assert.match(wiki, /\*503\*/);
    assert.match(wiki, /"token":"\[REDACTED\]"/);
  });
});

describe("formatCurl", () => {
  it("produces redacted, shell-escaped curl command", () => {
    const cmd = formatCurl(REQUEST_SAMPLE);
    assert.ok(cmd.startsWith("curl -X 'POST'"));
    assert.match(cmd, /-H 'Authorization: Bearer \[REDACTED\]'/);
    assert.match(cmd, /-H 'Content-Type: application\/json'/);
    assert.match(cmd, /--data-raw '.*"cvv":"\[REDACTED\]".*it'\\''s broken.*'/);
    assert.match(cmd, /'https:\/\/api\.example\.com\/orders\?token=\[REDACTED\]&item=book'$/);
    assert.ok(!cmd.includes("supersecret"));
    assert.ok(!cmd.includes("eyJhbGciOiJIUzI1NiJ9"));
    assert.ok(!cmd.includes("999"));
  });

  it("formats GraphQL 200 error curl command with redacted headers and body", () => {
    const cmd = formatCurl({
      method: "POST",
      url: "https://api.example.com/graphql?token=gql-url-secret",
      status: 200,
      statusText: "GraphQL Error",
      isGraphqlError: true,
      requestHeaders: { "X-API-Key": "demo-key", "Content-Type": "application/json" },
      requestBody: JSON.stringify({ query: "query { viewer { id } }" }),
    });
    assert.match(cmd, /-H 'X-API-Key: \[REDACTED\]'/);
    assert.match(cmd, /'https:\/\/api\.example\.com\/graphql\?token=\[REDACTED\]'$/);
    assert.ok(!cmd.includes("demo-key"));
    assert.ok(!cmd.includes("gql-url-secret"));
  });

  it("handles empty headers/body, omitted args, object body, and single quotes in URL/headers", () => {
    assert.equal(formatCurl(), "curl -X 'GET' \\\n  ''");
    const cmd = formatCurl({
      url: "https://api.example.com/it's?token=raw",
      requestHeaders: { "X-Note": "don't leak" },
      requestBody: { msg: "can't fail", password: "pw" },
    });
    assert.match(cmd, /-H 'X-Note: don'\\''t leak'/);
    assert.match(cmd, /--data-raw '\{"msg":"can'\\''t fail","password":"\[REDACTED\]"\}'/);
    assert.match(cmd, /'https:\/\/api\.example\.com\/it'\\''s\?token=\[REDACTED\]'$/);
  });
});

describe("GraphQL 200 OK error formatting & deduplication", () => {
  const GQL_AUTH_ERR = {
    method: "POST",
    url: "https://api.example.com/graphql",
    status: 200,
    statusText: "GraphQL Error",
    isGraphqlError: true,
    durationMs: 48,
    requestBody: JSON.stringify({ query: "query { secret }" }),
    responsePreview: JSON.stringify({
      data: null,
      errors: [{ message: "Not authorized for token=gql-demo-secret-123", extensions: { code: "FORBIDDEN", api_key: "gql-secret-key" } }],
    }),
  };

  const GQL_VALIDATION_ERR = {
    ...GQL_AUTH_ERR,
    responsePreview: JSON.stringify({
      data: null,
      errors: [{ message: "Field not found", extensions: { code: "BAD_USER_INPUT" } }],
    }),
  };

  it("formats GraphQL errors in Markdown and deduplicates only identical errors", () => {
    const md = formatMarkdown({
      env: ENV,
      errors: [],
      requests: [GQL_AUTH_ERR, GQL_AUTH_ERR, GQL_VALIDATION_ERR],
    });
    assert.match(md, /### Failed Network Requests \(3 total, 2 unique\)/);
    assert.match(md, /\*\*200 GraphQL Error\*\* \(48ms\) \(×2\)/);
    assert.match(md, /Not authorized for token=\[REDACTED\]/);
    assert.match(md, /"api_key":"\[REDACTED\]"/);
    assert.match(md, /Field not found/);
    assert.ok(!md.includes("gql-demo-secret-123"));
    assert.ok(!md.includes("gql-secret-key"));
  });

  it("formats GraphQL errors in Jira Wiki with repeat counts", () => {
    const wiki = formatJiraWiki({
      env: ENV,
      errors: [],
      requests: [GQL_AUTH_ERR, GQL_AUTH_ERR],
    });
    assert.match(wiki, /h3\. Failed Network Requests \(2 total, 1 unique\)/);
    assert.match(wiki, /\*200 GraphQL Error\* \(48ms\) \(×2\)/);
    assert.ok(!wiki.includes("gql-demo-secret-123"));
    assert.ok(!wiki.includes("gql-secret-key"));
  });
});

describe("HTML response preview collapsing", () => {
  const HTML_WITH_TITLE = {
    method: "GET",
    url: "https://api.example.com/missing",
    status: 404,
    statusText: "Not Found",
    durationMs: 12,
    responsePreview: "  <!DOCTYPE HTML>\n<html><head><title>\n  Error\n  response  \n</title></head><body><h1>404</h1></body></html>",
  };

  const HTML_WITHOUT_TITLE = {
    ...HTML_WITH_TITLE,
    status: 502,
    statusText: "Bad Gateway",
    responsePreview: "<html><body>502 Bad Gateway</body></html>",
  };

  it("collapses HTML with multiline title into a single line without code blocks", () => {
    const md = formatMarkdown({ env: ENV, requests: [HTML_WITH_TITLE] });
    assert.match(md, /Response preview: \[HTML response: Error response\]/);
    assert.ok(!md.includes("<!DOCTYPE"));
    assert.ok(!md.includes("```text"));

    const wiki = formatJiraWiki({ env: ENV, requests: [HTML_WITH_TITLE] });
    assert.match(wiki, /Response preview: \[HTML response: Error response\]/);
    assert.ok(!wiki.includes("<!DOCTYPE"));
    assert.ok(!wiki.includes("{code}"));
  });

  it("collapses HTML without title (or blank title) to [HTML response omitted]", () => {
    const blankTitle = {
      ...HTML_WITHOUT_TITLE,
      url: "https://api.example.com/blank-title",
      responsePreview: "<!doctype html><title>   </title><p>Oops</p>",
    };
    const md = formatMarkdown({ env: ENV, requests: [HTML_WITHOUT_TITLE, blankTitle] });
    assert.equal(md.match(/Response preview: \[HTML response omitted\]/g)?.length, 2);
    assert.ok(!md.includes("```text"));

    const wiki = formatJiraWiki({ env: ENV, requests: [HTML_WITHOUT_TITLE] });
    assert.match(wiki, /Response preview: \[HTML response omitted\]/);
    assert.ok(!wiki.includes("{code}"));
  });

  it("truncates overly long HTML titles to 80 characters and keeps JSON in code blocks", () => {
    const longTitle = "A".repeat(120);
    const reqLong = {
      ...HTML_WITH_TITLE,
      responsePreview: `<html><head><title>${longTitle}</title></head></html>`,
    };
    const jsonReq = {
      ...HTML_WITH_TITLE,
      url: "https://api.example.com/graphql",
      status: 200,
      statusText: "GraphQL Error",
      isGraphqlError: true,
      responsePreview: JSON.stringify({ data: null, errors: [{ message: "Forbidden" }] }),
    };

    const md = formatMarkdown({ env: ENV, requests: [reqLong, jsonReq] });
    assert.match(md, new RegExp(`Response preview: \\[HTML response: ${"A".repeat(80)}\\]`));
    assert.match(md, /Response preview:\n  ```text\n  \{"data":null,"errors":\[\{"message":"Forbidden"\}\]\}\n  ```/);

    const wiki = formatJiraWiki({ env: ENV, requests: [jsonReq] });
    assert.match(wiki, /Response preview:\n\{code\}\n\{"data":null,"errors":\[\{"message":"Forbidden"\}\]\}\n\{code\}/);
  });
});

describe("code block escaping", () => {
  it("expands Markdown code fences when content contains triple or longer backtick runs", () => {
    const errWithTicks = {
      kind: "console.error",
      message: "Bad template:\n```\nhello\n```",
      timestamp: "2026-12-20T09:00:00.000Z",
    };
    const reqWithTicks = {
      method: "POST",
      url: "https://api.example.com/render",
      status: 500,
      statusText: "Internal Server Error",
      durationMs: 30,
      requestBody: "````\nnested\n````",
      responsePreview: "```json\n{\"ok\":false}\n```",
    };

    const md = formatMarkdown({ env: ENV, errors: [errWithTicks], requests: [reqWithTicks] });
    assert.match(md, /````text\n\[2026-12-20T09:00:00\.000Z\] console\.error\nBad template:\n```\nhello\n```\n````/);
    assert.match(md, /Request body:\n  `````text\n  ````\nnested\n````\n  `````/);
    assert.match(md, /Response preview:\n  ````text\n  ```json\n\{"ok":false\}\n```/);
  });

  it("neutralizes {code} and {code:...} macros case-insensitively inside Jira Wiki blocks", () => {
    const errWithMacro = {
      kind: "console.error",
      message: "Closed early with {code} and {CODE:json} here",
      timestamp: "2026-12-20T09:00:00.000Z",
    };
    const reqWithMacro = {
      method: "POST",
      url: "https://api.example.com/comments",
      status: 400,
      statusText: "Bad Request",
      durationMs: 18,
      requestBody: "body {code:title=x} end {code}",
      responsePreview: '{"code":400,"msg":"bad {code}"}',
    };

    const wiki = formatJiraWiki({ env: ENV, errors: [errWithMacro], requests: [reqWithMacro] });
    assert.ok(wiki.includes("{\u200Bcode} and {\u200BCODE:json}"));
    assert.ok(wiki.includes("{\u200Bcode:title=x} end {\u200Bcode}"));
    assert.ok(wiki.includes('{"code":400,"msg":"bad {\u200Bcode}"}'));
    // Outer macro delimiters remain exact {code} lines: 3 blocks => 6 delimiter lines.
    assert.equal(wiki.split("\n").filter((line) => line === "{code}").length, 6);
  });
});

describe("tunneled RPC auth & session redaction in reports", () => {
  it("redacts synthetic Google-style executeGraphqlStream URLs and headers across cURL, Markdown, and Jira Wiki", () => {
    const fakeKey = "AIzaSyFakeDemoKey222222222222222222222";
    const fakeHash = "1700000002_cafebabe9999888877776666_u";
    const fakeServerTok = "fake-srv-tok-xyz123";
    const fakeGsession = "fake-gsess-777";
    const fakeSid = "fake-sid-888";
    const encodedHeaders = encodeURIComponent(
      `Authorization:SAPISIDHASH ${fakeHash}\r\nX-Goog-Api-Key:${fakeKey}\r\nX-Server-Token:${fakeServerTok}\r\n`,
    );

    const req = {
      method: "POST",
      url: `https://rpc.example.com/executeGraphqlStream?VER=8&RID=rpc&TYPE=xmlhttp&gsessionid=${fakeGsession}&SID=${fakeSid}&%24httpHeaders=${encodedHeaders}`,
      status: 500,
      statusText: "Internal Server Error",
      durationMs: 92,
      requestHeaders: {
        "Content-Type": "application/json",
        Authorization: `SAPISIDHASH ${fakeHash}`,
        "X-Goog-Api-Key": fakeKey,
        "X-Server-Token": fakeServerTok,
      },
      requestBody: JSON.stringify({ query: "query { ping }" }),
      responsePreview: `Upstream failed for SAPISID3PHASH ${fakeHash} with ${fakeKey}`,
    };

    const outputs = [
      formatCurl(req),
      formatMarkdown({ env: ENV, errors: [], requests: [req] }),
      formatJiraWiki({ env: ENV, errors: [], requests: [req] }),
    ];

    for (const out of outputs) {
      assert.ok(out.includes("VER=8&RID=rpc&TYPE=xmlhttp"));
      assert.ok(out.includes("gsessionid=[REDACTED]"));
      assert.ok(out.includes("SID=[REDACTED]"));
      assert.ok(out.includes("%24httpHeaders=[REDACTED]"));
      for (const secret of [fakeKey, fakeHash, fakeServerTok, fakeGsession, fakeSid]) {
        assert.ok(!out.includes(secret), `Leaked secret: ${secret}`);
      }
    }

    assert.match(outputs[0], /-H 'X-Goog-Api-Key: \[REDACTED\]'/);
    assert.match(outputs[0], /-H 'X-Server-Token: \[REDACTED\]'/);
    assert.match(outputs[0], /-H 'Authorization: \[REDACTED\]'/);
  });
});
