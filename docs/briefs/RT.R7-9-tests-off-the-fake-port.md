# RT.R7-9 - Server tests off the fake port

Read `RT.R7-0-overview.md` first, then what 8 reported. **Goal:** no test outside `apps/server/test/hermes/` needs Hermes code, and each still proves what it proved.
**Size 2 h. Review: light**, with one hard point: rule 3 below. Starts after 8. Paths are under `apps/server/test/`.

**The size of it (counted 2026-12-23):** 88 files outside `test/hermes/` use `FakePort` or `createHermesPort`, 17,859 lines together. Most only need "a server with a team". If more than about 30 need thought, stop after the first two groups: the lead splits the rest into a second task.

## Step 1: sort them (the list goes into the report)
| Group | Sign | What to do |
|---|---|---|
| A Only a server | builds the app, never looks at the port | the helper below |
| B An agent that answers | needs a turn, an approval, a Stop | the helper with a script of the made-up provider |
| C A made-up answer of the port | overrides a member (`port.listTasks = …`) | the same through Score's store, or a small object of type `Pick<EnginePort, …>` |
| D Hermes itself | its CLI, gateway, plugin, config, updates | moves to `test/hermes/`; goes with 12 |
| E Both engines side by side | `stored-engines`, `reused-ids`, `hermes-guard`, … | stay as they are until 11; there `hermes` becomes a value of old records |

## Step 2: `helpers/score-team.ts` (new, small)
`createTestTeam({ agents?, script?, clock? })`: a database in memory with all migrations, the team of `fake/team.ts`, the real engine with a scripted provider, and `close()`. First look whether R3's or R5's join tests have such a helper: then use that one, and only add what is missing. Not a second one.

## Rules
1. Group A by a search and replace that is shown in the report; no assertion changes.
2. An assertion that must change (an engine's name, a model's name) is listed with before and after. More than a name: stop, and ask what the test was for.
3. **Tests of fixed bugs and invariants** (each file named in `docs/bugs/*.md` or `docs/invariants/*.md`): the lead takes the fix out again for ten of them, picked by himself, and each must fail. The coder says for each such file which line of which source file it guards.
4. A test that proves something only about Hermes isn't rewritten into one that proves nothing: group D.
5. File names and paths in the ledgers stay right (`pnpm structure:check`); a moved test's new path is reported.
6. No test gets slower: the whole server suite before and after, measured by the lead.

## Tests
The changed ones. In addition a static check, in the list of `scripts/engine-boundary.mjs`: no file outside `test/hermes/` and group E imports from `src/hermes/`. The allowed list holds group E by name and only shrinks.

## Invariants
None new. The report has a table: ledger row, test file, "same proof" or "moves with Hermes" with the reason. The lead reads it line by line: this is where a rule could get lost.

## Bugs that could come back
Every one whose test gets weaker here. Those most at risk, because their tests stand on a port that answers late or wrongly: `fixed-bugs-1` #10, #41, #54, #56; `fixed-bugs-2` #25, #39; `fixed-bugs-3` #44, #95, #98; `docs/bugs/v2.md` rows 31, 32, 34 and 36.

## Out of scope
Product code (a bug found is reported), `test/hermes/`, e2e, the plugin's tests, making tests nicer.

**Done when** the static check holds, the suite is green, and the ten samples failed without their fix.

**Rules:** the block at the end of `RT.R7-0-overview.md`, word for word.
