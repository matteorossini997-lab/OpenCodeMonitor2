import test from "node:test";
import assert from "node:assert/strict";

import {
  OpenCodeClient,
  normalizeLoopbackUrl,
  unwrapData,
  validateInfo,
} from "../lib/opencode.mjs";

test("unwrapData unwraps OpenCode data envelopes", () => {
  assert.deepEqual(unwrapData({ data: { ok: true } }), { ok: true });
  assert.deepEqual(unwrapData({ ok: true }), { ok: true });
});

test("normalizeLoopbackUrl accepts only local HTTP URLs", () => {
  assert.equal(
    normalizeLoopbackUrl("http://127.0.0.1:49152/"),
    "http://127.0.0.1:49152",
  );
  assert.equal(
    normalizeLoopbackUrl("http://localhost:49152"),
    "http://localhost:49152",
  );
  assert.equal(normalizeLoopbackUrl("https://127.0.0.1:49152"), null);
  assert.equal(normalizeLoopbackUrl("http://192.0.2.10:49152"), null);
});

test("validateInfo returns daemon identity and local URLs", () => {
  const result = validateInfo({
    version: "2.0.21",
    pid: 4242,
    urls: ["http://127.0.0.1:49152"],
  });

  assert.equal(result.pid, 4242);
  assert.equal(result.version, "2.0.21");
  assert.deepEqual(result.loopbackUrls, ["http://127.0.0.1:49152"]);
});

test("validateInfo rejects remote-only daemon URLs", () => {
  assert.throws(
    () => validateInfo({
      version: "2.0.21",
      pid: 4242,
      urls: ["http://198.51.100.4:49152"],
    }),
    /loopback HTTP URL/,
  );
});


test("debugState never exposes authorization or password material", () => {
  const client = new OpenCodeClient();
  client.connection = {
    baseUrl: "http://127.0.0.1:49152",
    authorization: "Basic SECRET_MATERIAL",
    password: "should-never-leak",
    pid: 4242,
    version: "2.0.21",
  };
  client.lastSuccessAt = 123;

  const text = JSON.stringify(client.debugState());
  assert.equal(text.includes("SECRET_MATERIAL"), false);
  assert.equal(text.includes("should-never-leak"), false);
  assert.equal(client.debugState().baseUrl, "http://127.0.0.1:49152");
});
