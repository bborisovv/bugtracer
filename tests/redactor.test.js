import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { redactBody, redactHeaders, redactText, redactUrl } from "../src/lib/redactor.js";

const SAMPLE_JWT = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTYifQ.sig_value_xyz";

describe("redactText", () => {
  it("masks Bearer tokens while preserving scheme", () => {
    const out = redactText(`Request failed with Bearer ${SAMPLE_JWT} and Bearer abc123`);
    assert.equal(out, "Request failed with Bearer [REDACTED] and Bearer [REDACTED]");
  });

  it("masks standalone inline JWTs", () => {
    const out = redactText(`Invalid token=${SAMPLE_JWT} received`);
    assert.equal(out, "Invalid token=[REDACTED] received");
  });

  it("does not double-redact already masked values", () => {
    assert.equal(redactText("Bearer [REDACTED]"), "Bearer [REDACTED]");
  });

  it("leaves non-sensitive text untouched", () => {
    assert.equal(redactText("Cannot read properties of undefined"), "Cannot read properties of undefined");
  });

  it("handles null and non-string values safely", () => {
    assert.equal(redactText(null), "");
    assert.equal(redactText(undefined), "");
    assert.equal(redactText(404), 404);
  });

  it("masks inline key=value and key: value secrets while preserving delimiters", () => {
    assert.equal(
      redactText("Error: Background sync failed (api_key=demo-secret-key)"),
      "Error: Background sync failed (api_key=[REDACTED])",
    );
    assert.equal(redactText("password: supersecret"), "password: [REDACTED]");
    assert.equal(redactText("client_secret=abc123"), "client_secret=[REDACTED]");
    assert.equal(redactText("api-key: \"my-key-99\""), "api-key: \"[REDACTED]\"");
    assert.equal(redactText("auth=Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig"), "auth=Bearer [REDACTED]");
    assert.equal(redactText("auth_type=oauth"), "auth_type=oauth");
  });

  it("masks standalone Google API keys, SAPISIDHASH variants and tunneled header strings", () => {
    const fakeKey = "AIzaSyFakeDemoKey000000000000000000000";
    const fakeHash = "1700000000_0000000000abcdef1234567890_u";
    const fakeServerTok = "fake-srv-token-998877";
    const text = [
      `Authorization:SAPISIDHASH ${fakeHash}`,
      `SAPISID1PHASH ${fakeHash}`,
      `SAPISID3PHASH ${fakeHash}`,
      `X-Goog-Api-Key:${fakeKey}`,
      `X-Server-Token:${fakeServerTok}`,
      `key=${fakeKey}`,
    ].join("\r\n");

    const out = redactText(text);
    assert.ok(!out.includes(fakeKey));
    assert.ok(!out.includes(fakeHash));
    assert.ok(!out.includes(fakeServerTok));
    assert.match(out, /Authorization:SAPISIDHASH \[REDACTED\]/);
    assert.match(out, /SAPISID1PHASH \[REDACTED\]/);
    assert.match(out, /SAPISID3PHASH \[REDACTED\]/);
    assert.match(out, /X-Goog-Api-Key:\[REDACTED\]/);
    assert.match(out, /X-Server-Token:\[REDACTED\]/);
    assert.equal(redactText("SAPISIDHASH [REDACTED]"), "SAPISIDHASH [REDACTED]");
  });

  it("masks provider token prefixes and PEM private key blocks without false positives", () => {
    // Concatenate fake tokens so GitHub Secret Scanning doesn't flag test fixtures.
    const tokens = [
      ["AWS", "AK" + "IA" + "IOSFODNN7EXAMPLE"],
      ["AWS STS", "AS" + "IA" + "1234567890ABCDEF"],
      ["GitHub classic", "ghp" + "_" + "a".repeat(36)],
      ["GitHub fine-grained", "github" + "_pat_" + "b".repeat(24)],
      ["Stripe live", "sk" + "_live_" + "1".repeat(24)],
      ["Stripe restricted", "rk" + "_test_" + "2".repeat(24)],
      ["Stripe webhook", "wh" + "sec_" + "3".repeat(24)],
      ["Slack", "xox" + "b-" + "1234567890-abcdef"],
      ["OpenAI", "sk-" + "proj-" + "x".repeat(24)],
      ["Anthropic", "sk-" + "ant-" + "y".repeat(24)],
    ];

    for (const [label, tok] of tokens) {
      const out = redactText(`Leak ${label}: ${tok} end`);
      assert.equal(out, `Leak ${label}: [REDACTED] end`, `Failed for ${label}`);
      assert.equal(redactText(out), out, `Not idempotent for ${label}`);
    }

    const pem = [
      "-----BEGIN " + "RSA PRIVATE KEY-----",
      "MIIEowIBAAKCAQEA" + "A".repeat(32),
      "-----END " + "RSA PRIVATE KEY-----",
    ].join("\n");
    const pemOut = redactText(`cert:\n${pem}\ndone`);
    assert.equal(pemOut, "cert:\n[REDACTED]\ndone");
    assert.equal(redactText(pemOut), pemOut);

    const benign = "id=550e8400-e29b-41d4-a716-446655440000 sha=deadbeef0123456789abcdef email=qa@example.com pkg=@scope/pkg";
    assert.equal(redactText(benign), benign);
  });

  it("redacts URL Basic Auth credentials inline without touching emails or @scoped paths", () => {
    const both = redactText("Failed connecting to https://alice:s3cr3t@api.example.com/v1/items");
    assert.equal(both, "Failed connecting to https://[REDACTED]:[REDACTED]@api.example.com/v1/items");
    assert.equal(redactText(both), both);

    const userOnly = redactText("Proxy https://alice@api.example.com/v1");
    assert.equal(userOnly, "Proxy https://[REDACTED]@api.example.com/v1");
    assert.equal(redactText(userOnly), userOnly);

    const benign = "Contact qa@example.com or open https://registry.example.com/@scope/package?email=qa@example.com";
    assert.equal(redactText(benign), benign);
  });
});

