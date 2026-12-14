"""Read the same configuration as the backend, without shell evaluation."""
import json
import subprocess
from pathlib import Path

HELPER = Path(__file__).resolve().with_name("config.mjs")


def opencode_command() -> list[str]:
    return ["node", str(HELPER), "opencode"]


def read_config() -> dict:
    return json.loads(subprocess.check_output(
        ["node", str(HELPER), "client-json"], text=True
    ))
