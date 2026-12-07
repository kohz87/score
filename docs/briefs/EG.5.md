# EG.5 — Fixed bugs become tests, commits 1881–2350

Owner, 2026-12-07: "turn every bug we've ever fixed into a property test" (docs/PLAN.md, EG). Your share is the non-merge
commits 1881 to 2350 of `git log main --no-merges --reverse --format='%h %ad %s' --date=short` (1-based; list them with
`... | sed -n '1881,2350p'`). Other tasks cover the other ranges.

1. **Inventory first.** For each commit in your range read the message and, where needed, the diff (`git show <hash>`), and
   the TASKLOG entries of those dates (`docs/TASKLOG.md`: review findings and fix notes). List every distinct BUG FIX:
   behaviour that was wrong and was corrected (not a new feature, a refactor, a split, wording or a style preference). Write
   `docs/bugs/fixed-bugs-5.md` FIRST and keep it current: a short header (what it is, how to read it, totals: bugs found,
   already covered, new tests, not testable, open), then a table "# | bug, one plain line | commit | test that pins it, or
   'not testable: reason'". Fixes in the same commit to the same behaviour are one bug. If a commit names many fixes in one
   line, itemise them. Say in the header what you could not itemise and why.
2. **For each bug**, find whether an existing test already pins it (search the tests for the scenario and read it). If yes,
   record its path. If not, write one: a **property test** (fast-check) wherever the input is data (parsers, validators,
   redaction, ids, time and durations, ordering and paging, state transitions, text and names, paths, merges, limits);
   otherwise a regression test in the style of the neighbouring tests (server routes with Fastify inject(), web with the
   existing testing setup, plugin with pytest). Pure visual bugs: 'not testable: visual' unless a cheap DOM test exists.
3. New test files are named `<subject>.fixed-bugs-5.test.ts` (or `.tsx`), next to the code they test; plugin tests
   `hermes-plugin/tests/test_fixed_bugs_5_<subject>.py`.
4. **Prove the tests bite:** for at least 15 new tests across different areas, temporarily put the old (buggy) code back, run
   the test and see it fail, then restore the code exactly (`git diff` must show no production change afterwards). List these
   in the doc under "Verified by reverting".
5. A new test that fails on today's code means the bug is back: fix it minimally (rules below) and list it under "Bugs found
   still present".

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

Report: the totals, the files added, the reverted checks, any bug still present, open questions.
