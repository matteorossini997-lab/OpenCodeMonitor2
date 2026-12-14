import test from "node:test";
import assert from "node:assert/strict";

import { createSessionEventHandler, eventData } from "../lib/session-events.mjs";
import { SessionStore } from "../lib/sessions.mjs";

test("eventData supports data and properties envelopes", () => {
  assert.deepEqual(eventData({ data: { a: 1 } }), { a: 1 });
  assert.deepEqual(eventData({ properties: { b: 2 } }), { b: 2 });
});

test("session.deleted removes session and message cache", async () => {
  const store = new SessionStore();
  store.upsert({ id: "ses_a", title: "A" });
  store.setActive("ses_a", { type: "working" });

  const messageCache = new Map([["ses_a", [{ id: "msg" }]]]);
  let changes = 0;

  const handle = createSessionEventHandler({
    store,
    messageCache,
    onChanged: () => changes++,
  });

  await handle({
    type: "session.deleted",
    properties: { info: { id: "ses_a" } },
  });

  assert.equal(store.sessions.has("ses_a"), false);
  assert.equal(store.active.has("ses_a"), false);
  assert.equal(messageCache.has("ses_a"), false);
  assert.equal(changes, 1);
});

test("execution status updates active state without changing session identity", async () => {
  const store = new SessionStore();
  store.upsert({ id: "ses_a", title: "A" });

  const handle = createSessionEventHandler({ store });

  await handle({
    type: "session.execution.started",
    properties: { sessionID: "ses_a" },
  });
  assert.equal(store.active.get("ses_a").type, "working");

  await handle({
    type: "session.execution.succeeded",
    properties: { sessionID: "ses_a" },
  });
  assert.equal(store.active.has("ses_a"), false);
});

test("tool events attach live action through injected parser", async () => {
  const store = new SessionStore();
  store.upsert({ id: "ses_a", title: "A" });

  const handle = createSessionEventHandler({
    store,
    makeAction: () => ({ tool: "read", title: "README.md" }),
  });

  await handle({
    type: "session.tool.started",
    properties: { sessionID: "ses_a" },
  });

  assert.deepEqual(store.sessions.get("ses_a")._action, {
    tool: "read",
    title: "README.md",
  });
  assert.equal(store.active.has("ses_a"), true);
});
