# RT.R3-4 - The Docker sandbox: one command, one container

Read `RT.R3-0-overview.md` first, then RT-runtime 3.4, 3.5, 7.3. **Goal:** the `Sandbox` of task 1 for `docker`: a fixed command line, a runner, a probe and a clean-up that a restart can finish.
**Review: full** (shell). **Part A can start now**, beside 2, 3, 5, 6. Part B after 1 part B has landed. Paths are under `apps/server/src/runtimes/score/sandbox/`.
**Nobody runs `docker`:** not the coder, not a unit test. Every process goes through an injected starter. The lead runs the real test with the owner after 15.

## Part A: new files, now

**1. `docker-args.ts`**, pure:
```ts
export interface DockerTarget {
  installationId: string; sandboxId: string           // both checked: lower-case uuid
  image: { name: string; digest: string }              // digest: sha256: and 64 hex characters
  folder: string; hooksReadOnly: boolean; network: boolean; uid: number; gid: number
}
export function createArgs(t: DockerTarget, program: readonly string[]): string[]
export function startArgs(containerId: string): string[]
export function killArgs(containerId: string): string[]    // rm --force
export function listArgs(installationId: string): string[] // ps -aq --no-trunc, by label
export function folderProblem(folder: string): string | null
```
- `createArgs` gives exactly the options of design 7.3, in that order, then the image, then the program. `--network` is `none` or `bridge`. No function takes extra options, mounts or variables, and no value of the environment is read.
- One option may be added: with `hooksReadOnly`, a second `--mount type=bind,src=<folder>/.git/hooks,dst=/workspace/.git/hooks,readonly` (owner question 5). The caller sets it only when that folder exists, is a real directory and not a link.
- `uid` 0 is refused: Score running as root never makes a root container.
- `folderProblem` refuses a path that isn't absolute, has a comma, a quote, a backslash, a NUL, a line break or another control character, or is `/`.
- A container id is accepted only as 64 hex characters.

**2. `docker-run.ts`**: `createDockerSandbox(deps): Sandbox`
```ts
interface DockerDeps {
  start(file: string, args: readonly string[], options: { env: Record<string, string>; stdin?: Buffer }): Child // injected
  find(): string | null                    // absolute path of docker
  checkRoot(folder: string): Promise<string> // workspace/policy.ts; the real path, or it throws
  store: SandboxStore; runIsOpen(runId: string): boolean; clock: Clock; installationId: string
  image(): { name: string; digest: string } | null
}
export interface SandboxStore {              // part B implements it
  made(row: { id: string; runId: string; agentId: string; containerId: string }): void // committed before it returns
  gone(id: string): void
}
```
`run`, in this order; a failure at any step up to 5 is `unavailable`, and **nothing is ever run on the machine instead**:
1. An image and a `docker` program exist. `find` looks in `/usr/bin`, `/usr/local/bin`, `/bin`, never in `PATH`.
2. `checkRoot(place.folder)` again, now, for every command; the real path is what is mounted. `folderProblem`.
3. `docker create`. Answer: one container id. Anything else: `unavailable`.
4. `store.made(…)`, with the request's `runId` and `agentId`: the id is on record **before** the start.
5. `runIsOpen(runId)` and the signal: a run that ended in between removes the container and answers `stopped`.
6. `docker start --attach --interactive`, input on stdin, then stdin is closed. Output is kept up to 1 MB per stream; the rest is read and thrown away, `cut: true`, so the program never blocks on a full pipe.
7. At the time limit or Stop: `rm --force`. Always at the end: `rm --force`, then `gone` **only when Docker says it is removed or unknown to it**. Else the row stays open and the clean-up goes on trying: 1, 5, 30 s, then every minute.