describe("redactHeaders", () => {
  it("masks sensitive headers case-insensitively and preserves Bearer/Basic schemes", () => {
    const out = redactHeaders({
      Authorization: `Bearer ${SAMPLE_JWT}`,
      "proxy-authorization": "Basic dXNlcjpwYXNz",
      COOKIE: "sid=secret123",
      "Set-Cookie": "sid=newsecret; HttpOnly",
      "X-API-Key": "sk-live-123",
      "x-auth-token": "tok-456",
      "Content-Type": "application/json",
    });

    assert.deepEqual(out, {
      Authorization: "Bearer [REDACTED]",
      "proxy-authorization": "Basic [REDACTED]",
      COOKIE: "[REDACTED]",
      "Set-Cookie": "[REDACTED]",
      "X-API-Key": "[REDACTED]",
      "x-auth-token": "[REDACTED]",
      "Content-Type": "application/json",
    });
  });

  it("masks inline JWTs in non-sensitive headers", () => {
    const out = redactHeaders({ "X-Trace": `jwt=${SAMPLE_JWT}` });
    assert.equal(out["X-Trace"], "jwt=[REDACTED]");
  });

  it("returns an empty object for null/invalid headers and handles null values", () => {
    assert.deepEqual(redactHeaders(null), {});
    assert.deepEqual(redactHeaders({ "X-Empty": null }), { "X-Empty": "" });
  });
});

describe("redactUrl", () => {
  it("masks sensitive query parameters and keeps safe ones", () => {
    const url = "https://api.example.com/v1/items?page=2&token=abc&API_KEY=xyz&access_token=t1&jwt=j1&sort=asc#top";
    assert.equal(
      redactUrl(url),
      "https://api.example.com/v1/items?page=2&token=[REDACTED]&API_KEY=[REDACTED]&access_token=[REDACTED]&jwt=[REDACTED]&sort=asc#top",
    );
  });

  it("handles relative URLs without losing structure", () => {
    assert.equal(
      redactUrl("/login?password=secret&apikey=k1&secret=s1&auth=a1&key=k2&next=/home"),
      "/login?password=[REDACTED]&apikey=[REDACTED]&secret=[REDACTED]&auth=[REDACTED]&key=[REDACTED]&next=/home",
    );
  });

  it("handles URLs without query strings, empty segments, flag params and malformed encoding", () => {
    assert.equal(redactUrl(""), "");
    assert.equal(redactUrl(null), "");
    assert.equal(redactUrl("/api/health#section"), "/api/health#section");
    assert.equal(redactUrl("/search?debug&&%E0%A4%A=val&token=abc"), "/search?debug&&%E0%A4%A=val&token=[REDACTED]");
  });

  it("redacts Google-style RPC session params, %24httpHeaders and embedded encoded headers", () => {
    const fakeKey = "AIzaSyFakeDemoKey111111111111111111111";
    const fakeHash = "1700000001_deadbeef0000111122223333_p";
    const fakeServerTok = "fake-server-token-abc";
    const fakeGsession = "fake-gsession-xyz";
    const fakeSid = "fake-sid-12345";
    const fakePhpSess = "fake-php-sess-999";
    const tunneledHeaders = encodeURIComponent(
      `Authorization:SAPISIDHASH ${fakeHash}\r\nX-Goog-Api-Key:${fakeKey}\r\nX-Server-Token:${fakeServerTok}\r\n`,
    );
    const metaEncoded = encodeURIComponent(`cookie:sid=${fakeSid}`);
    const url =
      `https://rpc.example.com/executeGraphqlStream?VER=8&RID=rpc&TYPE=xmlhttp` +
      `&gsessionid=${fakeGsession}&SID=${fakeSid}&phpsessid=${fakePhpSess}` +
      `&%24httpHeaders=${tunneledHeaders}&meta=${metaEncoded}&headers=rawval&httpHeaders=rawval2`;

    const out = redactUrl(url);
    assert.equal(
      out,
      "https://rpc.example.com/executeGraphqlStream?VER=8&RID=rpc&TYPE=xmlhttp" +
      "&gsessionid=[REDACTED]&SID=[REDACTED]&phpsessid=[REDACTED]" +
      "&%24httpHeaders=[REDACTED]&meta=[REDACTED]&headers=[REDACTED]&httpHeaders=[REDACTED]",
    );
    for (const secret of [fakeKey, fakeHash, fakeServerTok, fakeGsession, fakeSid, fakePhpSess, "rawval"]) {
      assert.ok(!out.includes(secret), `Leaked secret: ${secret}`);
    }
  });

  it("redacts URL Basic Auth and embedded/encoded tokens in paths and query params", () => {
    // Split prefixes to avoid triggering GitHub Push Protection on synthetic fixtures.
    const gh = "ghp" + "_" + "z".repeat(24);
    const aws = "AK" + "IA" + "0000111122223333";
    const stripe = "sk" + "_live_" + "9".repeat(20);
    const url = `https://admin:pw123@api.example.com/${gh}?note=${encodeURIComponent(`key ${aws}`)}&next=${encodeURIComponent(stripe)}&ok=1#frag`;

    const out = redactUrl(url);
    assert.equal(out, "https://[REDACTED]:[REDACTED]@api.example.com/[REDACTED]?note=[REDACTED]&next=[REDACTED]&ok=1#frag");
    assert.equal(redactUrl(out), out);
    assert.equal(redactUrl("https://alice@api.example.com/@scope/pkg?email=qa@example.com"), "https://[REDACTED]@api.example.com/@scope/pkg?email=qa@example.com");
    assert.equal(redactUrl("https://api.example.com/@scope/pkg?email=qa@example.com"), "https://api.example.com/@scope/pkg?email=qa@example.com");
  });
});

