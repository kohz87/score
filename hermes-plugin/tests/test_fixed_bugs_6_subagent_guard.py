"""Fixed bugs (00af5905, 9373c7c3): a task list Hermes accepts as a JSON string was counted as one task, so a batch
could pass the limit; a refused or limited batch must follow the same rule whichever shape carries the tasks."""
import json
import random
from pathlib import Path

from score_bridge.subagent_guard import SubagentGuard, policy_path

SESSION = "score-room-job-lead"


def guard_with(tmp: Path, **policy) -> SubagentGuard:
    path = policy_path(tmp, SESSION)
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps({"v": 1, "inline": True, "enabled": True, "maxConcurrent": 4, "maxTotal": 20, "used": 0, **policy}))
    return SubagentGuard(home=tmp, lineage=lambda _id: None)


def call(guard, tasks):
    return guard.pre_tool_call(tool_name="delegate_task", args={"tasks": tasks}, session_id=SESSION)


def test_list_and_json_string_batches_get_the_same_answer(tmp_path):
    rng = random.Random(20261207)
    for round_ in range(60):
        at_once = rng.randint(1, 6)
        total = rng.randint(at_once, 25)
        used = rng.randint(0, total)
        count = rng.randint(1, 9)
        tasks = [{"goal": f"g{n}"} for n in range(count)]
        # A fresh directory each time: the guard remembers what it let through.
        folder = tmp_path / str(round_)
        folder.mkdir()
        as_list = call(guard_with(folder, maxConcurrent=at_once, maxTotal=total, used=used), tasks)
        folder2 = tmp_path / f"s{round_}"
        folder2.mkdir()
        as_string = call(guard_with(folder2, maxConcurrent=at_once, maxTotal=total, used=used), json.dumps(tasks))
        allowed = count <= at_once and used + count <= total
        assert (as_list is None) == allowed, (at_once, total, used, count)
        assert (as_string is None) == allowed, (at_once, total, used, count)


def test_a_string_that_is_not_a_list_counts_as_one_task(tmp_path):
    for text in ["not json", "{}", "[]", '"x"', "3", "null"]:
        folder = tmp_path / str(abs(hash(text)))
        folder.mkdir()
        assert call(guard_with(folder, maxConcurrent=1), text) is None
