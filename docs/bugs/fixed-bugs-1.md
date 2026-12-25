# Fixed bugs 1: commits 1–470 (EG.1)

Owner, 2026-12-07: "turn every bug we've ever fixed into a property test" (docs/PLAN.md, EG). This file covers the
non-merge commits 1–470 of `git log main --no-merges --reverse` (2026-10-06 to 2026-10-09).

**How to read it.** One row per distinct bug fix (behaviour that was wrong and was corrected; not features, refactors,
splits, wording or style). "Pinned by" is either a test that already existed (added by the fix commit itself; paths are
from that commit's file list) or a **new** test of this task (`*.fixed-bugs-1.test.*`, `test_fixed_bugs_1_*.py`).
A new test is a property test (fast-check, or seeded loops in Python) where the input is data.

## Totals
- Bugs itemised: **83** (rows below).
- Already pinned by an existing test: **60**. New tests written for a bug: **16** (25 test cases in 11 files; rows marked **new**).
- Not testable: **7** (rows 1, 2, 79–83: tooling scripts, shell launcher, visual, removed code).
- Open: **0** bugs still present. See "Open questions".
- Bugs found still present by a new test: **none**.

**What I could not itemise, and why.** The range holds 470 commits. About 200 are briefs, task logs, plan and CLAUDE.md
edits; about 150 are feature commits whose message names no fix. Feature commits may contain small fixes made
during review ("lead review", "e2e fixes", "lint fixes"); the message does not say what was wrong, and reading ~150
diffs line by line was not possible in this run. Only fixes named in a message (or its body) or in the audit
commits are listed. "Already pinned" rows were matched by the commit's own test files; I did not re-read each test
to confirm it pins that exact scenario except where a new test replaced the need (marked **new**).

## Bugs

| # | Bug | Commit | Pinned by |
|---|---|---|---|
| 1 | `codex-task.sh` round count wrong under pipefail | 459737ba | not testable: repo tooling script, no test harness |
| 2 | `codex-task.sh` session id kept ANSI codes | b3cac9c5 | not testable: repo tooling script |
| 3 | Server free-text redaction differed from the plugin's | 2f1389a7 | apps/server/test/redact.test.ts |
| 4 | Gateway approvals offered for producers that were not the tested build | 2f1389a7 | apps/server/test/hermes/bridge/routes.test.ts |
| 5 | Ambiguous run admissions replayed automatically past Hermes's 24 h idempotency window | 2f1389a7 | apps/server/test/hermes/bridge/fixes.test.ts |
| 6 | Spool drain stopped at an acknowledgement hole | 2f1389a7 | hermes-plugin/tests/test_review_regressions_spool.py |
| 7 | Session ids were treated as credentials and redacted | 2f1389a7 | apps/server/test/redact.test.ts (gate #7) |
| 8 | Unblock closed cards created after it | 2f1389a7 | apps/server/test/hermes/domain/kanban-denials.test.ts |
| 9 | Producer version compared with its `+build` suffix, so approvals became view-only | 2f1389a7 | apps/server/test/hermes/bridge/routes.test.ts |
| 10 | Pending HTTP receipts expired after 24 h, so a crashed action could rerun | 2f1389a7 | **new** apps/server/test/http/idempotency.fixed-bugs-1.test.ts |
| 11 | Same Idempotency-Key with another query or method replayed the first answer | 395e564d | **new** apps/server/test/http/idempotency.fixed-bugs-1.test.ts |
| 12 | Remote mode let media set `max-age` after `no-store` | 395e564d | apps/server/test/remote.test.ts |
| 13 | Gateway client redacted each SSE frame alone, so a token split over deltas stayed readable | 3ab5fd8f | apps/server/test/hermes/live/gateway/credentials.test.ts |
| 14 | A PEM tail cut before its BEGIN kept the key body (server) | 3ab5fd8f | **new** apps/server/test/redact.fixed-bugs-1.test.ts |
| 15 | A PEM tail cut before its BEGIN kept the key body (plugin) | 3ab5fd8f | **new** hermes-plugin/tests/test_fixed_bugs_1_redact.py |
| 16 | A sign-in could start after shutdown and leave key children running | 3ab5fd8f | apps/server/test/hermes/live/sign-in.test.ts |
| 17 | Reading a credential file sent its content in the tool result (plugin) | e4d01a33 | **new** hermes-plugin/tests/test_fixed_bugs_1_redact.py (also test_watch_capture.py) |
| 18 | Hermes sends `''` for absent hook ids; the server rejected the whole batch | e4d01a33 | apps/server/test/hermes/bridge/translate.test.ts |
| 19 | The plugin ignored SCORE_HOME for its token and spool | e4d01a33 | **new** hermes-plugin/tests/test_fixed_bugs_1_redact.py |
| 20 | Pause used `kanban block`, so a second pause sent tasks to triage | 29917d64 | apps/server/test/hermes/live/task-actions.test.ts |
| 21 | Pause reported success when Hermes refused | 29917d64 | apps/server/test/http/agent-pause.test.ts |
| 22 | One Resume released tasks another pause still held | 29917d64 | apps/server/test/domain/briefs.test.ts |
| 23 | A crash mid-pause left holds unrecovered | 29917d64 | apps/server/test/http/briefs.test.ts |
| 24 | Pause parked a task that had already started | 29917d64 | apps/server/test/http/agent-pause.test.ts |
| 25 | Older active briefs fell out of the 500-row list and escaped a team pause | 29917d64 | apps/server/test/domain/briefs.test.ts |
| 26 | Routine pause/refresh observations were never retired | 29917d64 | apps/server/test/hub/retire.test.ts |
| 27 | SOUL/AGENTS draft lost its etag when switching files, so a save could overwrite | f31b5bb8 | apps/web/src/routes/team/team.test.tsx |
| 28 | Now's composer sent a draft into another conversation | f31b5bb8 | apps/web/src/routes/now/NowComposer.test.tsx |
| 29 | Rules Save applied a different change than the preview | f31b5bb8 | apps/web/src/routes/settings/rules.test.tsx |
| 30 | Edits typed during a save or send were dropped or marked saved | f31b5bb8 | apps/web/src/routes/chat/Composer.test.tsx |
| 31 | Snapshots fetched before the first stream hello could miss events | f31b5bb8 | apps/web/src/data/stream.test.tsx |
| 32 | Watch hid an outstanding approval; older replays showed nothing | f31b5bb8 | apps/web/src/routes/watch/WatchPage.test.tsx |
| 33 | Tool toggles changed the cli platform; gateway runs use api_server | 7e24ab35 | apps/server/test/hermes/live/settings.test.ts |
| 34 | Concurrent config writes erased each other | 7e24ab35 | apps/server/test/hermes/live/settings.test.ts |
| 35 | Commands without `-p` followed Hermes's sticky profile and board | 7e24ab35 | apps/server/test/hermes/live/cli.test.ts |
| 36 | Room task workflows failed live (task→room kept by Score) | 7e24ab35 | apps/server/test/db.test.ts |
| 37 | SSE replay truncation dropped pending approvals | 7e24ab35 | apps/server/test/hermes/live/gateway/recovery.test.ts |
| 38 | Model choices came from the wrong profile's provider inventory | 3f5b1066 | apps/server/test/hermes/live/agent-tabs.test.ts |
| 39 | A reply cut short by a restart never handed off its @mention | dc5fca9d | apps/server/test/hermes/live/gateway/translate.test.ts |
| 40 | The decisions long-poll spun after the outbox closed (340k ingest rows) | 0b683172 | apps/server/test/hermes/bridge/decisions.test.ts |
| 41 | Concurrent plan starts created duplicate tasks | 993a7254 | apps/server/test/http/briefs.test.ts |
| 42 | Reports: sessions crossing midnight were dropped; unknown cost shown as 0; archiving rewrote history | 993a7254 | apps/server/test/domain/reports.test.ts |
| 43 | Flow: late-linked tasks lost older review edges | 993a7254 | apps/server/test/hermes/live/tasks.test.ts |
| 44 | Profile delete went ahead before the backup was durable | 6163929f | apps/server/test/hermes/live/profile-management.test.ts |
| 45 | Stale-lock recovery admitted two servers into one home | 6163929f | apps/server/test/db-lock.test.ts |
| 46 | score.log grew without bound | 6163929f | apps/server/test/log-rotation.test.ts |
| 47 | The stream epoch was reused after a restore, serving stale browser state | 6163929f | apps/server/test/db-startup.test.ts |
| 48 | An old file-save response deleted edits made after reopening | d0a872ba | apps/web/src/routes/team/team.test.tsx |
| 49 | Parallel password guesses all passed the limit check | d0a872ba | apps/server/test/auth/security-password.test.ts |
| 50 | Pending pause holds recovered before the live adapter started | d0a872ba | apps/server/test/http/agent-pause.test.ts |
| 51 | A credential Hermes imports at once was not reported connected | d0a872ba | apps/server/test/hermes/live/sign-in.test.ts |
| 52 | A valid plan message made Chat history 500 | eeaa32eb | apps/server/test/http/rooms.test.ts |
| 53 | A permanent Hermes refusal blocked the room queue | eeaa32eb | apps/server/test/http/routing.test.ts |
| 54 | Failed/interrupted runs completed empty without saying so | eeaa32eb | apps/server/test/hermes/live/gateway/recovery.test.ts |
| 55 | One finished run made Watch think the agent idle | eeaa32eb | apps/server/test/domain/agent-status.test.ts |
| 56 | Restarting mid-credential leaked the resumed token into durable events | 3cda161f | apps/server/test/hermes/live/gateway/translate.test.ts |
| 57 | Migration 0023 could unblock a task Score never parked | 7bbbe5a6 | apps/server/test/db.test.ts |
| 58 | Provisioning rebaseline kept removed team Never rules | 1437e60b | apps/server/test/hermes/live/profile-management.test.ts |
| 59 | Header never signalled pending human approvals | a8103c80 | apps/web/src/shell/use-needs-you.test.tsx |
| 60 | Stream query registry leaked registrations and stayed fenced after a failed resync | c0a845f1 | apps/web/src/data/stream.test.tsx |
| 61 | Oversized completion events trapped clients in a reconnect loop | 67e14662 | apps/server/test/hub/sse-fanout.test.ts |
| 62 | Every tool hook scanned the whole history and exceeded bridge timeouts | f6ebed6b | apps/server/test/hook-lookups.test.ts |
| 63 | Media writes could leave corrupted images that reupload could not repair | e8f99a5d | apps/server/test/media-store.test.ts |
| 64 | Never delete a folder that holds protected files or a git repository | e280df57 | apps/server/test/workspace/workspace.test.ts |
| 65 | Dual listener waited on keep-alive sockets when closing | 80822835 | apps/server/test/dual-listener.test.ts |
| 66 | Workspace root identity, `.git` roots, save race | 7a88b158 | apps/server/test/workspace/workspace.test.ts |
| 67 | Knowledge editor lost or replaced unsaved text | 538be784 | apps/web/src/routes/knowledge/knowledge.test.tsx |
| 68 | Parallel same-name tool results closed the newest call, not the oldest | 734b2967 | apps/server/test/hermes/live/gateway/translate.test.ts |
| 69 | Reports: a malformed calendar date (2026-02-31) passed validation | 12ec71b2 | **new** apps/server/test/domain/reports-time.fixed-bugs-1.test.ts |
| 70 | Reports: a local day's first instant was wrong across skipped/doubled midnights | 12ec71b2 | **new** apps/server/test/domain/reports-time.fixed-bugs-1.test.ts, reports-window.fixed-bugs-1.test.ts |
| 71 | Sessions started after a report window made its spend unknown | 9683ca21 | **new** apps/server/test/domain/spend.fixed-bugs-1.test.ts |
| 72 | Trend spend counted a partial sum when an agent's costs were unreadable | 15393a3e | **new** apps/server/test/domain/reports-trend.fixed-bugs-1.test.ts |
| 73 | Log lines were cut to 2000 characters before redaction, leaving a recognisable secret prefix | c8e94666 | **new** apps/server/test/domain/logs.fixed-bugs-1.test.ts |
| 74 | One-time pairing links appeared in logs and pages | eefa81a5 | **new** apps/server/test/redact.fixed-bugs-1.test.ts (also redact.test.ts) |
| 75 | Known gateway keys were not redacted across chunks / startup | d2c68213 | **new** apps/server/test/redact.fixed-bugs-1.test.ts |
| 76 | Models: list cached too long; subscription models shown as "Price unknown" | 3bd06146 | **new** apps/server/test/hermes/live/models.fixed-bugs-1.test.ts |
| 77 | Copy buttons did nothing over plain HTTP (no `navigator.clipboard`) | 478fa297 | **new** apps/web/src/data/clipboard.fixed-bugs-1.test.ts |
| 78 | Actions failed over plain-HTTP LAN (`crypto.randomUUID` missing) | 7aeec3a4, 5b67fcb8 | **new** apps/web/src/data/ids.fixed-bugs-1.test.ts |
| 79 | Now drew and grouped blocks outside the displayed window | 847b1994 | not testable: code removed (`timeline-model.ts` belonged to the retired classic Now) |
| 80 | Launcher reported a healthy start as failed | 5dccf176 | not testable: shell launcher, no harness |
| 81 | Launcher did not wait for a clean stop | 8ecbc280 | not testable: shell launcher |
| 82 | Launcher printed the address before writing it (lost when piped to head) | f8eb7d19 | not testable: shell launcher |
| 83 | Settings disabled buttons looked enabled | 932e2d52 | not testable: visual |
## Verified by reverting
For each, the old behaviour was put back in the production file, the test run and seen to fail, then the file was
restored with `git checkout -- <file>`; `git diff` shows no production change.

| New test | Old code put back | Result |
|---|---|---|
| logs.fixed-bugs-1 (2 tests) | `redact(line).slice(0, 2000)` → `redact(line.slice(0, 2000))` | both fail |
| spend.fixed-bugs-1 | removed the `startedAt > to` skip | 1 fails |
| ids.fixed-bugs-1 (2) | `newId` → `crypto.randomUUID()` | both fail |
| clipboard.fixed-bugs-1 | removed the textarea fallback | 1 fails |
| redact.fixed-bugs-1 pairing link | removed the `/pair#` rule | fails |
| redact.fixed-bugs-1 key tail | removed the lone-END rule | fails |
| redact.fixed-bugs-1 known secret | `withoutKnownSecrets` skipped | fails |
| models.fixed-bugs-1 | `CACHE_MS` 5 s → 30 s | 1 fails |
| reports-time.fixed-bugs-1 (day start) | `startOfDay` replaced by a UTC-midnight guess | fails |
| reports-time.fixed-bugs-1 (calendar dates) | calendar round-trip check removed from `customRangeProblem` | fails (the previous coder's "never throws" test did not; this one was added) |
| reports-trend.fixed-bugs-1 | partial sum when an agent is missing | 1 fails |
| idempotency.fixed-bugs-1 query | hash of body only | fails |
| idempotency.fixed-bugs-1 pending | pending receipts deleted after 24 h | fails |
| test_fixed_bugs_1_redact.py path | `id_rsa…` removed from the credential-path pattern | fails |
| test_fixed_bugs_1_redact.py key tail | lone-END rule removed | fails |
| test_fixed_bugs_1_redact.py SCORE_HOME | `SCORE_HOME` ignored | fails |

16 checks, 9 areas (logs, spend, ids, clipboard, redaction, models, reports, idempotency, plugin).

## Bugs found still present
None.

## Open questions
- Rows 3–68 (except the new ones) are "already pinned" by the test files the fix commit touched, matched from commit file lists; they were not
  re-read one by one. A later task could add property tests where the input is data (rows 20–26 holds, 41 plan starts).
- About 150 feature commits are not itemised (see the header); a diff-level pass would find more.
- Checks run: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, structure check, and each new test file alone.
