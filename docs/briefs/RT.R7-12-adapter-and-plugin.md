# RT.R7-12 - The adapter and the plugin go

Read `RT.R7-0-overview.md` first, then 11's report. **Goal:** `apps/server/src/hermes/`, `hermes-plugin/` and their tests are deleted, and with them no rule that Score still needs.
**Size 1.5 h. Review: full** (about 55,000 lines go; the danger is what goes along). Starts after 11.

## Step 1: the list of rules, before a file is deleted
The tests to be deleted are proofs. On 2026-12-23 these ledgers name a test in `test/hermes` or `hermes-plugin` (lines): `docs/bugs/fixed-bugs-1.md` 26, `-2` 29, `-3` 2, `-4` 9, `-5` 23, `-6` 7; `docs/invariants/server-contract.md` 1, `web-plugin.md` 3.
A table with one line per row:

| Ledger row | What it guards | Where that is now | Result |
|---|---|---|---|
| … | a function in `hermes/live/…` that has no successor | gone | "removed with RT.R7", with the search |
| … | a rule that another engine has too | `runtimes/score/…` | the test that proves it **there**, by name; if there is none, **write it first** |

Look hardest at: redaction before storing, a Stop that arrives too early or too late, results lost after a restart, an approval used twice, limits on input from a stream, files opened through links. Each of these exists in Score's engine since R2-R6.
**AGENTS.md:** a test of a fixed bug may go only with the code it guards, listed with its proof. This table is that list.

## Step 2: delete, each its own step
1. `hermes-plugin/` whole; `test:plugin` in `package.json`, its step in `scripts/check.mjs` and `.github/workflows/ci.yml`; `uv` as a prerequisite in `docs/SETUP.md`, if nothing else uses it; `scripts/{hermes-drill-facts,gen-config-index}.py`.
2. `apps/server/src/hermes/` whole, what 8 left in `hermes/fake/` and `SCORE_FAKE_HERMES` included.
3. `apps/server/test/hermes/` and its fixtures under `apps/server/test/fixtures/`, each after a search that shows no other user. **Tests that belong to moved code** (R6-2, R6-7) went with it; check that none is left here.
4. `scripts/`: Hermes in `engine-boundary.mjs`, `structure-check.mjs`, `server-invariants-static.mjs`, `process-starts-static.test.mjs`, `size-exceptions.json`. **A check that has nothing left to check goes; one that still has something keeps its count right**, or it would pass without looking.
5. Dependencies nobody imports any more: list them; the lead removes them with the lockfile.
6. `docs/CODEMAP.md`: the lines to delete, reported.

Not deleted: migrations (all of them, always), `docs/briefs`, `docs/reviews`, `docs/spike`, the notices for code that is still there (the parts of Hermes' launcher in R6-3). `THIRD_PARTY_NOTICES.md` loses only entries whose code is gone, with the search.

## Tests
- Everything that remains, green, run by the lead: `pnpm check`, then the full e2e (decision 181).
- New: a build of the server and a start in fake mode, from a folder without `~/.hermes` and with `PATH` without `hermes`: it starts, and no line of the log names Hermes.
- The static search: `hermes`, any case, in `apps/`, `packages/`, `scripts/`, `e2e/` only in files on one list with a reason each (stored runtime, labels, forbidden folder, environment, old migrations, tests of old records). This list replaces 10's, and only shrinks.
- New tests from step 1, each shown to fail without its rule.
- Report: files and lines deleted per folder; time of `pnpm check` and of a start, before and after; the size of the installed package.

## Invariants
`R7-12a`: Score runs without Hermes on the computer (the test above; noted live in 13). `R7-12b`: every ledger row has a living test or a proof of removal (PROVEN (static check): `pnpm structure:check` with the status "removed with", which the lead adds to `scripts/ledger-check.mjs` first).

## Bugs that could come back
All those whose only proof was in the deleted folder: step 1 is the answer. And a check that counted files and now finds none.

## Out of scope
Tables and their data (RT.E2), Hermes' folder on the computer (13), renaming old columns.

**Done when** step 1's table has no open line, the folders are gone and the full check is green.

**Rules:** the block at the end of `RT.R7-0-overview.md`, word for word.
