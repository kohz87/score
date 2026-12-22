# RT.R7-8 - Fake mode without Hermes

Read `RT.R7-0-overview.md` first. **Goal:** the made-up team lives on Score's own engine and doesn't need `hermes/`; the pages show the same people, chats and history.
**Size 2 h. Review: full** (every e2e and many tests stand on it). Starts after 1; may run beside 2-6. Its edits of `start-server*.ts` come after 7. Paths are under `apps/server/src/`.

**Today:** fake mode is `FakePort` in `hermes/fake/` (33 files, 5,179 lines): made-up reads (agents, models, tasks, screens), scripted live runs, and seeds that write history. Since R2-R6 fake mode also has a made-up model provider, made-up tools, sandbox, desk, tasks and jobs for Score agents.

## Step 1: audit, before anything is moved (rule 5)
A table of the 33 files: seed, live script, made-up read, Hermes only (`updates-fake.ts`, `fake-config.ts`, sign-ins, gateway, provider pages), with who uses each. Files that only serve pages which task 10 removes stay where they are and go with 12. **Don't move dead code.**

## Step 2: seeds and scripts move to `apps/server/src/fake/` (a pure move)
Seeds (`team-seed*.ts`, `journey-history.ts`, `report-history.ts`, `attempts-seed.ts` if it is still shown), scripts (`scenario*.ts`) and what both need. The proof is a line comparison. `seedFakeTeam` keeps its name.

## Step 3: the team runs on Score (its own change)
- `fake/team.ts` (new): in an empty fake home, makes `lead`, `builder`, `reviewer` and `designer` through `createScoreAgent` and one agent on Codex, with a made-up provider that has a "key" which is no key. Same ids, names, colours, rooms as today.
- Seeds write runs with `runtime = 'score'`; **a few old runs stay `hermes`**, on purpose: after R7 every page must still show such records.
- Live turns go through the real engine with `fake-provider.ts`. The scripts of `scenario*.ts` that send events themselves become scripts of the made-up provider **only where a page or an e2e needs the live picture**: list the needs first (from `e2e/`), then the least number of scripts. What the made-up provider can do already (`[fake:…]`) is used, not built again.
- `fake-lead.ts` (plans steps for tests): its way in is the engine's turn, with R3-9's plan tool or the action block; its text stays.
- `fakeSpeed` and `fakeLoop` keep working.

## Step 4: the port
`engines/port.ts` (1) is what the server needs. After step 3 fake mode answers each member from Score's or Codex's side or with `absent-engine.ts`. **No new made-up port.** List the members that nobody calls any more in either mode: they are task 11's list.
`SCORE_FAKE_HERMES=1`, for the length of tasks 9-11 only: adds one agent on the old `FakePort`, so that tests of code that still exists can go on. 12 removes the switch.

## Tests
- `apps/server/test/fake/*.test.ts`: the seeded home: same number of agents, chats, messages, jobs, reports as before, by a snapshot of counts taken **before** step 3; each difference is explained in the report.
- **Property:** random turns in fake mode never call an outside function (network, process, DNS and file functions that throw).
- A start with an old fake home (from before R7): it starts, and the old agents show as records.
- e2e and the theme screenshots: the lead runs them (rule 6). Expected differences: engine names, model names. Baselines are renewed only for those, by the lead, after looking at each.
- Report: files and lines per kind of the audit, start time of fake mode before and after.

## Invariants
`R7-8a`: fake mode opens nothing outside (PROPERTY-TESTED). `R7-8b`: fake mode runs the real engine, gate and stores (PROVEN (static check): `fake/` has no runner, no gate and no table of its own). `R7-8c`: records of a Hermes run are shown without Hermes' code (PROPERTY-TESTED).

## Bugs that could come back
Fixtures that make a test green for the wrong reason: a test of a fixed bug that stood on `FakePort` must still fail without its fix (9 checks them); persona names in seeds (AGENTS.md, licensing 5); two tests that share one home (`e2e/locks.ts`).

## Out of scope
The 88 server test files (9), e2e specs of removed pages (10), new stories for the made-up team.

**Done when** fake mode starts and answers without importing `hermes/`, except behind `SCORE_FAKE_HERMES`.

**Rules:** the block at the end of `RT.R7-0-overview.md`, word for word.
