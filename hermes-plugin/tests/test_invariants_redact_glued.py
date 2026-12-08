"""EG.7: a credential glued to other text is still redacted, as on the server (apps/server/src/redact.ts)."""
import random

import pytest

from score_bridge.redact import local_redact, scrub

GLUED = [
    ("sk-aa0-a---", "sk-aa0-a---"),
    ("ASIAIOSFODNN7EXAMPLE_x", "ASIAIOSFODNN7EXAMPLE"),
    ("xASIAIOSFODNN7EXAMPLE", "ASIAIOSFODNN7EXAMPLE"),
    ("ghp_abcdefgh12345678é", "ghp_abcdefgh12345678"),
]


def test_glued_examples_are_redacted():
    for text, secret in GLUED:
        assert secret not in local_redact(text), text


def test_aws_key_ids_are_redacted_wherever_they_sit():
    rng = random.Random(20261207)
    upper = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
    around = upper + "abcxyz_-. é"
    for _ in range(300):
        key = rng.choice(["AKIA", "ASIA"]) + "".join(rng.choice(upper) for _ in range(16))
        before = "".join(rng.choice(around) for _ in range(rng.randint(0, 8)))
        after = "".join(rng.choice(around) for _ in range(rng.randint(0, 8)))
        assert key not in local_redact(before + key + after)


def test_a_key_id_inside_a_credential_name_never_stops_the_value_being_redacted():
    out = local_redact("API_KEY_ASIAIOSFODNN7EXAMPLE=super-secret-value")
    assert "super-secret-value" not in out and "ASIAIOSFODNN7EXAMPLE" not in out
    assert local_redact(out) == out


def test_score_tokens_are_redacted_by_shape_as_on_the_server():
    capability = "xtc_" + "a" * 43
    for token in (capability, "orc_" + "b" * 43, "scm_" + "c" * 43):
        assert token not in local_redact(f"reply with {token} now")
    assert capability not in str(scrub({"args": {"capability": capability}}, lambda text: text))
    assert "/pair#[redacted]" in local_redact("open http://127.0.0.1:8740/pair#" + "d" * 32)


_BODY = "a1B2" * 10


@pytest.mark.parametrize(
    "text",
    ["x" + "sk-" + _BODY, "x_" + "sk-" + "proj-" + _BODY, "my_" + "ghp_" + "Ab3" * 12, "see" + "github_pat_" + "Ab3_" * 16],
)
def test_a_full_length_key_glued_to_text_before_it_is_redacted(text):
    out = local_redact(text)
    assert "[redacted]" in out and "a1B2a1B2" not in out and "Ab3Ab3" not in out
    assert local_redact(out) == out


@pytest.mark.parametrize(
    "text",
    ["task-12345678", "risk-assessment-for-the-q3-budget-review-and-planning", "the desk-booking-system-implementation-plan-v2 is ready"],
)
def test_hyphenated_words_containing_sk_are_left_alone(text):
    assert local_redact(text) == text