The client's environment is only `PATH`, a fixed `HOME` that is an empty folder, `DOCKER_CONFIG` pointing at an empty folder (0700) and, if Score has it, `DOCKER_HOST` **only when it is a unix socket**; a `tcp:` or `ssh:` address is `unavailable` ("Docker runs on another computer").
Exit codes: `docker start` passes the program's code on. A missing container, a daemon error text or a code of 125 before any output is `unavailable`, not a result of the program. **(unverified)** until the real test.

`stop(runId)`: removes every open sandbox of the run and answers `stopped` when each is known to be gone, else `unconfirmed` (`domain/engine/stop-outcome.ts`).

**3. `docker-probe.ts`**: `probeDocker(deps): Promise<{ ready: true } | { ready: false; reason: string }>`, on start and at most once a minute when asked:
- `docker version` answers; the server is Linux; the image is present **with this digest** (`docker image inspect`, never a pull); a container made with the same `createArgs` prints a random word first and last, can write in its workspace, can't write to `/usr`, isn't uid 0, sees no `/var/run/docker.sock`, no canary file from Score's home, and with the network off has only the loopback interface.
- Reasons, plain: "Docker isn't running.", "The sandbox image isn't on this computer yet.", "The sandbox image has changed.", "The sandbox didn't hold what it should." A check that says neither yes nor no is a failure.

**4. `cleanup.ts`**: `cleanUp(deps): Promise<{ blocked: ReadonlySet<string> }>` for the start of the server: every container with this installation's label, plus every open row, is removed; `blocked` holds the agents of rows not confirmed gone. When Docker doesn't answer, all agents with an open row are blocked and it tries again. A container of another installation is never touched. Bounded: 10 s for the first answer, so a hung daemon can't hold up the server's start.

## Part B: the store, after 1 part B
`sandbox-store.ts` on `score_sandboxes`: `made` with `durableTx`, `gone` once, `openAgents()`.

Files that start a process are listed in `scripts/process-starts-static.test.mjs`: one new line, `runtimes/score/sandbox/start-process.ts`, the only file here that imports `node:child_process`. Report the line.

## Tests (`apps/server/test/score/docker*.test.ts`), with a made-up `docker`
- **Property (13 #13):** random folders, commands, ids and settings: the options equal the fixed list written out in the test, apart from the listed fields; the command is one argument, also when it starts with `--`; nothing after the image is read as an option; `host`, `privileged`, `--volume` and `--env` other than `HOME` never appear.
- **Property:** cut the runner at every step (crash, Stop, run ended, create answers late, start fails, daemon hangs) and then run the clean-up: no container is left running, none was started without a stored id, none started after the clean-up.
- The made-up `docker` logs its environment: no proxy variable, no `SCORE_*`, no key planted in the server's environment.
- Output of 1 MB and one byte, both streams at once, no output, output after the time limit. Input of 256 KB arrives whole.
- Each probe check fails when the made-up answer says its wall is missing.
- `sandbox-real.test.ts`, skipped unless `SCORE_TEST_DOCKER=1`, for the lead: the walls, the kill, a restart, the time per command. A skipped run prints "not run".

## Invariants
13 #13 (PROPERTY-TESTED). 13 #12, "without a sandbox nothing runs" (PROPERTY-TESTED). `R3-4a`: no container starts before its id is stored, nor after the clean-up of its run (PROPERTY-TESTED). `R3-4b`: a sandbox counts as gone only when Docker says so (PROPERTY-TESTED). `R3-4c`: one file of this folder starts processes (PROVEN (static check)).

## Bugs that could come back
A child outliving Stop or a restart (`fixed-bugs-2` #61, `fixed-bugs-3` #32, #47); a launch falling back quietly to a weaker way (`fixed-bugs-3` #76); a stop reported before it was true, or absence taken for a clean end (`fixed-bugs-3` #28, #77).

## Out of scope
The local shell (14), the file script (5), pulling or building an image, `hermes/live/docker-check.ts`, which stays Hermes'.

**Done when** the property tests hold and the lead can run `sandbox-real.test.ts` without changing a line.

**Rules:** the block at the end of `RT.R3-0-overview.md`, word for word.
