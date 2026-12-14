# Data sources — validated on OpenMonitorMobile

This document describes the OpenCode and optional quota-plugin data sources examined for compatibility with the dashboard.

## OpenCode daemon discovery

Device build:

- OpenCode: `2.0.21`
- binary: `opencode2`
- illustrative shared service URL (not a device address): `http://127.0.0.1:49152`

The compatible health/discovery route is:

```sh
node scripts/config.mjs opencode api get /api/info
```

Illustrative response shape (example PID and port):

```json
{
  "version": "2.0.21",
  "pid": 4242,
  "urls": ["http://127.0.0.1:49152"],
  "paths": {
    "tmp": "/tmp/opencode"
  }
}
```

Do **not** use `/global/health` as a health check on this build. It falls back to the OpenCode web SPA.

## Sessions

Canonical OpenCode sources:

```text
GET /api/session
GET /api/session/active
GET /api/event
```

The session endpoint provides an authoritative snapshot rather than an append-only cache.

Important fields:

```text
id
parentID
title
model
cost
tokens
time.updated
time.archived
```

Session relationships and reconciliation:

- roots are sessions without `parentID`;
- children/subagents are attached only to their real parent;
- archived sessions are hidden;
- orphan children are not promoted to fake root sessions;
- `session.deleted` removes a session immediately from the live cache;
- periodic snapshot reconciliation removes stale/ghost sessions.

The current client retains an orphan-session fallback.

## Optional opencode-quota plugin RPC reference

These commands document the plugin API for manual inspection; they do not imply that the current dashboard uses the RPC as its quota source.

The installed plugin exposes the RPC:

```text
slkiser.opencode-quota
```

OpenCode exposes plugin RPCs through:

```text
POST /api/rpc/{rpcID}/{method}
```

### Quota

Validated command:

```sh
node scripts/config.mjs opencode api post \
  /api/rpc/slkiser.opencode-quota/command \
  -d '{"input":{"command":"quota"}}'
```

The useful payload is `output.document`, not the formatted text in `output.output`.

Validated document structure:

```text
document
└── sections[]
    └── blocks[]
        kind: "quota"
        provider
        percentMode: "remaining"
        rows[]
            label
            barPercent
            value
            reset
            notes[]
```

On the test device the plugin correctly returned providers that CodeNomad's own usage backend did not fully represent.

Example windows observed:

- OpenAI Plus: `5h`, `Week`
- OpenCode Go: `5h`, `Week`, `Month`

Available reporting windows vary by provider.

### Session-tree token report

Validated command:

```sh
node scripts/config.mjs opencode api post \
  /api/rpc/slkiser.opencode-quota/command \
  -d '{"input":{"command":"tokens_session_all","sessionID":"SESSION_ID"}}'
```

The useful structured sections observed are:

```text
summary
models
session-tree
unknown-pricing
```

The `models` table provides:

```text
Source
Model
Input
Output
Cache read
Cache write
Reasoning
Tokens
Cost
```

The `session-tree` table provides:

```text
Relation
Parent
Session
Cost
Tokens
Messages
Title
```

The total token count can include models without pricing. Cost and token coverage must therefore be presented separately: a token total may be complete while the cost is partial.

## Other useful plugin commands

The installed plugin also exposes:

```text
tokens_today
tokens_daily
tokens_weekly
tokens_monthly
tokens_all
tokens_session
tokens_session_all
tokens_between
quota
quota_status
quota_announcements
pricing_refresh
```

Plugin RPC calls obtain reports without adding slash commands to conversation history.

## Context occupancy

Context occupancy can be calculated from OpenCode message/model data.

Reference formula:

```text
contextUsed =
    input
  + cache.read
  + cache.write

contextPercent =
    contextUsed / model.limit.context * 100
```

Model-limit and assistant-token fields can vary between OpenCode versions.

