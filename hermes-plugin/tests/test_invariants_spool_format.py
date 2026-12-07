"""Invariants of the spool's durable record format (EG.8)."""
import json
import random
from pathlib import Path

import pytest

from score_bridge import HOOKS, spool_format as fmt

AT = "2026-12-07T00:00:00Z"


def event(counter, hook="pre_tool_call", **extra):
    base = {"counter": counter, "hook": hook, "at": AT, "sessionKey": None, "sessionId": "s", "toolCallId": None,
            "payload": {"tool": "shell"}}
    base.update(extra)
    return base


def test_every_hook_the_plugin_registers_makes_a_valid_event():
    for hook in HOOKS:
        assert fmt._valid_event(event(1, hook)), hook


def test_encode_is_one_strict_json_line_that_round_trips():
    rng = random.Random(20261207)
    for _ in range(50):
        events = [event(i + 1, rng.choice(HOOKS)) for i in range(rng.randint(0, 6))]
        raw = fmt.encode(events, last_counter=len(events), pending_gap=rng.random() < 0.5)
        assert raw.endswith(b"\n") and raw.count(b"\n") == 1 and raw.isascii()
        record = json.loads(raw)
        assert record["events"] == events and record["lastCounter"] == len(events)


def test_encode_refuses_non_finite_numbers():
    for bad in (float("nan"), float("inf"), float("-inf")):
        with pytest.raises(ValueError):
            fmt.encode([event(1, payload={"x": bad})])


@pytest.mark.parametrize("counter", [0, -1, 1.0, True, "1", None])
def test_a_counter_must_be_a_positive_int_never_a_bool_or_float(counter):
    assert not fmt._valid_event(event(counter))


@pytest.mark.parametrize("at", ["2026-12-07T00:00:00", "yesterday", "", 5, None])
def test_a_timestamp_needs_an_offset_and_must_parse(at):
    assert not fmt._valid_event(event(1, at=at))


def test_every_gap_has_dropped_equal_to_its_span_exhaustively_over_a_small_grid():
    for first in range(-1, 8):
        for last in range(-1, 8):
            for dropped in range(-1, 10):
                gap = fmt.gap_event(first, last, AT)
                gap["payload"]["dropped"] = dropped
                expected = 0 < first <= last and dropped == last - first + 1
                assert fmt._valid_event(gap) is expected, (first, last, dropped)


def test_a_gap_event_built_by_the_plugin_is_always_valid_when_its_span_is():
    for first in range(1, 20):
        for last in range(first, 22):
            assert fmt._valid_event(fmt.gap_event(first, last, AT))


def test_session_ids_may_be_null_but_never_empty_or_missing():
    for key in ("sessionKey", "sessionId", "toolCallId"):
        assert fmt._valid_event(event(1, **{key: None}))
        assert not fmt._valid_event(event(1, **{key: ""}))
        missing = event(1)
        del missing[key]
        assert not fmt._valid_event(missing)


FIXTURE = Path(__file__).parent / "fixtures" / "invariant-bridge-events.json"


def sample_events():
    """One event per registered hook, plus gap events: what scripts/web-plugin-invariants.test.mjs parses with the contract."""
    events = [event(index + 1, hook, sessionKey="agent:lead", toolCallId="call-1") for index, hook in enumerate(HOOKS)]
    base = len(events)
    events += [fmt.gap_event(base + 1, base + 1, AT), fmt.gap_event(base + 2, base + 9, AT)]
    corrupt = fmt.gap_event(base + 10, base + 10, AT)
    corrupt["payload"]["corrupt_records"] = 2
    events.append(corrupt)
    return events


def test_the_fixture_the_contract_side_parses_is_exactly_what_the_plugin_builds_and_accepts():
    events = sample_events()
    assert all(fmt._valid_event(e) for e in events)
    assert json.loads(FIXTURE.read_text()) == events
