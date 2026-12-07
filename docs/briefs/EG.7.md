# EG.7 — Implicit invariants: apps/server and packages/contract

Owner, 2026-12-07: "find all implicit invariants, formally prove them or find counterexamples" (docs/PLAN.md, EG).

1. Hunt for the rules the code assumes but never states, in apps/server and packages/contract. Places to look: the contract schemas against what the routes really accept and return (every stream event type has a schema; parse(serialise(x)) = x); redaction (D6: idempotent, never lets a secret pattern through, never grows a safe string); ids and ordering (cursors, sequence numbers strictly increase, paging partitions the list); state machines (jobs, tasks, approvals, runs, coding units, triggers: allowed transitions, terminal states stay terminal); the event hub (every subscriber sees events in order, no duplicates after resume); time (durations never negative, UTC everywhere); limits and quotas; the database (what the migrations enforce vs what the code assumes, e.g. uniqueness, foreign keys, NOT NULL); the boundaries in AGENTS.md (nothing outside apps/server/src/hermes imports Hermes paths, CLI verbs or event names: a static check); every mutating route checks the web origin and pairing (a static check).
2. Write `docs/invariants/server-contract.md`: a short header, then a table "# | invariant, in plain words |
   where (file) | status | evidence (test path / proof)". The status is exactly one of:
   - PROVEN (exhaustive): checked for every value of a finite domain (every status pair, every event type, every role, every
     day of a range);
   - PROVEN (types): the TypeScript types make the violation impossible (say how);
   - PROVEN (database): a SQLite constraint in apps/server/migrations enforces it (name it);
   - PROVEN (static check): a check reads every relevant source file and finds no violation; add it to
     `scripts/structure-check.mjs` (or a new test under scripts/) so it runs in `pnpm check`;
   - PROPERTY-TESTED: fast-check found no counterexample (say that this is not a proof);
   - COUNTEREXAMPLE: give the input. Fix it minimally with a test (status FIXED, test path), or leave it OPEN with why (for
     example the fix belongs to the contract, the Hermes boundary, security or migrations: those are the lead's).
   Never call anything proven outside those four kinds. Never claim more than the check shows.
3. New tests in NEW files named `<subject>.invariants.test.ts` next to the code (plugin: `hermes-plugin/tests/test_invariants_<subject>.py`).
4. Breadth: dozens of invariants, honest statuses. Report counts by status and every counterexample.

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

Report: counts by status, each counterexample and what happened to it, files added or changed, open questions.
