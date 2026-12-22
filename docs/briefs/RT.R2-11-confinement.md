# RT.R2-11 - Confinement with bwrap, its probe, and Codex inside it

Read `RT.R2-0-overview.md` first, then RT-runtime 5.3. **Goal:** a program that Score starts sees only what is bound for it, and Score knows that because a probe tried to look further.
**Review: full** (shell). Part A starts after task 1, beside 7, 8, 9. **Part B starts only when the three Codex checks have passed on the owner's machine**; if one fails, part B is dropped and Codex stays named on the key screen.
Nothing else in R2 waits for this task. Paths are under `apps/server/src/`.

## Part A: new files (Haiku), in `runtimes/confine/`

**1. `args.ts`**, pure:
```ts
export interface Confinement {
  program: string                    // absolute, real path
  args: readonly string[]
  programFolders: readonly string[]  // bound read-only (Node isn't under /usr here)
  workspace: string; workspaceWritable: boolean
  writableFolders: readonly string[] // Codex: its login folder
  network: boolean
  resolvConf: string | null          // the real file, only with the network on
  home: string; env: Readonly<Record<string, string>>
}
export function confinedCommand(bwrap: string, c: Confinement): { file: string; args: string[] }
export function confinementProblem(c: Confinement, forbidden: readonly string[]): string | null
```
- The options are the line of design 5.3, in that order, with `--share-net` only for `network`, and `--setenv` for each variable of `env` after `--clearenv`. **That exact line is (unverified):** the real test below shows it. If it must change, say how in the report.
- `--bind` or `--ro-bind` for the workspace, then the writable folders, then the program folders read-only. No other option can be produced: no function takes "extra arguments".
- `confinementProblem` refuses: a path that isn't absolute, isn't its own real path, holds a NUL or a line break; `/`, `/home`, the home folder itself, `/proc`, `/dev`, `/run`, `/tmp`; a bound folder that is, holds or lies in a forbidden one. `forbidden` is
  the list of `workspace/root-policy.ts` (Score's home, the journal folder, `~/.ssh`, the Hermes homes, the login folders), without the one login folder that Codex itself needs.
- `env` never has a name that `buildChildEnv` (`runtimes/coding/env.ts`) would drop: it takes that function's result.

**2. `find-bwrap.ts`**: the first `bwrap` in `/usr/bin` and `/bin`, an ordinary file owned by root that others can't write. Never from `PATH`. A setuid one is accepted and reported.

**3. `probe.ts`**: `probeConfinement(deps): Promise<ProbeResult>`
```ts
type ProbeResult = { passed: true; checks: Check[] } | { passed: false; reason: string; checks: Check[] }
```
It writes a canary with 32 random bytes (0600) into Score's home and a file into a temporary workspace, starts `/bin/sh` through **the same `confinedCommand`** as real work, and reads what the script prints. Checks, each by its content, never by an exit code alone:
- must work: read the workspace's file; write in it when it is writable, and fail to write when it isn't;
- must fail: read the canary by its full path, `sealing.key` (only "can it be opened", the content is never printed), each login folder that exists, `/run`, the Docker socket, the user bus; see the process id of Score in `/proc`; with the network off, reach a port on 127.0.0.1 that the
  probe opened itself.
- The script prints a random word first and last. Without both, or after 10 s, the probe failed. A check that printed neither "yes" nor "no" is a failure.
The canary and the temporary folder are removed on every way out. No `bwrap`: `passed: false`, "bwrap isn't installed." It runs once at start, in the background; until it is done the answer is "not passed".

**4. `state.ts`**: `confinementState()`: the last result for "network off" and "network on", and `codexConfined: boolean`, which is `false` in part A. Task 12 hands it to the key readers.

Both files that start a process go into the list of `scripts/process-starts-static.test.mjs`, with a reason. This task owns that file.

> **Dropped (decision 198, 2026-12-23).** The free check failed: Git in a linked worktree needs a folder that the walls hide, and
> Ubuntu refuses a bwrap inside a bwrap. Codex runs outside the walls and the key screen names it. Part B below was not built.

## Part B: Codex inside (Sonnet, after the checks)

**The checks, done by the lead with the owner, recorded in `docs/TASKLOG.md`** (they need the real program and its sign-in, so no coder and no test does them): (1) Codex's own sandbox starts inside bwrap and isn't switched off for this; (2) sign-in, resume, stop, the quota reading and Score's MCP
address work; (3) Git works in a workspace that is a linked worktree. For (3) the main repository's `.git` folder lies outside the workspace: if it must be bound, that is a finding for the owner, not something to add quietly.

1. Wrap the command **where it is built** (`runtimes/coding/process-spawn.ts`, 385 lines, and `unit-launch.ts`), so that the launch spec already holds `bwrap` and its arguments. `supervisor-run.mjs` (443 lines) then needs no change. If it does need one, split it first, in a change of its own that moves code only.
2. Inside: the program and its folder read-only, the login folder writable, the workspace (read-only for `read-only`), the network on, `/etc/resolv.conf`. The login folder must not be or hold Score's home.
3. When `probeConfinement` with the network on has not passed: Codex starts as today, `codexConfined` is false, and the key screen names it. **Never half:** a run is confined or it isn't, and the run's log says which. A probe that passed at start and a `bwrap` that is gone later: the turn fails with
   `422 confinement_failed`, "Codex couldn't be started in its sandbox." It is not started without one.
4. `codex-driver.ts`, `reach`: for a confined run "Reads and changes files only inside `<workspace>`" (or "Reads files only inside …" for `read-only`), plus "The network is on, so it can reach programs on this computer." The old text stays for a run that isn't confined.
   The text is part of what a person approved for a workflow (`workspace` policies and their ids): show that an approved policy is asked again, and never kept, when the text changes.
5. Stop, the process group and the unit's inventory: `--die-with-parent` and the group signal must end the program inside. The existing process tests run again with a **fake CLI inside bwrap**.

## Tests (`apps/server/test/confine/`)
- `args.ts`: **property** over random folders and arguments: the options are exactly the fixed list; an argument that begins with `--` stays after the `--` that ends bwrap's options; no variable outside `env` appears; a forbidden folder is refused from above, from below and as itself.
- A static test: nothing outside `runtimes/confine/` holds the text `--ro-bind`.
- **Real bwrap** (no network, only temporary folders, a made-up home): the probe passes; and each of its checks **fails** when the matching wall is taken away (bind the made-up home, share the network, share the processes). A probe that can't fail proves nothing.
  On a machine without `bwrap` these tests can't run: they then report "not run", and the lead's full check must run on one that has it.
- Probe with a script that hangs, prints half, prints a wrong word, or can't start.
- Part B: with the fake CLI of the coding tests: start, resume, stop, a crash of the supervisor; an access level that isn't confined; `bwrap` gone between two turns. All `coding-*` tests pass with and without confinement.
- Report the added start time per turn and the time of the probe.

## Invariants
13 #17, the Codex part (after part B: PROPERTY-TESTED by the probe with the fake CLI; the row stays COUNTEREXAMPLE (OPEN) for Hermes). `R2-11a`: the confined command holds only the fixed options (PROPERTY-TESTED). `R2-11b`: the probe fails when any one wall is missing (PROVEN (exhaustive) over its checks).

## Bugs that could come back
A CLI's child outliving Stop or a restart (`fixed-bugs-2` #61, `fixed-bugs-3` #28, #32, #47 and #77, and the `coding-units-*` tests); a launch that falls back quietly to a weaker way (`fixed-bugs-3` #76); an engine started by name (`process-starts-static.test.mjs`).

## Out of scope
The local shell and Docker for Score agents (R3), memory limits, Hermes agents, systemd's `Protect*` options (measured: they hide nothing here).

**Done when**, part A: the probe passes on this machine and fails for every wall taken away. Part B: a Codex turn works as before and can't open the canary.

## Rules (all RT.R2 briefs)
Follow AGENTS.md, licensing included, and RT-runtime 16. Files at most 450 lines, tests too. No persona names: use `lead`, `builder`, `reviewer`, `designer`. No new dependency.
Never weaken, skip or delete a test of a fixed bug; a new bug gets a test that fails without the fix. Property tests use fast-check with modest `numRuns`, never
`fc.configureGlobal`. No network and no real key; never read `~/.score`, `~/.hermes`, `~/.codex`, `.env`, `auth.json` or any secret file; never run `scripts/score`, `hermes`,
`codex` or `claude`; leave ports 8740, 8741 and 8790 alone; no `pkill`, `killall`, `git stash`, commit or push. Don't edit the contract, `docs/API-CONTRACT.md`,
`docs/ARCHITECTURE.md`, a file of task 1 or 2, or a file another task owns: stop and say what is missing. Don't edit `docs/CODEMAP.md` or the two ledgers: put the exact
lines (map, invariants, bugs) in the report and the lead adds them in the same change. Coders run `pnpm lint`, `pnpm format:check` and `pnpm typecheck`; the lead runs the tests.
**Report:** files changed, lines added and removed, measured time of what changed, check results, map and ledger lines, open questions.

