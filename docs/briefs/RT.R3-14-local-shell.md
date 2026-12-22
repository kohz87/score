# RT.R3-14 - The local shell, confined with bwrap

Read `RT.R3-0-overview.md` first, then RT-runtime 5.3, 7.4 and `RT.R2-11-confinement.md`. **Goal:** the `Sandbox` of task 1 for `local`: the machine's own tools under `/usr`, one confined process per command, for agents whose person chose it.
**Review: full** (shell). Starts after 4 and R2-11 part A. It holds nobody up: without it, `local` isn't offered. Paths are under `apps/server/src/`.

## Part A: new files, in `runtimes/score/sandbox/`

**1. `local-run.ts`**: `createLocalSandbox(deps): Sandbox`. The same order and answers as task 4:
1. **The probe passed** for this network setting (`confinementState()`), else `unavailable`. Read at every command: a probe that hasn't run yet is "not passed".
2. `checkRoot(place.folder)` now, then `confinementProblem`.
3. `confinedCommand` of R2-11 with program `/bin/sh -c <command>`, or the file script of 5; workspace writable and, when it exists and is a real folder, `.git/hooks` read-only; no writable folders besides; network as the place says. The environment is `PATH=/usr/bin:/bin`, `HOME=/tmp`, `LANG`. Nothing of Score's.
4. The start is held back until it is on record: start a helper that waits for one byte on a pipe, store pid and process start time (`made`, committed, with the request's `runId` and `agentId`), check that the run is still open, then send the byte. A closed pipe ends the helper without running anything. The helper is in the same process group; `--die-with-parent` ends all when Score dies.
5. Output, input, limits, time and Stop as in task 4. Stop: signal the group, then by pidfd (`runtimes/coding/pidfd-signal.ts`), and `gone` only when the process with that pid **and** start time is no more.

**A file script needs a program inside:** the script of task 5 runs with Node, which isn't under `/usr` here. Its folder is bound read-only by name, for file requests only, after `confinementProblem` has checked it.

**2. `local-unit.ts`**: memory 2 GB, 512 processes, 2 CPUs. bwrap sets none of these. With user units available the command runs in a transient unit with these limits (`unit-systemd-types.ts` has the pieces; use them, don't copy them). Without: `prlimit` for processes and file size, and the status says "without a memory limit". Whether bwrap works inside such a unit is **(unverified)**: the real test shows it. The unit's own hiding options aren't used: they hide nothing here (measured).

**3. `local-cleanup.ts`**: joins `cleanUp` of 4: open `local` rows whose pid and start time still match are ended; a pid that belongs to somebody else now is left alone and the row closed. Units are found by a name with the installation's id.

## Part B: edits
1. `runtimes/confine/args.ts`: only when a field is missing for read-only hooks inside a writable workspace: a typed `readOnlyInside: readonly string[]`, each entry checked to lie in the workspace and be no link. No free arguments. R2-11's property test over the fixed list is extended with it.
2. `domain/key-readers.ts` (R2-10): the fact `confinedScoreLocal` comes from the probe. A Score agent on `local` whose probe doesn't pass can't run, so it is no key reader; show it by a test instead of by this sentence.
3. `scripts/process-starts-static.test.mjs`: no new file that starts processes: the starter of task 4 is used.

**The setting** (`sandbox: 'local'`, in 15's profile route) needs the security password, and the probe at that moment: 422 "This computer can't confine commands, so they can only run in Docker." Changing it ends grants (7). The gate asks for **every** new command in `local`, also harmless ones (7.2 row 6): this task changes nothing there.
Text for the setting, used by 16: "Commands use this computer's own programs. They can't see your home folder, your keys or your logins. With the network on they can reach every program on this computer that listens on a port or on a socket without a file, often the desktop too: a command could then type into your windows." The last sentence only with the network on. (Those sockets belong to the network, so the walls can't hide them: invariant R2-11g. The probe reports this gap in its checks with `known: true` and passes.)

## Tests (`apps/server/test/score/local*.test.ts`)
- With a made-up bwrap: **property** as 4's: a crash, Stop or run end at every step: nothing runs before its row is committed, nothing is left after the clean-up, a foreign process with a reused pid is never signalled.
- The command line: random folders and commands: `confinedCommand`'s fixed list, the command one argument, no variable of the server in the environment.
- **Real bwrap**, only temporary folders, a made-up home with a made-up secret and no network, on a machine that has it ("not run" otherwise, and the lead's full check must run where it does): the secret can't be read, `/run` and the user bus don't exist, a port opened by the test can't be reached, the workspace can be written, `.git/hooks` can't, a background process ends with the command, a command that forks many times stops at the limit.
- **13 #17, Score's local part:** plant a canary for `sealing.key` in the made-up home and read it by every way the file tools and the shell offer, links included.
- The probe turns to "failed" between two commands: the second is `unavailable`, and isn't run in Docker or without confinement instead.
- Report the time per command, next to Docker's when the lead has measured it.

## Invariants
13 #17, Score's local part (PROPERTY-TESTED by the canary). `R3-14a`: no local command starts unless the probe for its network setting passed (PROPERTY-TESTED). `R3-14b`: a process is signalled only when pid and start time match (PROPERTY-TESTED). `R3-14c`: a sandbox that isn't there is never replaced by a weaker one (PROPERTY-TESTED).

## Bugs that could come back
A process outliving Stop or a restart (`fixed-bugs-2` #61, `fixed-bugs-3` #28, #32, #47, #77); a signal to a reused pid (tests of `pidfd-signal.ts`); a quiet fall-back to a weaker way (`fixed-bugs-3` #76).

## Out of scope
Codex inside bwrap (R2-11 part B), folders besides the workspace, a login or Git identity inside, a terminal for the person.

**Done when** the real walls test passes on this machine, and `local` disappears when the probe fails.

**Rules:** the block at the end of `RT.R3-0-overview.md`, word for word. For this task only: tests may start the real `bwrap` with a made-up home in a temporary folder.
