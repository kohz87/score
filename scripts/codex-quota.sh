# Sourced by codex-task.sh: did a Codex run stop because the account is out of quota or credit?
# grep -q would stop reading at the first match, and under `set -o pipefail` sed then dies of SIGPIPE on a large log, so the
# whole pipeline failed and a 402 was reported as an ordinary error (exit 1 instead of 75, 2026-12-07). grep -c reads to the end.
codex_quota_hit() {
  sed 's/\x1b\[[0-9;]*m//g' "$1" \
    | grep -ciE "usage limit|usage_limit|hit your limit|rate_limit_exceeded|insufficient_quota|insufficient balance|402 Payment Required|quota exceeded|limit has been reached|out of credits|add credits" \
      >/dev/null
}
