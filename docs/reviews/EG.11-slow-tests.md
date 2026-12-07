# EG.11: slow server tests

Method: each file run alone with `vitest run <file> --reporter=json`, three times, median of the file's wall time
(`endTime - startTime`, which includes about 5 s of module load and transform that every file pays when run alone, so
a file that has no waiting left still reads 5–6 s). Before = pristine `HEAD` in a separate worktree, after = this branch,
same machine, run one after the other. Steadiness: the eight files that changed ran five times in a row each, no failures.

| file | before (s) | after (s) | what changed |
|---|---|---|---|
| apps/server/test/hermes/bridge/routes.test.ts | 9.8 | 10.0 | |
| apps/server/test/http/knowledge-files.test.ts | 6.4 | 6.2 | |
| apps/server/test/http/knowledge-large.test.ts | 5.8 | 5.7 | |
| apps/server/test/http/profiles-recovery.test.ts | 8.9 | 8.9 | |
| apps/server/test/hub/sse.test.ts | 6.6 | 6.6 | |
| apps/server/test/knowledge/agent-tools.test.ts | 7.3 | 4.0 | the 205 notes of the list-limit test are written to disk and picked up by one `scanNow()` instead of 205 committed `writeNote` calls (each is several git processes) |
| apps/server/test/knowledge/documents.test.ts | 7.6 | 7.6 | |
| apps/server/test/knowledge/large.test.ts | 5.9 | 5.8 | |
| apps/server/test/knowledge/vault.test.ts | 6.1 | 5.9 | |
| apps/server/test/knowledge/zip.test.ts | 7.8 | 7.7 | |
| apps/server/test/launcher-service-lifecycle.test.ts | 8.3 | 8.4 | |
| apps/server/test/orchestration/coding-workers-admission.test.ts | 7.0 | 7.0 | |
| apps/server/test/orchestration/coding-workers-core.test.ts | 23.1 | 8.6 | worker harness defaults the two proof windows to 1 s; the “end proof is required” test passes `proofTimeoutMs: 500` (was 15 s) |
| apps/server/test/orchestration/coding-workers-policy.test.ts | 6.9 | 6.8 | |
| apps/server/test/orchestration/coding-workers-release-causes.test.ts | 9.4 | 9.5 | |
| apps/server/test/orchestration/coding-workers-remap.test.ts | 5.7 | 5.6 | |
| apps/server/test/orchestration/coding-workers-restart.test.ts | 7.8 | 7.6 | |
| apps/server/test/orchestration/quota-guard.test.ts | 6.9 | 5.9 | the quota reset window of the “Wait until it resets” test 2.5 s → 1.5 s |
| apps/server/test/runtimes/coding-runtime-fallback.test.ts | 5.6 | 5.5 | |
| apps/server/test/runtimes/coding-runtime-process-proof.test.ts | 13.3 | 8.5 | the `slowstale` fixture sleeps (4 s / 3 s) and the 6 s turn limit scaled by 5 (0.8 s / 0.6 s / 1.2 s): same 3 : 4 : 6 ratios, so the fresh launch still cannot fit in what is left of the turn |
| apps/server/test/runtimes/coding-supervisor-stops.test.ts | 8.6 | 8.7 | |
| apps/server/test/runtimes/coding-units-runtime-recovery.test.ts | 24.9 | 7.7 | harness default for `recoverProofMs`/`reapProofMs` (the #9 test sat out the 10 s default) |
| apps/server/test/runtimes/coding-units-runtime-safeguards.test.ts | 27.7 | 8.3 | `reapProofMs`/`recoverProofMs`/`proofTimeoutMs` passed to two tests that sat out the 10 s recovery and 5 s reap proof windows; the harness now defaults the two windows to 1 s |
| apps/server/test/runtimes/coding-units-runtime-stops.test.ts | 11.8 | 7.7 | same harness default |
| apps/server/test/runtimes/coding-units-runtime-supervision.test.ts | 7.7 | 7.7 | |
| apps/server/test/runtimes/coding-units-runtime-turns.test.ts | 7.4 | 7.3 | |
| apps/server/test/workflows/coding-f1-inventory.test.ts | 9.3 | 9.3 | |
| apps/server/test/workflows/coding-renewal.test.ts | 19.7 | 13.4 | `retryMs` 20 → 2 and the wake poll 40 ms → 2 ms; the F1 #4 test is still about 7 s (see left slow) |
| apps/server/test/workflows/coding-start.test.ts | 6.2 | 6.1 | |
| apps/server/test/workflows/storage.test.ts | 7.8 | 7.8 | |

Total over the 30 files: 297.3 s before, 225.8 s after (median of three, each file alone). Net of the ~5 s per-file load, the waiting
inside the tests went from about 150 s to about 76 s. The slowest single tests: safeguards 15.3 s → under 1 s, core 15.6 s → 1.2 s,
recovery #9 10.3 s → under 1 s, process-proof W5 6.5 s → 1.8 s, agent-tools 3.4 s → under 0.7 s.

## Production code (one injectable option, same default)
`UnitBackendDeps.reapProofMs` (apps/server/src/runtimes/coding/unit-backend-types.ts): how long one `reap` and one `stopUnattached`
wait for the end proof (`unit-backend-lifecycle.ts`); the two hard-coded `5000` become `this.deps.reapProofMs ?? 5000`. The app passes
nothing, so it is unchanged. The test harnesses (`coding-units-runtime-helpers.ts`, `helpers/worker-harness.ts`) default it and
`recoverProofMs` to 1 s; any test can still pass its own value (several pass 200–300 ms).

## Left slow, and why
- **The ~5 s per file** is Vitest loading and transforming the server's modules; it is not test waiting. It is paid once per file in a
  full run, in parallel across workers.
- **coding-renewal F1 #4 (about 7 s) and coding-f1-inventory (about 4 s of work):** CPU-bound orchestrator rounds (each `agentReady` +
  `idle` is a sqlite transaction plus a pump, with a fake-CLI launch per step), not an interval. `retryMs`, the wake sleep and `pollMs`
  were tried and moved nothing, so they were left as they were (renewal keeps the `retryMs`/poll change, which helped the other tests).
- **storage 500 Pause/Resume cycles (about 2 s), zip 1,000 entries (3 s), agent-tools 60 writes, vault/documents/knowledge-files:**
  real work (1,000 decisions, 1,000 files written and indexed, one git commit per write). Faster would mean fewer cycles or files, which
  changes what they prove.
- **coding-supervisor-stops (about 3 s of waiting):** the supervisor's own disconnect budget runs in a child process; the test proves it
  holds, so its length is the thing under test.
- **Not looked at in this round:** hermes/bridge/routes, profiles-recovery, hub/sse, launcher-service-lifecycle, release-causes, policy,
  restart, admission, remap, fallback, supervision, turns, coding-start (each is 25–50 tests of 0.1–1 s, mostly per-test harness setup
  and the 5 s load; no single wait to remove).
