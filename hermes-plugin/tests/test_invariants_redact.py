"""Invariants of score_bridge.redact (EG.8): what the code assumes but never states.

Statuses are recorded in docs/invariants/web-plugin.md. Everything here is a loop over a fixed list or a seeded
random.Random(20261207); none of it is a proof beyond the finite lists it walks.
"""
import json
import random

import pytest

from score_bridge import redact

IDENTITY = lambda text: text  # noqa: E731  (Hermes' own redactor is not under test here)

# Made-up secrets, one per pattern family in redact._PATTERNS.
SECRETS = [
    "sk-abcdefgh12345678",
    "sk-or-v1-abcdefgh1234",
    "ghp_abcdefgh12345678",
    "github_pat_abcdefgh12345678",
    "AKIA" "ABCDEFGHIJKLMNOP",
    "ASIAABCDEFGHIJKLMNOP",
    # An opaque 40-character string is only recognised after a key/token/secret/password label (see test below).
    "token abcdefghijklmnopqrstuvwxyz0123456789ABCD",
]
CONTEXTS = [
    "{s}",
    "prefix {s} suffix",
    "note: use {s}.",
    "line one\nline two {s}\nline three",
    '{{"value": "{s}"}}',
]
NAMES = ["password", "passwd", "secret", "token", "apikey", "accesskey", "privatekey",
         "clientsecret", "authorization", "cookie", "credential"]


def corpus():
    rng = random.Random(20261207)
    texts = []
    for secret in SECRETS:
        for context in CONTEXTS:
            texts.append(context.replace("{s}", secret).replace("{{", "{").replace("}}", "}"))
    texts += [
        "password=hunter2", "token: abc123", "https://user:pw@example.com/path", "curl -H 'Authorization: Bearer abc.def'",
        "https://example.com/cb?token=abc&x=1", "-----BEGIN " "PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----",
        "plain text with nothing in it", "", "a=b", "KEY = VALUE", "---END PRIVATE KEY-----",
    ]
    alphabet = "abcdefgh=:;&?/ \n\"'-_[]{}0123456789"
    texts += ["".join(rng.choice(alphabet) for _ in range(rng.randint(0, 80))) for _ in range(300)]
    return texts


def test_local_redact_is_idempotent():
    for text in corpus():
        once = redact.local_redact(text)
        assert redact.local_redact(once) == once, text


@pytest.mark.parametrize("secret", SECRETS)
@pytest.mark.parametrize("context", CONTEXTS)
def test_known_secret_shapes_never_survive_local_redact(secret, context):
    text = context.replace("{s}", secret).replace("{{", "{").replace("}}", "}")
    value = secret.split(" ")[-1]
    assert value not in redact.local_redact(text)
    assert value not in json.dumps(redact.scrub({"command": text}, IDENTITY))


def test_credential_key_is_case_and_separator_insensitive_for_every_listed_name():
    for name in NAMES:
        for variant in (name, name.upper(), name.title(), "x_" + name, name + "_y", "my-" + name, name[:3] + "_" + name[3:]):
            assert redact.credential_key(variant), variant


def test_credential_key_rejects_ordinary_names_but_matches_by_substring():
    for name in ("path", "name", "command", "count", "id"):
        assert not redact.credential_key(name), name
    # The rule is a substring match, so a counter named for tokens is treated as a credential key (a harmless over-match).
    assert redact.credential_key("max_tokens_used")


def test_scrub_output_is_strict_json_and_within_the_payload_cap():
    rng = random.Random(20261207)

    def value(depth=0):
        kind = rng.randint(0, 6 if depth < 5 else 3)
        if kind == 0:
            return "".join(rng.choice("abc =:\n") for _ in range(rng.choice([0, 5, 200, 20_000])))
        if kind == 1:
            return rng.randint(-10**6, 10**6)
        if kind == 2:
            return rng.choice([None, True, False, 1.5, float("nan"), float("inf")])
        if kind == 3:
            return "x" * rng.choice([100, 5000, 17_000])
        if kind in (4, 5):
            return {rng.choice(["a", "_hidden", "token", "result", "content", "k" * 20]): value(depth + 1)
                    for _ in range(rng.randint(0, 8))}
        return [value(depth + 1) for _ in range(rng.randint(0, 8))]

    for _ in range(60):
        out = redact.scrub(value(), IDENTITY)
        raw = json.dumps(out, ensure_ascii=True, allow_nan=False)  # raises on NaN / non-JSON
        assert len(raw) <= redact.PAYLOAD_CAP + 64


