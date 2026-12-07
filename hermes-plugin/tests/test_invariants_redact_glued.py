"""EG.7: a credential glued to other text is still redacted, as on the server (apps/server/src/redact.ts)."""
import random

from score_bridge.redact import local_redact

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