describe("redactBody", () => {
  it("redacts sensitive keys recursively inside JSON strings", () => {
    const input = JSON.stringify({
      email: "qa@example.com",
      password: "pw1",
      nested: {
        refresh_token: "rt-1",
        apiKey: "ak-1",
        creditCard: "4111-1111",
        cvv: "123",
        items: [{ passwd: "pw2", token: "tok", note: `Bearer ${SAMPLE_JWT}`, ok: true }],
      },
    });

    const parsed = JSON.parse(redactBody(input));
    assert.deepEqual(parsed, {
      email: "qa@example.com",
      password: "[REDACTED]",
      nested: {
        refresh_token: "[REDACTED]",
        apiKey: "[REDACTED]",
        creditCard: "[REDACTED]",
        cvv: "[REDACTED]",
        items: [{ passwd: "[REDACTED]", token: "[REDACTED]", note: "Bearer [REDACTED]", ok: true }],
      },
    });
  });

  it("redacts plain objects without mutating input", () => {
    const original = { secret: "top", user: "alex" };
    const redacted = redactBody(original);
    assert.equal(redacted.secret, "[REDACTED]");
    assert.equal(redacted.user, "alex");
    assert.equal(original.secret, "top");
  });

  it("falls back to inline text redaction for non-JSON bodies", () => {
    assert.equal(
      redactBody(`form error: Bearer ${SAMPLE_JWT}`),
      "form error: Bearer [REDACTED]",
    );
  });

  it("redacts secrets inside GraphQL error JSON responses", () => {
    const gql = JSON.stringify({
      data: null,
      errors: [{
        message: "Not authorized for token=gql-demo-secret-123",
        extensions: { code: "FORBIDDEN", api_key: "gql-secret-key" },
      }],
    });
    const parsed = JSON.parse(redactBody(gql));
    assert.equal(parsed.errors[0].message, "Not authorized for token=[REDACTED]");
    assert.equal(parsed.errors[0].extensions.api_key, "[REDACTED]");
    assert.equal(parsed.errors[0].extensions.code, "FORBIDDEN");
  });

  it("falls back to inline redaction for truncated or malformed JSON strings", () => {
    const truncated = '{"errors":[{"message":"Failed api_key=cut-secret","token":"tok-123"';
    const out = redactBody(truncated);
    assert.equal(out, '{"errors":[{"message":"Failed api_key=[REDACTED]","token":"[REDACTED]"');
    assert.ok(!out.includes("cut-secret"));
    assert.ok(!out.includes("tok-123"));

    const midValue = '{"password":"cut-mid-val';
    assert.equal(redactBody(midValue), '{"password":"[REDACTED]');
  });

  it("redacts nested arrays and handles circular references without throwing", () => {
    const shared = { api_key: "nested-shared" };
    const payload = { list: [[shared, { password: "pw" }], shared] };
    payload.self = payload;
    const cycleArr = [1];
    cycleArr.push(cycleArr);
    payload.cycleArr = cycleArr;

    const out = redactBody(payload);
    assert.equal(out.list[0][0].api_key, "[REDACTED]");
    assert.equal(out.list[0][1].password, "[REDACTED]");
    assert.equal(out.list[1].api_key, "[REDACTED]");
    assert.equal(out.self, "[Circular]");
    assert.deepEqual(out.cycleArr, [1, "[Circular]"]);
    assert.equal(redactBody(""), "");
    assert.equal(redactBody(123), 123);
  });
});
