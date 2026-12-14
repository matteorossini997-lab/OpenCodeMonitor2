#!/usr/bin/env python3
import json
import subprocess
import sys
import time
import urllib.error
import urllib.request
from typing import Any

from config_env import read_config, opencode_command

CONFIG = read_config()
DASHBOARD = CONFIG["dashboardUrl"]


class Check:
    def __init__(self) -> None:
        self.failed = 0
        self.warned = 0

    def ok(self, label: str, detail: str = "") -> None:
        suffix = f" — {detail}" if detail else ""
        print(f"[OK]   {label}{suffix}")

    def fail(self, label: str, detail: str = "") -> None:
        self.failed += 1
        suffix = f" — {detail}" if detail else ""
        print(f"[FAIL] {label}{suffix}")

    def warn(self, label: str, detail: str = "") -> None:
        self.warned += 1
        suffix = f" — {detail}" if detail else ""
        print(f"[WARN] {label}{suffix}")


def api(path: str) -> Any:
    output = subprocess.check_output(
        [*opencode_command(), "api", "get", path],
        text=True,
        stderr=subprocess.STDOUT,
        timeout=20,
    )
    value = json.loads(output)
    if isinstance(value, dict) and "data" in value:
        return value["data"]
    return value


def http_json(path: str) -> Any:
    request = urllib.request.Request(
        DASHBOARD + path,
        headers={"Accept": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=5) as response:
        return json.loads(response.read().decode("utf-8"))


def provider_stats(raw: Any) -> tuple[int, int, int]:
    if isinstance(raw, dict) and isinstance(raw.get("providers"), list):
        providers = raw["providers"]
    elif isinstance(raw, dict) and isinstance(raw.get("all"), list):
        providers = raw["all"]
    elif isinstance(raw, list):
        providers = raw
    elif isinstance(raw, dict):
        providers = [
            value for value in raw.values()
            if isinstance(value, dict)
            and (value.get("id") or value.get("providerID") or value.get("providerId"))
        ]
    else:
        providers = []

    models = 0
    limits = 0

    for provider in providers:
        container = provider.get("models") if isinstance(provider, dict) else None
        if isinstance(container, dict):
            model_list = list(container.values())
        elif isinstance(container, list):
            model_list = container
        else:
            model_list = []

        for model in model_list:
            if not isinstance(model, dict):
                continue
            models += 1
            limit = None
            if isinstance(model.get("limit"), dict):
                limit = model["limit"].get("context")
            if limit is None and isinstance(model.get("limits"), dict):
                limit = model["limits"].get("context")
            if limit is None:
                limit = model.get("contextWindow")

            if isinstance(limit, (int, float)) and limit > 0:
                limits += 1

    return len(providers), models, limits


def main() -> int:
    c = Check()
    print("OpenCodeMonitor Milestone A acceptance check")
    print("=" * 44)

    try:
        info = api("/api/info")
        if (
            isinstance(info, dict)
            and isinstance(info.get("version"), str)
            and isinstance(info.get("pid"), int)
            and isinstance(info.get("urls"), list)
            and info["urls"]
        ):
            c.ok(
                "OpenCode /api/info",
                f"v{info['version']} pid={info['pid']} url={info['urls'][0]}",
            )
        else:
            c.fail("OpenCode /api/info", f"unexpected shape: {info!r}")
    except Exception as exc:
        c.fail("OpenCode /api/info", str(exc))

    sessions = []
    active = {}
    try:
        sessions = api("/api/session?limit=100&order=desc")
        active = api("/api/session/active")
        if not isinstance(sessions, list):
            raise TypeError(f"session response is {type(sessions).__name__}")
        if not isinstance(active, dict):
            raise TypeError(f"active response is {type(active).__name__}")

        archived = sum(
            1 for session in sessions
            if isinstance(session, dict)
            and isinstance(session.get("time"), dict)
            and session["time"].get("archived")
        )
        roots = sum(
            1 for session in sessions
            if isinstance(session, dict) and not session.get("parentID")
        )
        children = sum(
            1 for session in sessions
            if isinstance(session, dict) and session.get("parentID")
        )
        c.ok(
            "OpenCode session APIs",
            f"total={len(sessions)} root={roots} child={children} "
            f"archived={archived} active={len(active)}",
        )
    except Exception as exc:
        c.fail("OpenCode session APIs", str(exc))

    try:
        providers = api("/api/provider")
        provider_count, model_count, context_limits = provider_stats(providers)
        if provider_count > 0:
            c.ok(
                "OpenCode provider catalog",
                f"providers={provider_count} models={model_count} "
                f"contextLimits={context_limits}",
            )
            if context_limits == 0:
                c.warn(
                    "Context-limit validation",
                    "provider catalog contains no recognized context limits",
                )
        else:
            c.warn("OpenCode provider catalog", "no providers recognized")
    except Exception as exc:
        c.warn("OpenCode provider catalog", str(exc))

    try:
        health = http_json("/api/health")
        if health.get("ok") is True and health.get("opencode") is True:
            version = health.get("version")
            if version != "0.9.0-dev.3":
                c.fail(
                    "OpenCodeMonitor health",
                    "legacy/wrong service instance is running "
                    f"(reported version={version!r}). "
                    "Reinstall systemd/moto-dashboard.service from this checkout.",
                )
            else:
                c.ok(
                    "OpenCodeMonitor health",
                    f"version={version} events={health.get('events')} "
                    f"degraded={health.get('degraded')}",
                )
        else:
            c.fail("OpenCodeMonitor health", json.dumps(health, ensure_ascii=False))
    except Exception as exc:
        c.fail(
            "OpenCodeMonitor health",
            f"{exc}; deploy/restart moto-dashboard before running this check",
        )

    sources = None
    for attempt in range(5):
        try:
            sources = http_json("/api/sources")
            event_state = (sources.get("events") or {}).get("connected")
            if event_state is True:
                break
        except Exception:
            sources = None
        if attempt < 4:
            time.sleep(2)

    if isinstance(sources, dict):
        items = sources.get("items") or {}
        summary = sources.get("summary") or {}

        for name in ("opencode", "sessions", "events"):
            source = items.get(name) or {}
            status = source.get("status")
            if status == "ok":
                c.ok(
                    f"source:{name}",
                    f"ageMs={source.get('ageMs')} "
                    f"failures={source.get('consecutiveFailures')}",
                )
            else:
                c.fail(
                    f"source:{name}",
                    f"status={status} error={source.get('lastError')}",
                )

        event_state = (sources.get("events") or {}).get("connected")
        if event_state is True:
            c.ok("OpenCode SSE", "connected")
        else:
            c.fail(
                "OpenCode SSE",
                json.dumps(sources.get("events"), ensure_ascii=False),
            )

        optional = ("providers", "system", "codenomad", "quota")
        for name in optional:
            source = items.get(name) or {}
            status = source.get("status")
            if status in ("ok", "degraded", "stale"):
                method = c.ok if status == "ok" else c.warn
                method(f"source:{name}", f"status={status}")
            else:
                c.warn(
                    f"source:{name}",
                    f"status={status} error={source.get('lastError')}",
                )

        if summary.get("degraded"):
            c.warn("source summary", json.dumps(summary))
        else:
            c.ok("source summary", json.dumps(summary))
    else:
        c.fail("OpenCodeMonitor source diagnostics", "no /api/sources response")

    print()
    print(f"Result: {c.failed} failed, {c.warned} warnings")
    if c.failed:
        return 1

    print("Milestone A runtime acceptance: PASS")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
