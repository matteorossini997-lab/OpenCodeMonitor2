# Device validation checklist

Use these checks to validate an OpenMonitorMobile installation.

All commands are read-only except that the plugin RPC performs live quota/report work. None of the commands below should invoke an LLM prompt.

## 1. OpenCode daemon

```sh
node scripts/config.mjs opencode api get /api/info
```

Expected:

- valid JSON;
- `version` is present;
- `pid` is present;
- at least one loopback URL is present.

## 2. Session summary

```sh
python3 scripts/inspect-opencode.py sessions
```

Check:

- root count;
- child count;
- archived count;
- active count;
- deleted sessions should disappear from the authoritative snapshot;
- a subagent should retain its `parentID`.

## 3. Provider/model context limits

```sh
python3 scripts/inspect-opencode.py context
```

This prints only metadata needed for dashboard calculations: session title/id, provider/model, token counts and context limit. It does not print prompt/message text.

We want to confirm that `contextLimit` is non-null for the models in active/recent sessions.

## 4. Quota RPC

```sh
python3 scripts/inspect-opencode.py quota
```

Check that:

- `state` is `output`;
- a structured `document` exists;
- provider sections contain `kind=quota` blocks;
- rows contain `label`, `barPercent`, `value`, and `reset`.

## 5. Current session-tree tokens

Pass a root session ID:

```sh
python3 scripts/inspect-opencode.py tokens ses_xxxxxxxxx
```

Check:

- summary totals;
- model breakdown;
- session tree;
- unknown-pricing models.

## 6. Existing dashboard

```sh
curl -s "$(node scripts/config.mjs url)/api/health"
```

Expected baseline shape:

```json
{"ok":true,"pid":12345,"opencode":true}
```

The health endpoint is a read-only diagnostic.