def test_scrub_drops_private_keys_and_never_returns_an_over_long_leaf():
    out = redact.scrub({"_secret_cache": "x", "ok": "y" * 20_000, "nested": {"_a": 1, "b": "z"}}, IDENTITY)
    assert "_secret_cache" not in out and "_a" not in out["nested"]
    assert len(out["ok"]) <= redact.LEAF_CAP or out["ok"].startswith("[omitted")


def test_credential_valued_keys_are_replaced_whatever_the_value_type():
    for child in ("hunter2", {"a": "b"}, ["x"]):
        assert redact.scrub({"password": child}, IDENTITY) == {"password": "[redacted]"}


def test_scrub_replaces_a_failing_or_non_string_redactor_result_without_leaking():
    def broken(_):
        raise RuntimeError("boom")

    # A raising redactor falls back to the raw text, which local_redact still cleans.
    assert "sk-abcdefgh12345678" not in json.dumps(redact.scrub({"a": "sk-abcdefgh12345678"}, broken))
    # Keys go through the redactor too, so a non-string result replaces the key as well as the value.
    assert redact.scrub({"a": "plain"}, lambda _: 5) == {"[redacted]": "[redacted]"}


def test_redact_tail_is_bounded_and_a_secret_straddling_the_raw_cut_never_survives():
    secret = "sk-abcdefgh12345678"
    window = redact.LEAF_CAP + redact.TAIL_MARGIN
    # Slide the raw cut across every character of the secret (and one either side).
    for k in range(-1, len(secret) + 2):
        after = window - k
        raw_all = "a" * 5000 + " " + secret + " " + "z" * (after - 1)
        source = redact.tail_source(raw_all)
        assert source is not None
        raw, full = source
        assert len(raw) == window
        text, cut = redact.redact_tail(raw, full, IDENTITY)
        assert len(text) <= redact.LEAF_CAP and cut is True
        assert secret[3:] not in text, k
        assert secret not in text, k


def test_a_short_output_is_never_marked_cut():
    for size in (0, 1, 100, redact.LEAF_CAP):
        text, cut = redact.redact_tail("x" * size, size, IDENTITY)
        assert cut is False and len(text) == size


def test_redact_watch_output_never_exceeds_the_leaf_cap():
    rng = random.Random(20261207)
    for _ in range(25):
        size = rng.choice([0, 10, redact.LEAF_CAP, redact.LEAF_CAP + 1, 40_000])
        watch = {"raw_output": "z" * size, "full_length": size + rng.choice([0, 5000]), "exit_code": rng.choice([0, 1, True])}
        out = redact.redact_watch(watch, IDENTITY)
        assert len(out["output"]) <= redact.LEAF_CAP
        assert "exitCode" not in out or type(out["exitCode"]) is int and out["exitCode"] is not True


def test_digest_is_deterministic_hex64_and_total_over_lone_surrogates():
    for raw in ("", "abc", "é", "\ud800", "a\udfffb"):
        value = redact.digest(raw)
        assert value == redact.digest(raw)
        assert len(value) == 64 and all(c in "0123456789abcdef" for c in value)


def test_snapshot_terminates_on_cycles_and_foreign_objects():
    loop = {"a": 1}
    loop["self"] = loop
    out = redact.snapshot(loop)
    assert out["self"] == "[circular]"

    class Foreign:
        def __repr__(self):
            raise RuntimeError("must not be called")

    assert redact.snapshot({"x": Foreign()}) == {"x": "<Foreign>"}
    deep = current = {}
    for _ in range(50):
        current["n"] = {}
        current = current["n"]
    json.dumps(redact.snapshot(deep))


# COUNTEREXAMPLES (OPEN, redaction is the lead's): each test below fails today; strict xfail means a fix is noticed
# (the test then XPASSes, which fails the run, and the marker is removed).
@pytest.mark.xfail(strict=True, reason="short glued strings stay unredacted by design; full-length keys are caught (2026-12-08)")
@pytest.mark.parametrize("text", ["x_sk-abcdefgh12345678", "xsk-abcdefgh12345678", "my_ghp_abcdefgh12345678"])
def test_a_prefixed_secret_glued_to_word_characters_is_redacted(text):
    assert "abcdefgh12345678" not in redact.local_redact(text)


@pytest.mark.xfail(strict=True, reason="an opaque 32+ character string is only recognised after a key/token/secret/password label")
@pytest.mark.parametrize("text", ["abcdefghijklmnopqrstuvwxyz0123456789ABCD", "id=abcdefghijklmnopqrstuvwxyz0123456789ABCD"])
def test_an_unlabelled_opaque_token_is_redacted(text):
    assert "abcdefghijklmnopqrstuvwxyz0123456789ABCD" not in redact.local_redact(text)
