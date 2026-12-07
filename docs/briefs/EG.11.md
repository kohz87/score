# EG.11 — Slow server tests, without weakening them

Owner, 2026-12-07: "make this 100x faster" (docs/PLAN.md, EG; the lead's EG.10 covers the check itself). The server tests
take 151 s on their own and 322 s inside `pnpm check`, and most of that is tests waiting on real time. The files with the most
time, measured with `pnpm exec vitest run --reporter=json` in apps/server on an idle machine:

- apps/server/test/runtimes/coding-units-runtime-safeguards.test.ts: 30.5 s (19 tests, slowest 15.4 s)
- apps/server/test/runtimes/coding-units-runtime-recovery.test.ts: 26.6 s (13 tests, slowest 10.3 s)
- apps/server/test/orchestration/coding-workers-core.test.ts: 26.2 s (11 tests, slowest 15.8 s)
- apps/server/test/workflows/coding-renewal.test.ts: 23.6 s (6 tests, slowest 10.2 s)
- apps/server/test/runtimes/coding-runtime-process-proof.test.ts: 16.1 s (13 tests, slowest 6.8 s)
- apps/server/test/knowledge/agent-tools.test.ts: 15.9 s (9 tests, slowest 9.6 s)
- apps/server/test/knowledge/zip.test.ts: 14.4 s (13 tests, slowest 6.9 s)
- apps/server/test/workflows/coding-f1-inventory.test.ts: 14 s (1 tests, slowest 14 s)
- apps/server/test/runtimes/coding-units-runtime-stops.test.ts: 13.9 s (13 tests, slowest 5.8 s)
- apps/server/test/hermes/bridge/routes.test.ts: 13.9 s (50 tests, slowest 0.5 s)
- apps/server/test/orchestration/coding-workers-release-causes.test.ts: 12.7 s (15 tests, slowest 1.2 s)
- apps/server/test/workflows/storage.test.ts: 12.1 s (9 tests, slowest 8.8 s)
- apps/server/test/knowledge/documents.test.ts: 11.3 s (24 tests, slowest 1.1 s)
- apps/server/test/http/knowledge-files.test.ts: 11.2 s (10 tests, slowest 2.2 s)
- apps/server/test/http/profiles-recovery.test.ts: 11.2 s (25 tests, slowest 0.6 s)
- apps/server/test/runtimes/coding-units-runtime-turns.test.ts: 10.9 s (15 tests, slowest 1 s)
- apps/server/test/workflows/coding-start.test.ts: 10.6 s (8 tests, slowest 2.8 s)
- apps/server/test/orchestration/coding-workers-policy.test.ts: 10.2 s (15 tests, slowest 1 s)
- apps/server/test/knowledge/vault.test.ts: 10.1 s (27 tests, slowest 0.7 s)
- apps/server/test/http/knowledge-large.test.ts: 9.9 s (6 tests, slowest 5.3 s)
- apps/server/test/orchestration/coding-workers-restart.test.ts: 9.8 s (12 tests, slowest 1.2 s)
- apps/server/test/runtimes/coding-units-runtime-supervision.test.ts: 9.6 s (15 tests, slowest 1.1 s)
- apps/server/test/launcher-service-lifecycle.test.ts: 9.3 s (18 tests, slowest 1.1 s)
- apps/server/test/orchestration/coding-workers-admission.test.ts: 9.3 s (8 tests, slowest 1.7 s)
- apps/server/test/orchestration/coding-workers-remap.test.ts: 9.2 s (7 tests, slowest 1.7 s)
- apps/server/test/orchestration/quota-guard.test.ts: 9.1 s (8 tests, slowest 3.2 s)
- apps/server/test/runtimes/coding-supervisor-stops.test.ts: 8.7 s (9 tests, slowest 5.5 s)
- apps/server/test/hub/sse.test.ts: 8.5 s (30 tests, slowest 0.9 s)
- apps/server/test/knowledge/large.test.ts: 8.5 s (13 tests, slowest 2.6 s)
- apps/server/test/runtimes/coding-runtime-fallback.test.ts: 8.3 s (12 tests, slowest 0.9 s)

For each file, find what it waits for: real retry or reap intervals (for example `reapRetryMs: 5_000` with a
`vi.waitFor(..., { timeout: 15_000 })` that sits out the interval), `setTimeout` sleeps, proof or grace timeouts, polling,
child processes started per test, archives or vaults rebuilt per test, git repositories created per test.

Make it fast without changing what the test proves:
- Pass shorter intervals through the options the code already takes, where the test does not check the length of the interval
  itself. Where it does (a test that proves "no retry before 5 s"), use `vi.useFakeTimers()` and advance the clock instead of
  waiting, or leave it and say why.
- Build expensive fixtures once per file (`beforeAll`) when tests only read them.
- Never delete a test, never loosen an assertion, never raise a timeout to hide a race, never add retries.
- Production code may change only to accept an injectable interval or clock that already exists in spirit (a constructor option
  with today's value as the default). No behaviour change for the app.

Measure each file before and after with the json reporter (run the file alone, three times, take the median) and write
`docs/reviews/EG.11-slow-tests.md`: file, before, after, what changed. Run each changed file five times in a row at the end to show
it is steady.

## Rules
Follow AGENTS.md, including the licensing rules. **Every file at or under 450 lines** (tests too: split by feature). New
tests go in NEW files so parallel tasks never collide. Never weaken or delete an existing test assertion. No new
dependencies (fast-check 4.11.0 is installed in apps/server, apps/web and packages/contract; each package's test setup
fixes its seed, so never call fc.configureGlobal; keep numRuns modest, the check must stay fast). Python tests: no
Hypothesis; use loops over fixed lists or random.Random(20261207). Don't edit docs/API-CONTRACT.md, docs/ARCHITECTURE.md,
packages/contract/src, apps/server/src/hermes/, hermes-plugin/score_bridge/hermes_private.py or apps/server/migrations;
if a fix belongs there, stop and list it as an open question. Production code changes only to fix a bug a new test proves
is still present: minimal, with the test. Test data is made up; never use the owner's persona names (AGENTS.md, licensing rule 5; use lead, builder, reviewer, designer). Tests never call the network, never use a live Hermes, and use the fake adapter. Don't
commit. Never run pkill or killall, never touch ports 8740 or 8741, never read ~/.hermes, ~/.score, ~/.codex or any .env
or auth.json, never run real hermes, claude or codex, never use SCORE_E2E_DEV=1 or git stash.

Checks: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `node scripts/structure-check.mjs`, and the vitest or pytest
files you add or change (run each alone, e.g. `pnpm --filter @score/server exec vitest run <file>`). No full run, no e2e.

Report: the table, the total before and after for these files, anything left slow and why.
