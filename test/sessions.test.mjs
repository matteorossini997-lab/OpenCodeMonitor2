import test from "node:test";
import assert from "node:assert/strict";

import {
  SessionStore,
  isArchivedSession,
  sessionIdFromEvent,
} from "../lib/sessions.mjs";

test("authoritative snapshot removes ghosts and archived sessions", () => {
  const store = new SessionStore();

  store.reconcile(
    [
      { id: "root-old", title: "old" },
      { id: "child-old", parentID: "root-old" },
    ],
    { "root-old": { type: "working" } },
  );

  const result = store.reconcile(
    [
      { id: "root-new", title: "new" },
      {
        id: "archived",
        title: "archived",
        time: { archived: Date.now() },
      },
    ],
    {
      "root-old": { type: "working" },
      "root-new": { type: "working" },
    },
  );

  assert.deepEqual(result.removed.sort(), ["child-old", "root-old"]);
  assert.equal(store.sessions.has("archived"), false);
  assert.equal(store.sessions.has("root-old"), false);
  assert.equal(store.sessions.has("root-new"), true);
  assert.equal(store.active.has("root-old"), false);
  assert.equal(store.active.has("root-new"), true);
});

test("active ghosts are rejected", () => {
  const store = new SessionStore();
  store.reconcile(
    [{ id: "present" }],
    {
      present: { type: "working" },
      ghost: { type: "working" },
    },
  );

  assert.equal(store.active.size, 1);
  assert.equal(store.active.has("ghost"), false);
});

test("upsert of archived session removes it", () => {
  const store = new SessionStore();
  store.upsert({ id: "a", title: "before" });
  assert.equal(store.sessions.has("a"), true);

  store.upsert({
    id: "a",
    title: "after",
    time: { archived: 123 },
  });

  assert.equal(store.sessions.has("a"), false);
});

test("sessionIdFromEvent supports session.deleted info.id", () => {
  assert.equal(
    sessionIdFromEvent({
      type: "session.deleted",
      properties: { info: { id: "ses_deleted" } },
    }),
    "ses_deleted",
  );
});

test("isArchivedSession uses time.archived", () => {
  assert.equal(isArchivedSession({ time: { archived: 1 } }), true);
  assert.equal(isArchivedSession({ time: {} }), false);
});
