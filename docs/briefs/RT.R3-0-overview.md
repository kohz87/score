# RT.R3-0 - Overview: tools, approvals, and a Score agent that leads

**Goal (PLAN RT.R3):** a Score agent runs commands in Docker, works with files, reads the web, uses outside MCP tools and Score's own, asks through the one approval ledger, works in rooms and can lead.
**Read first:** `docs/design/RT-runtime.md` 2.3, 3, 5.3, 5.4, 7, 8, 12, 13; AGENTS.md; CLAUDE.md; DECISIONS 189-196; `RT.R2-0-overview.md`. "13 #n" is a row of the design's section 13; "row n" is a row of `docs/invariants/v2-runtime.md`.
**Two types that are easy to mix up:** `AskedCall` (`runtimes/score/tools/types.ts`) is what the gate is asked about, with run, step and request id; `ToolCall` (`runtimes/score/types.ts`) is what a provider's reply holds.
**One gate:** no tool runs without an `Allowed` (task 1), and only the gate (task 7) makes one. A brief that seems to need another way in is wrong: stop and say so.

## Tasks
Each has one Opus 5.6 agent for the whole brief, or the lead (decision 195). Paths of the design hold; a brief wins only where it says it differs.

| Task | Owns | Who | Review, and why | Starts after |
|---|---|---|---|---|
| 1 Foundation | Tool types, contract, 0118-0120 | Lead | full: migrations, approvals | **types and rehearsal now**; lands after R2-1 |
| 2 Gate rules | The table of 7.2, digest, "shown completely" | Agent | full: approvals | **now** (1 part A) |
| 3 Command check | Dangerous and always-blocked commands | Agent | full: shell | **now**; its patterns when the source file is there |
| 4 Docker sandbox | Command line, runner, probe, clean-up | Agent | full: shell | **now** (1 part A); its store after 1 |
| 5 File tools | Paths, script, cut, `[redacted]` check | Agent | full: files | **now** (1 part A); `redactKeys` after R2-2 |
| 6 Web | Address rules, pinned client, `web_fetch` | Agent | full: network | **now** (1 part A) |
| 7 Ledger and gate | Ask, wait, read again, start; grants; rules | Lead | full: approvals | 1, 2, R2-5 |
| 8 Requests with tools | Adapters and request builder | Agent | full: network | 1, R2-3, R2-4 |
| 9 Loop and engine | Steps, places, stop, recovery | Agent | full: shell, approvals | 7, 8, R2-5; 4 for clean-up |
| 10 Score's own tools | Handlers used in-process, questions | Agent | full: rights | **move-only part now**; the rest 1, R2-9 |
| 11 Rooms and leading | Hand-offs, everyone room, a Score lead | Agent | full: capabilities | 9, 10, R2-9 |
| 12 MCP servers | Outside servers over http | Agent | full: network, keys | 1, 6, R2-2, R2-10 |
| 13 Engine change | Codex to Score and back | Agent | full: stored data | 7, 11, R2-8 |
| 14 Local shell | bwrap for one command | Agent | full: shell | 4, R2-11 part A |
| 15 Join | Wiring, profile settings, routes, e2e, live checks | Lead | full: all of it | 2-13; 14 may follow |
| 16 Screens | Card, permissions, sandbox, connectors, engine | Agent | full: protected surface | 15, R2-13 |

**Can start now, before R2 is merged:** 1 (types, then the 0118 rehearsal), and as soon as those types are on `v2`: 2, 3, 4, 5, 6 and 10 part A. They import nothing of R2.
**Critical path:** R2-1, R2-2, R2-5, then 7, 9, 15. 4 and 6 are the longest of the "now" group, so they go first. 13 and 14 hold nobody up.
**Reviews, one per batch, by a fresh Opus 5.6 session after the fixes:** A = 2-6 and 10 part A; B = 1, 7, 8, 9; C = 10-14; D = 15; E = 16. All are "full": read line by line.
Batch A merges before R2 is done. It is dead code until 15, so nothing in the running product changes.

## Who touches which existing file
A path appears once. `docs/CODEMAP.md`, the two ledgers and the counts in `scripts/*static*` and `scripts/engine-comparisons.test.mjs` would clash: **coders report the exact lines, the lead adds them in the merge commit.**

| File (under `apps/server/src/` unless it says more) | Task |
|---|---|
| `packages/contract/src/{types,agent-profiles,http}.ts`, `docs/API-CONTRACT.md`, migrations (but the one of 13) | 1 |
| `hermes/pattern-keys.ts` (moved), `hermes/index.ts`, `hermes/approvals.ts`, `domain/team-rules.ts`, `THIRD_PARTY_NOTICES.md` | 3 |
| `domain/approval-{store,writes,outbox,runs}.ts`, `http/approvals.ts`, `http/rules.ts`, `domain/room-delete.ts`, `domain/orchestration/prune.ts` | 7 |
| `runtimes/score/providers/*`, `runtimes/score/{context,prompt}.ts` | 8 |
| `runtimes/score/{types,sentences,loop,retry,engine,transcript,turn-store,finish,recovery,fake-provider}.ts` | 9 |
| `mcp/tools.ts` | 10 |
| `packages/contract/src/engines.ts`, `domain/exchanges/{actions,context}.ts`, `domain/room-agents.ts`, `domain/routing-dispatch.ts`, `domain/orchestration/{supported-agents,executor-preflight,executor-dispatch}.ts` | 11 |
| `domain/key-readers.ts`, `runtimes/confine/args.ts` | 14 |
| `start-server*.ts`, `app*.ts`, `domain/score-agents/store.ts`, `history-reset.ts`, `docs/SETUP.md` | 15 |

