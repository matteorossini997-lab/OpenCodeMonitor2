#!/usr/bin/env python3
import json
import subprocess
import sys
from typing import Any

from config_env import opencode_command


def run_api(method: str, path: str, data: dict[str, Any] | None = None) -> Any:
    cmd = [*opencode_command(), "api", method, path]
    if data is not None:
        cmd += ["-d", json.dumps(data, separators=(",", ":"))]
    out = subprocess.check_output(cmd, text=True, stderr=subprocess.STDOUT)
    return json.loads(out)


def unwrap(value: Any) -> Any:
    if isinstance(value, dict) and "data" in value:
        return value["data"]
    return value


def sessions() -> list[dict[str, Any]]:
    value = unwrap(run_api("get", "/api/session?limit=100&order=desc"))
    return value if isinstance(value, list) else []


def active_sessions() -> dict[str, Any]:
    value = unwrap(run_api("get", "/api/session/active"))
    return value if isinstance(value, dict) else {}


def assistant_infos(messages: Any) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    if not isinstance(messages, list):
        return result
    for item in messages:
        if not isinstance(item, dict):
            continue
        info = item.get("info", item)
        if isinstance(info, dict) and info.get("role") == "assistant":
            result.append(info)
    return result


def provider_map() -> dict[str, dict[str, Any]]:
    raw = unwrap(run_api("get", "/api/provider"))
    if isinstance(raw, dict) and isinstance(raw.get("providers"), list):
        providers = raw["providers"]
    elif isinstance(raw, list):
        providers = raw
    else:
        providers = []

    result: dict[str, dict[str, Any]] = {}
    for provider in providers:
        if isinstance(provider, dict) and provider.get("id"):
            result[str(provider["id"])] = provider
    return result


def model_for(provider: dict[str, Any], model_id: str | None) -> dict[str, Any]:
    if not model_id:
        return {}
    models = provider.get("models", {})
    if isinstance(models, dict):
        model = models.get(model_id)
        return model if isinstance(model, dict) else {}
    if isinstance(models, list):
        for model in models:
            if isinstance(model, dict) and model.get("id") == model_id:
                return model
    return {}


def cmd_sessions() -> None:
    ss = sessions()
    active = active_sessions()

    print("=== SESSION SUMMARY ===")
    print("total:", len(ss))
    print("root:", sum(1 for s in ss if not s.get("parentID")))
    print("child:", sum(1 for s in ss if s.get("parentID")))
    print("archived:", sum(1 for s in ss if (s.get("time") or {}).get("archived")))
    print("active:", len(active))
    print()

    for s in ss:
        model = s.get("model") if isinstance(s.get("model"), dict) else {}
        print(json.dumps({
            "id": s.get("id"),
            "parentID": s.get("parentID"),
            "title": s.get("title"),
            "archived": (s.get("time") or {}).get("archived"),
            "updated": (s.get("time") or {}).get("updated"),
            "active": s.get("id") in active,
            "agent": s.get("agent"),
            "provider": model.get("providerID"),
            "model": model.get("id"),
            "cost": s.get("cost"),
            "tokens": s.get("tokens"),
        }, ensure_ascii=False))


def cmd_context() -> None:
    ss = sessions()
    providers = provider_map()

    for s in ss:
        if (s.get("time") or {}).get("archived"):
            continue
        sid = s.get("id")
        if not sid:
            continue

        try:
            messages = unwrap(run_api("get", f"/api/session/{sid}/message?limit=20&order=desc"))
            infos = assistant_infos(messages)
            if not infos:
                continue

            latest = max(infos, key=lambda x: (x.get("time") or {}).get("created", 0))
            provider_id = latest.get("providerID")
            model_id = latest.get("modelID")

            provider = providers.get(str(provider_id), {})
            model = model_for(provider, str(model_id) if model_id is not None else None)

            tokens = latest.get("tokens") if isinstance(latest.get("tokens"), dict) else {}
            cache = tokens.get("cache") if isinstance(tokens.get("cache"), dict) else {}

            input_tokens = tokens.get("input") or 0
            cache_read = cache.get("read") or 0
            cache_write = cache.get("write") or 0
            used = input_tokens + cache_read + cache_write

            limit = None
            if isinstance(model.get("limit"), dict):
                limit = model["limit"].get("context")

            pct = round(used / limit * 100, 2) if isinstance(limit, (int, float)) and limit > 0 else None

            print(json.dumps({
                "sessionID": sid,
                "title": s.get("title"),
                "parentID": s.get("parentID"),
                "provider": provider_id,
                "model": model_id,
                "input": input_tokens,
                "cacheRead": cache_read,
                "cacheWrite": cache_write,
                "contextUsed": used,
                "contextLimit": limit,
                "contextPercent": pct,
            }, ensure_ascii=False))

        except Exception as exc:
            print(json.dumps({
                "sessionID": sid,
                "error": str(exc),
            }, ensure_ascii=False))


def rpc_command(command: str, session_id: str | None = None) -> Any:
    payload: dict[str, Any] = {"command": command}
    if session_id:
        payload["sessionID"] = session_id
    return run_api(
        "post",
        "/api/rpc/slkiser.opencode-quota/command",
        {"input": payload},
    )


def cmd_quota() -> None:
    raw = rpc_command("quota")
    output = raw.get("output", raw) if isinstance(raw, dict) else raw

    if not isinstance(output, dict):
        print(json.dumps(raw, ensure_ascii=False, indent=2))
        return

    document = output.get("document")
    print(json.dumps({
        "state": output.get("state"),
        "command": output.get("command"),
        "title": output.get("title"),
        "document": document,
    }, ensure_ascii=False, indent=2))


def cmd_tokens(session_id: str) -> None:
    raw = rpc_command("tokens_session_all", session_id)
    output = raw.get("output", raw) if isinstance(raw, dict) else raw

    if not isinstance(output, dict):
        print(json.dumps(raw, ensure_ascii=False, indent=2))
        return

    print(json.dumps({
        "state": output.get("state"),
        "command": output.get("command"),
        "title": output.get("title"),
        "document": output.get("document"),
    }, ensure_ascii=False, indent=2))


def usage() -> None:
    print(
        "usage:\n"
        "  inspect-opencode.py sessions\n"
        "  inspect-opencode.py context\n"
        "  inspect-opencode.py quota\n"
        "  inspect-opencode.py tokens SESSION_ID",
        file=sys.stderr,
    )


def main() -> int:
    if len(sys.argv) < 2:
        usage()
        return 2

    command = sys.argv[1]

    try:
        if command == "sessions":
            cmd_sessions()
        elif command == "context":
            cmd_context()
        elif command == "quota":
            cmd_quota()
        elif command == "tokens" and len(sys.argv) == 3:
            cmd_tokens(sys.argv[2])
        else:
            usage()
            return 2
    except subprocess.CalledProcessError as exc:
        print(exc.output or str(exc), file=sys.stderr)
        return exc.returncode or 1
    except Exception as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
