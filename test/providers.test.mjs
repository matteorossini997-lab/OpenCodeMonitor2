import test from "node:test";
import assert from "node:assert/strict";

import {
  buildContextLimitIndex,
  extractProviders,
} from "../lib/providers.mjs";

test("extractProviders supports OpenCode providers envelope", () => {
  const providers = extractProviders({
    providers: [
      { id: "openai", models: {} },
      { id: "opencode", models: {} },
    ],
  });

  assert.equal(providers.length, 2);
  assert.equal(providers[0].id, "openai");
});

test("extractProviders supports data envelope", () => {
  const providers = extractProviders({
    data: {
      providers: [{ id: "openai", models: {} }],
    },
  });

  assert.equal(providers.length, 1);
});

test("buildContextLimitIndex indexes object model maps", () => {
  const result = buildContextLimitIndex({
    providers: [
      {
        id: "openai",
        models: {
          "gpt-test": {
            id: "gpt-test",
            limit: { context: 128000 },
          },
        },
      },
    ],
  });

  assert.equal(result.limits.get("openai\0gpt-test"), 128000);
  assert.deepEqual(result.stats, {
    providers: 1,
    models: 1,
    contextLimits: 1,
  });
});

test("buildContextLimitIndex supports model arrays and alternate limit shape", () => {
  const result = buildContextLimitIndex([
    {
      providerID: "demo",
      models: [
        {
          modelID: "model-a",
          limits: { context: 65536 },
        },
        {
          modelID: "model-b",
          contextWindow: 32000,
        },
      ],
    },
  ]);

  assert.equal(result.limits.get("demo\0model-a"), 65536);
  assert.equal(result.limits.get("demo\0model-b"), 32000);
  assert.equal(result.stats.contextLimits, 2);
});
