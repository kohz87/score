"""EG.4: bugs fixed 2026-10-18..25 in the bridge plugin, pinned over many generated inputs.

11.6a Sonnet review: comment limits count UTF-16 units (the server's unit) and a blank path names nothing.
11.1d security review: the hook path never raises from the args digest, and gives none for huge arguments.
"""

import random

import pytest

from score_bridge.exchanges import _comments_problem
from score_bridge.sender_capture import _args_digest

RNG = random.Random(20261207)
SPEC = {"maxItems": 5}


def comment(path, line=1, text="look"):
    return {"path": path, "line": line, "text": text}


def test_a_path_is_limited_in_utf16_units_not_in_characters():
    for _ in range(60):
        astral = RNG.randint(513, 700)  # one astral character = two UTF-16 units, one Python character
        assert _comments_problem(SPEC, [comment("\U0001f600" * astral)]) == "comment path is not valid"
        fits = RNG.randint(1, 512)
        assert _comments_problem(SPEC, [comment("\U0001f600" * fits)]) is None
        bmp = RNG.randint(1, 1024)
        assert _comments_problem(SPEC, [comment("a" * bmp)]) is None
        assert _comments_problem(SPEC, [comment("a" * RNG.randint(1025, 1300))]) == "comment path is not valid"


@pytest.mark.parametrize("blank", ["", " ", "   ", "\t", " \t ", " ", "　"])
def test_a_path_of_only_white_space_names_nothing(blank):
    assert _comments_problem(SPEC, [comment(blank)]) == "comment path is not valid"


@pytest.mark.parametrize("bad", ["a\0b", "a\nb", "a\rb"])
def test_a_path_with_a_nul_or_a_line_break_is_refused(bad):
    assert _comments_problem(SPEC, [comment(bad)]) == "comment path is not valid"


def test_line_and_text_limits():
    for _ in range(60):
        assert _comments_problem(SPEC, [comment("a.ts", line=RNG.randint(1, 1000000))]) is None
        assert "line" in _comments_problem(SPEC, [comment("a.ts", line=RNG.choice([0, -1, 1000001, 10**9]))])
        assert _comments_problem(SPEC, [comment("a.ts", text="x" * RNG.randint(1, 1000))]) is None
        # The text limit is in UTF-8 bytes: 334 three-byte characters are over it.
        assert "UTF-8 bytes" in _comments_problem(SPEC, [comment("a.ts", text="€" * RNG.randint(334, 400))])
    assert _comments_problem(SPEC, [comment("a.ts", text="")]) is not None
    assert _comments_problem(SPEC, [comment("a.ts", line=True)]) is not None  # a bool is not a line number


def test_too_many_comments_are_refused():
    assert _comments_problem(SPEC, [comment("a.ts")] * 5) is None
    assert _comments_problem(SPEC, [comment("a.ts")] * 6) == "comments: at most 5"


def test_the_args_digest_never_raises_and_is_none_for_anything_that_is_not_plain_json():
    looped = {}
    looped["self"] = looped
    deep = current = {}
    for _ in range(200_000):
        current["n"] = {}
        current = current["n"]
    for args in (looped, deep, {"x": float("inf")}, {"x": float("nan")}, {"x": object()}, {"x": {1, 2}}):
        assert _args_digest({"args": args}) is None
    for args in (None, "text", 5, [1, 2]):
        assert _args_digest({"args": args}) is None
    assert _args_digest({}) is None


def test_the_args_digest_is_bounded_at_one_megabyte_of_canonical_json():
    assert _args_digest({"args": {"t": "a" * 1_100_000}}) is None
    assert _args_digest({"args": {"t": "a" * 999_000}}) is not None


def test_the_args_digest_ignores_key_order_and_changes_with_any_value():
    for _ in range(60):
        keys = [f"k{i}" for i in range(RNG.randint(2, 6))]
        values = {k: RNG.randint(0, 99) for k in keys}
        shuffled = dict(RNG.sample(list(values.items()), len(values)))
        assert _args_digest({"args": values}) == _args_digest({"args": shuffled})
        changed = dict(values, **{keys[0]: values[keys[0]] + 1})
        assert _args_digest({"args": values}) != _args_digest({"args": changed})
