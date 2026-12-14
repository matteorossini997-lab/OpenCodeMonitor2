import test from "node:test";
import assert from "node:assert/strict";

import {
  consumeSSE,
  parseSSEBlock,
} from "../lib/events.mjs";

test("parseSSEBlock joins data lines and reads metadata", () => {
  const frame = parseSSEBlock(
    "event: update\nid: 7\nretry: 1500\ndata: {\"a\":1,\ndata: \"b\":2}",
  );

  assert.equal(frame.event, "update");
  assert.equal(frame.id, "7");
  assert.equal(frame.retry, 1500);
  assert.equal(frame.data, '{"a":1,\n"b":2}');
});

test("parseSSEBlock ignores comment-only blocks", () => {
  assert.equal(parseSSEBlock(": keepalive"), null);
});

test("consumeSSE parses JSON events across multiple frames", async () => {
  const response = new Response(
    'data: {"type":"one"}\n\n' +
    ': ping\n\n' +
    'event: message\ndata: {"type":"two"}\n\n',
    {
      headers: { "content-type": "text/event-stream" },
    },
  );

  const events = [];
  await consumeSSE(response, {
    onEvent: (event) => events.push(event),
  });

  assert.deepEqual(events, [
    { type: "one" },
    { type: "two" },
  ]);
});

test("consumeSSE reports malformed JSON without aborting following frames", async () => {
  const response = new Response(
    "data: not-json\n\n" +
    'data: {"ok":true}\n\n',
  );

  const events = [];
  const malformed = [];

  await consumeSSE(response, {
    onEvent: (event) => events.push(event),
    onMalformed: (error) => malformed.push(String(error.message)),
  });

  assert.equal(malformed.length, 1);
  assert.deepEqual(events, [{ ok: true }]);
});
