import test from "node:test";
import assert from "node:assert/strict";

import { SourceRegistry } from "../lib/state.mjs";

test("source success becomes stale after ttl", () => {
  let now = 1_000;
  const registry = new SourceRegistry({ now: () => now });
  registry.define("sessions", { ttlMs: 500, required: true });

  registry.success("sessions", { count: 2 });
  assert.equal(registry.get("sessions").status, "ok");
  assert.equal(registry.get("sessions").stale, false);

  now = 1_501;
  assert.equal(registry.get("sessions").status, "stale");
  assert.equal(registry.get("sessions").stale, true);
  assert.equal(registry.summary().degraded, true);
});

test("failure preserves the last successful snapshot metadata", () => {
  let now = 10;
  const registry = new SourceRegistry({ now: () => now });
  registry.define("providers", { ttlMs: 1_000 });

  registry.success("providers", { providers: 3 });
  now = 20;
  registry.failure("providers", new Error("temporary failure"));

  const source = registry.get("providers");
  assert.equal(source.status, "degraded");
  assert.equal(source.lastError, "temporary failure");
  assert.deepEqual(source.metadata, { providers: 3 });
  assert.equal(source.consecutiveFailures, 1);
});

test("failure before first success reports error", () => {
  const registry = new SourceRegistry({ now: () => 100 });
  registry.define("events", { required: true });
  registry.failure("events", "offline");

  assert.equal(registry.get("events").status, "error");
  assert.equal(registry.summary().degraded, true);
});
