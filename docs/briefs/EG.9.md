# EG.9 — Unused code, with proof

Owner, 2026-12-07: "delete half the codebase without breaking anything" (docs/PLAN.md, EG). Half is unlikely; remove
everything that is proven unused, measure it, and find the duplicates. Method: AGENTS.md "Audit before you split or clean
up" and decision 171.

1. **Audit, read-only first.** Write `docs/reviews/EG.9-unused.md`: every candidate with its proof (a search showing no
   caller, the commit that removed the feature). Kinds: files nothing imports, exports nothing imports, functions nothing
   calls, props and parameters never passed, CSS classes no component uses, code and tests of removed features (check
   docs/PLAN.md and docs/TASKLOG.md for what was retired: old run pages, the step diagram, retired routes, and whether 11.11
   has retired the classic shell), fixtures and screenshot baselines nothing loads, skipped tests, unused dependencies,
   scripts nothing runs, entries in scripts/size-exceptions.json that no longer apply.
2. **Not unused, so list but don't remove:** anything used only by tests, loaded dynamically (import(), lazy routes, the fake
   adapter's scenarios, plugin entry points), or named in a config, package.json, a script or the docs.
3. **Duplicates:** functions and components that do the same thing in several places (near-identical bodies). Keep one,
   point the callers at it, delete the rest. Behaviour must not change.
4. **Then remove** what is proven unused, update docs/CODEMAP.md for every removed file or folder, and add the measurement to
   the report: lines and files before and after for apps/server, apps/web, packages/contract, hermes-plugin, scripts and e2e,
   source and tests separately.
5. Never touch apps/server/migrations, packages/contract/src exports used by either side, or the Hermes boundary files.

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

Report: the audit file, what was removed with its proof, the before/after numbers, and what was listed but kept.