**Close to 450 lines:** `approval-outbox.ts` (413; 7 adds at most 10), `mcp/tools.ts` (406; 10 splits it), `routing-dispatch.ts` (421 before R2-9; 11 only removes), `start-server.ts` (402 before R2-12).

## Contradictions and gaps, and what these briefs do
1. **PLAN has no "Done when" for R3.** Proposed: *in fake mode and once live, a Score lead splits a job, a second Score agent runs a command and edits a file in Docker, a dangerous command waits for a card, "Don't" and a restart leave it not run, and nothing on the way reads a key.* The owner may change it.
2. **The delivery call carries no digest** (`approval-outbox.ts`, `deliverDecision`), although 7.1 says the engine compares it. The engine reads the row by id and compares there.
3. **`durableTx` and `ingest`:** decisions are written through `ingest.submit`, which isn't durable at a power cut. Step 4 of 7.1 (the start) is one `durableTx`; syncing the log there also makes every earlier commit durable, the decision included. So only that one is needed.
4. **An expired or closed row has no choice,** so the first trigger of 0118 let one be decided later, and a late answer even made it read `approved`. Now the trigger refuses a first choice on a closed row, and the outbox calls such an answer `not_pending`. The gate still needs status `approved`, no `closed_reason` and an open run.
5. **"Once" is used once:** the design has no rule for it. `score_tool_runs.approval_id` is unique for single approvals (0119).
6. **`insertApproval` redacts and cuts silently** and offers "always" by default. The gate checks first and passes its own choices; task 7 makes a cut impossible for this origin.
7. **`http/rules.ts` asks Hermes about every agent.** Task 7 stores first and pushes only to Hermes agents.
8. **The prototype's Rules page** says force-push and deleting a repository always ask; 7.2 lets `off` run them. The stricter one is built (question 3). Its "First time in a job" choices are not R3.
9. **The prototype sets a level per connector tool and ticks agents;** design 9 says a list per agent. Both are stored: ticked and "Runs without asking". It also says "reading runs without asking", but a server's own word for that proves nothing: every tool starts at "Asks first".
10. **No table** existed for tool starts, sandboxes or MCP servers: 0119 and 0120.
11. **No image is named anywhere.** See question 1. Without one, `docker` is "not available".
12. **Tasks tools:** `tasks.comment` writes to Hermes and the capability `tasks` is R5. Score agents get no tasks tools in R3.
13. **Tool names with a dot** (`orch.start`) are refused by some vendors **(unverified)**. Models see `orch_start`; one table maps back.
14. **Row 4 of the gate** runs an unmatched command in Docker without asking, network on or off. That is the design; the card and Settings say what "network on" means.

## Open questions for the owner (default used if unanswered)
1. **Which image?** Default: an official `node` image on Debian with git and Python, chosen by you from two with their sizes, pinned by digest and pulled once with your OK.
2. **May the lead copy one MIT file, `tools/approval_detection.py`, out of the Hermes install** (AGENTS.md allows reading it) for task 3? Default: yes, the lead only; coders never open `~/.hermes`.
3. **With approvals `off`, do force-push and deleting a repository still ask a Score agent's person?** Default: yes, as the prototype says.
4. **Live check with a real model** (second request with tool results): default OpenRouter, a cheap model, at most $2. Until it is done R3 is not done.
5. **Read-only `.git/hooks` in the sandbox** (risk 5)? Default: yes, when the folder exists.
6. **May a Score agent post in rooms and write knowledge without a card,** within the rights its agent has? Default: yes, as 7.2 row 3, behind the same per-agent switches as MCP today, off at first.

## Steps that are not tasks
After 15, by the lead with the owner present: pull the image; the Docker walls test; container start time (over 1 s per command: one container per turn becomes a new task, with the same options); the live check of question 4. Results in `docs/TASKLOG.md`.

## Rules (all RT.R3 briefs)
Follow AGENTS.md, licensing included, and RT-runtime 16. Files at most 450 lines, tests too. No persona names: use `lead`, `builder`, `reviewer`, `designer`. No new dependency. Never weaken, skip or delete a test of a fixed bug; a new bug gets a test that fails without the fix. Property tests use fast-check with modest `numRuns`, never `fc.configureGlobal`.
**No network, no Docker, no real key:** no test and no coder runs `docker` or opens an outside connection; processes and sockets are handed in. Never read `~/.score`, `~/.hermes`, `~/.codex`, `.env`, `auth.json` or any secret file; never run `scripts/score`, `hermes`, `codex` or `claude`; leave ports 8740, 8741 and 8790 alone; no `pkill`, `killall`, `git stash`, commit or push.
Don't edit the contract, `docs/API-CONTRACT.md`, `docs/ARCHITECTURE.md` or a file another task owns: stop and say what is missing. An invariant you find that no brief names goes into the report with its proof or a counterexample. Coders run `pnpm lint`, `pnpm format:check` and `pnpm typecheck`; the lead runs the tests, one suite at a time.
**Report:** files changed, lines added and removed, measured time of what changed, check results, map and ledger lines, open questions.
