"""RT.R2-2: Google and xAI keys are redacted as on the server (apps/server/src/redact.ts)."""
import random
import string

import pytest

from score_bridge.redact import local_redact

_ALNUM = string.ascii_letters + string.digits
# Put together at run time: no text shaped like a key sits in the repository.
SHAPES = [("AI" + "za", _ALNUM + "-_", 35), ("xai" + "-", _ALNUM, 80), ("xai" + "-", _ALNUM, 20)]


@pytest.mark.parametrize(("prefix", "chars", "length"), SHAPES)
def test_google_and_xai_keys_are_redacted_wherever_they_sit(prefix, chars, length):
    rng = random.Random(20261222)
    around = _ALNUM + "_-. é"
    for _ in range(200):
        key = prefix + "".join(rng.choice(chars) for _ in range(length))
        before = "".join(rng.choice(around) for _ in range(rng.randint(0, 8)))
        after = "".join(rng.choice(around) for _ in range(rng.randint(0, 8)))
        # Compared to a bool, so that a failure prints no key.
        assert (key in local_redact(before + key + after)) is False
        named = local_redact(f"API_KEY_{key}=super-secret-value")
        assert (key in named or "super-secret-value" in named) is False
        assert (local_redact(named) == named) is True


def test_words_with_the_prefix_stay():
    for text in ("xai-grok and AIza are names", "the xai-provider-adapters-and-their-prices"):
        assert local_redact(text) == text


@pytest.mark.parametrize("before", ["Use this:\n", "Settings: ", "a: b:\r\n  ", "note =\n\n", '{"cmd": "'])
@pytest.mark.parametrize("name", ["API_KEY=", "export SECRET = ", "password: "])
def test_a_key_under_a_line_that_ends_with_a_colon_is_redacted(before, name):
    clean = local_redact(before + name + "Zq7Rt2Lm9\nNext line")
    assert ("Zq7Rt2Lm9" in clean) is False
    assert clean.startswith(before[:4]) and "Next line" in clean
