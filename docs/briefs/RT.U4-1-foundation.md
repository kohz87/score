# RT.U4-1 - Foundation: contract, tables, a box for a person

Read `RT.U4-0-overview.md` first. **Goal:** tasks 2 to 8 can start, and the sandbox can work for a person without a run.
**Size 1.5 h. The lead. Review: full** (migration, sandbox). Starts after RT.R6-6 is merged: R6 works in the same tool types and approvals.

## Part A: new files

**1. `packages/contract/src/code.ts`**
- `FolderRef`: `agent:<id>` or `project:<id>`. `CodeFolder`: ref, name, `git: 'ok'|'none'|'linked'|'refused'` with `reason`, `box: 'ready'|'off'` with `reason`, `writable`.
- `GitState`: branch, branches, ahead, behind, remote (`name`, `address`), `changes: { path, from?, kind, staged, unstaged, binary, submodule }[]`, `log: { id, subject, author, at }[]`.
- `CodeCommand`: `id`, `state: 'asking'|'running'|'ended'|'refused'|'lost'`, `code`, `output`, `cut`.
- `CodeAsk`: `id`, `kind: 'push'|'pull'|'command'`, `folder`, `card` (all that the person decides on), `digest`, `state: 'open'|'allowed'|'refused'|'expired'|'used'`, `expiresAt`.
- `LineComment`: `id`, `folder`, `path`, `line`, `lineText`, `by`, `text`, `at`, `answerTo`, `resolvedAt`, `place: 'here'|'moved'|'gone'`.

**2. Migration, next free number, `NNNN_code.sql`** (`STRICT`)
- `code_commands`: id, folder, command, kind `terminal|git`, state, exit code, output (at most 256 KB, redacted), times.
- `code_asks`: as above, `card` JSON, `decided_at`, `decided_by`; CHECK: `used` only after `allowed`; a trigger: decided once, and folder, card and digest never change. **A table of its own:** `approvals` belongs to agents' calls, has rules and "for this session", and was rebuilt twice already. A person's ask has neither.
- `code_remotes`: folder, address, confirmed at. `line_comments`. `code_reviews`: folder, branch, base, commit id, reviewer, room, message, state.
- `score_sandboxes` rebuilt: `run_id` may be null, new `code_command_id`, CHECK exactly one of the two; `agent_id` null only with a `code_command_id`. All rows, both indexes and the foreign key stay.

## Part B: edits
1. `runtimes/score/tools/sandbox.ts`: `SandboxRequest` gets `for: { runId, agentId } | { codeCommandId }`; `docker-run.ts`, `sandbox-store.ts`, `cleanup.ts` follow. A left-over box of a person's command blocks no agent. Limits, options and network of the box don't change by one word (`R3-4e`).
2. `packages/contract/src/stream.ts`: `code.command.updated`, `code.ask.updated`, `code.folder.changed` (ref only; the browser asks again), `line-comment.upserted`. `index.ts`.
3. `docs/API-CONTRACT.md`, a new section "Code", all under `/api/code/folders/:ref`:

| Endpoint | Task |
|---|---|
| `GET /api/code/folders`; `/tree`, `/file`, `/entries`, `/move` as in section 8 | 2 |
| `POST /commands`, `POST /commands/:id/stop`, `GET /commands` | 3 |
| `GET /api/code/asks`, `POST /api/code/asks/:id/answer` | 3 |
| `GET /git`, `GET /git/diff?path=&staged=`, `POST /git/{stage,unstage,discard,commit,switch}` | 4 |
| `POST /git/{push,pull}`: make an ask | 5 |
| `GET /presence`, `/comments` (GET, POST, PATCH), `POST /reviews` | 6 |

`humanGuard` on all, reading too. `POST` with an idempotency key.

## Tests
Migration on an empty home and on one with open and ended sandboxes; every CHECK and trigger against its counterexample; all tests of R3-4 unchanged and green; a random mix of runs and person's commands is cleaned up after a crash.

## Invariants
`U4-1a`: a box belongs to one run or to one person's command (PROVEN (database)). `U4-1b`: an ask is decided once and used once, for what its card said (PROVEN (database)). `U4-1c`: the box's options are the same for both (PROPERTY-TESTED).

## Bugs that could come back
`R3-4a`: no box starts before its id is stored; a rebuild that lost a trigger (the note in 0118).

**Done when** both homes migrate and the tests of R3-4 and R3-14 are green.

**Rules:** the block at the end of `RT.U4-0-overview.md`, word for word.
