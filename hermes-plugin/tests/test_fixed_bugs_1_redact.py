"""EG.1: bugs fixed in the bridge plugin's redaction, pinned over generated inputs (seeded, no Hypothesis)."""
import random
import string

from score_bridge.client import score_home
from score_bridge.redact import credential_path, local_redact, touches_credential_file

RNG = random.Random(20261207)
CREDENTIAL_NAMES = [".env", ".env.local", ".netrc", ".npmrc", ".pypirc", "auth.json", "credentials", "id_rsa",
                    "id_ed25519", "server.pem", "tls.key", "store.p12"]


def _dirs() -> str:
    parts = ["".join(RNG.choices(string.ascii_lowercase, k=RNG.randint(1, 8))) for _ in range(RNG.randint(0, 4))]
    return "/".join(parts) + ("/" if parts else "")


# Audit 2026-10-08 (bridge-plugin): reading a credential file sent its content in the tool result.
def test_any_path_ending_in_a_credential_file_name_is_a_credential_path():
    for _ in range(60):
        name = RNG.choice(CREDENTIAL_NAMES)
        for path in (_dirs() + name, "/" + _dirs() + name, _dirs().replace("/", "\\") + name):
            assert credential_path(path), path
            assert touches_credential_file({"path": path}), path


def test_ordinary_file_names_are_not_credential_paths():
    for _ in range(60):
        stem = "".join(RNG.choices(string.ascii_lowercase, k=RNG.randint(1, 10)))
        assert not credential_path(_dirs() + stem + ".py")
        assert not credential_path(_dirs() + "notes.txt")


# Audit 2026-10-08 (credentials): a tail window can start inside a PEM key; an END without its BEGIN hides the body.
def test_a_key_tail_without_its_begin_is_fully_redacted():
    for _ in range(40):
        body = "".join(RNG.choices(string.ascii_letters + string.digits + "+/ \n", k=RNG.randint(1, 120)))
        kind = RNG.choice(["", "RSA ", "EC ", "OPENSSH "])
        text = body + "\n-----END " + kind + "PRIVATE KEY-----"
        assert local_redact(text) == "[redacted]"


# Audit 2026-10-08 (bridge-plugin): the plugin ignored SCORE_HOME for its token and spool.
def test_score_home_follows_the_environment(monkeypatch, tmp_path):
    for index in range(5):
        target = tmp_path / f"home{index}"
        monkeypatch.setenv("SCORE_HOME", str(target))
        assert score_home() == target
