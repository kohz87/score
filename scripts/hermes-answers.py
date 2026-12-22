"""Prints what Hermes answers for each command of the command check's list. It reads text and runs none of the commands.

Usage: python3 -I scripts/hermes-answers.py <approval_detection.py> <commit> <commands.json> > hermes-answers.json

Only the one Hermes file is loaded. Two things it imports elsewhere are missing: the ANSI stripping is given below, and
without `cron.lifecycle_guard` a spliced gateway command (`launchctl kick"start"`) gets no answer from Hermes here.
"""

import hashlib
import importlib.util
import json
import os
import re
import sys
import types

ANSI = re.compile(r"\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])")
HOME = "/home/lead"


def load(path: str):
    # The file folds the home of the user it runs for, so the answers must not depend on who runs this.
    os.environ["HOME"] = HOME
    os.environ.pop("HERMES_HOME", None)
    os.environ.pop("SUDO_PASSWORD", None)
    sys.dont_write_bytecode = True
    strip = types.ModuleType("tools.ansi_strip")
    strip.strip_ansi = lambda text: ANSI.sub("", text)
    sys.modules["tools"] = types.ModuleType("tools")
    sys.modules["tools.ansi_strip"] = strip
    spec = importlib.util.spec_from_file_location("approval_detection", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def commands(lists: dict) -> list[str]:
    found = [command for row in lists["keys"] for command in row["matches"] + row["nearMisses"]]
    return list(dict.fromkeys(found + lists["programs"] + lists["disguised"] + lists["everyday"]))


def answer(hermes, command: str) -> dict:
    blocked, why = hermes.detect_hardline_command(command)
    if not blocked:
        blocked, why = hermes._check_sudo_stdin_guard(command)
    dangerous, key, _ = hermes.detect_dangerous_command(command)
    return {"command": command, "blocked": why if blocked else None, "dangerous": key if dangerous else None}


def main() -> None:
    path, commit, listed = sys.argv[1:4]
    with open(path, "rb") as file:
        sha = hashlib.sha256(file.read()).hexdigest()
    with open(listed, encoding="utf-8") as file:
        lists = json.load(file)
    hermes = load(path)
    source = {
        "repository": "NousResearch/hermes-agent",
        "file": "tools/approval_detection.py",
        "commit": commit,
        "sha256": sha,
        "home": HOME,
    }
    print(json.dumps({"source": source, "answers": [answer(hermes, c) for c in commands(lists)]}, indent=2))


main()
