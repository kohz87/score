# RT.R3-15 - Join: wiring, settings, fake mode, and the live checks

Read `RT.R3-0-overview.md` first. **Written by the lead. Review: full** (every wall is only as good as its wiring). Starts after 2-13; 14 may follow with a small join of its own. Paths are under `apps/server/src/`.

## Part A: new files

**1. `start-server-score-tools.ts`**: `buildScoreTools(deps)`: the only place that makes the gate, the sandboxes, the runners and the MCP client, and hands them to the engine of R2-12's `buildScoreParts`. The runners are visible to nobody else.
Order at start: database, migrations, sealing key; probes begin in the background; **`cleanUp`, then `recover()`, then the outbox, then the dispatcher**. No Score turn is admitted before recovery has resolved. A clean-up that hangs holds up only the agents it names.
Order at the end: no new turns, abort, stop sandboxes (at most 10 s), then the database closes. What isn't confirmed stays an open row for the next start.

**2. `runtimes/score/sandbox/fake-sandbox.ts`**: fake mode's sandbox: a small file system in memory and scripted answers for a few commands. It starts nothing. Fake mode never builds the Docker, local, web or MCP parts, whatever the settings say: they are replaced, not switched off (13 #23).

**3. `http/sandbox-status.ts`**: `GET /api/settings/sandbox`: whether Docker and local are ready, with the plain reason. Reasons only; no path, image list or version of the machine beyond the image's name.

## Part B: edits
1. `domain/score-agents/store.ts` and its route: `sandbox`, `network`, `workspace` can be changed. Until then the route answers `409 unsupported` for each of them; that refusal (`toolSettingsLater`) and its test change here.
   - `workspace`: `checkRoot` with the root policy; null means no shell and no file tools. A new agent gets a folder of its own under the workspace base (R1b), made with mode 0700, only when its person asks for one ("Make a folder").
   - `sandbox: 'local'` and `network: true` need the security password. Every change of the three ends the agent's grants in the same transaction, and applies from the next call: a running command keeps its old place; a waiting card doesn't, its digest no longer fits and it is closed with "The agent's settings changed."
2. `app.ts` and the route files: the routes of 12, 13 and the status. All behind the pairing guard; the static check of routes (`scripts/server-invariants-static.mjs`) is extended.
3. `local` provider endpoints use `pinnedRequest` with `typed_local`, which closes the gap that design 5.4 names. R2's tests of these endpoints stay.
4. `docs/SETUP.md`: Docker, the image with its digest and the one pull command, bwrap; what happens without each. `docs/PLAN.md`: the "Done when" of the overview, once the owner has seen it. ARCHITECTURE: the parts on approvals and sandboxes.
5. The image is a constant `{ name, digest }` in `runtimes/score/sandbox/image.ts`. **No pull from code**, at any time. A setting for another image isn't part of R3.
6. `history-reset.ts`: check that it ends Score runs with an open sandbox or card correctly; fix here if not, with its bug row.

## Tests
- **The one-gate check, static** (`scripts/tool-gate-static.test.mjs`; since the review of task 1 it also refuses handing `allow` on, and a `take` that may not run first): runners are created only in `buildScoreTools`; `allow` is imported by `gate.ts` alone; `createDockerSandbox`, `createLocalSandbox`, `pinnedRequest` and `mcp-client` have no caller besides those listed, each with a reason; nothing under `runtimes/score/` imports `node:child_process`, `node:net`, `node:http`, `node:https` or `node:dns` but the listed files. Plant a violation of each kind in a copy: the test fails for each.
- **Start-up, property:** a database left at a random moment of a turn with tools, then a start: order as above, nothing runs that wasn't running, no card is left open, everything unknown is called unknown.
- Fake mode with network, process and DNS functions that throw: the server starts and a whole turn with tools works.
- Extend R2's key search (13 #15) to every route and table of R3, with keys planted as MCP secret, in a file, in command output and in a web page.
- Routes: each write without pairing, without password where one is needed, with a wrong one, sent twice.
- **e2e**, fake mode (`e2e/score-tools*.spec.ts`; the card's look is 16's): a command runs in a chat; a dangerous one waits, "Approve" runs it once, "Don't" doesn't; a reload while it waits shows the card; Stop while it waits; a Score lead with two workers. One run at 390px.
- The full check gates this task (decision 181): server, contract, migrations.

## Live checks, by the lead with the owner present, never by a coder or a test
In this order; stop at the first failure. Results with times go to `docs/TASKLOG.md`.
1. The owner's OK, then the one pull of the image; its digest compared.
2. `SCORE_TEST_DOCKER=1`: the walls of 4 and the links of 5 in a real container; kill at the time limit; restart in the middle; the time per command. The "(unverified)" marks of design 7.3 are removed or corrected.
3. The real probe, then each wall taken away in a copy of the command line: the probe fails.
4. One Direct chat with a cheap model, own `SCORE_HOME` and ports (decision 189): a harmless command, a file edited, a page read after a card, a refused command, two calls in one step, a restart while a card waits, Stop in a long command. Spend at most what question 4 allows. The replies' bodies, cleaned by R2-3's script, become the recorded fixtures of 8.
5. The same chat with a second kind of provider, at least up to the first tool result.
6. A Score lead with one Score and one Codex worker, on a small made-up project.
The installed 3.x service, its home and its ports aren't touched.

## Invariants
13 #23 for tools (PROVEN (static check), with the throwing functions). 13 #15 and #17 for the whole of R3 (PROPERTY-TESTED). `R3-15a`: **every path to a tool goes through the gate** (PROVEN (static check)). `R3-15b`: no Score turn is admitted before clean-up and recovery have finished for its agent (PROPERTY-TESTED).

## Bugs that could come back
A process left over by a crash (`fixed-bugs-2` #61); `reset-history` leaving approvals, deliveries and runs alive (`fixed-bugs-3` #95, #98); a route without its guard (`server-contract.md`, the rows on routes).

## Out of scope
The screens (16), building an image, putting v2 into service.

**Done when** the "Done when" of the overview holds in fake mode and in live checks 1-6.

**Rules:** the block at the end of `RT.R3-0-overview.md`, word for word; the live checks are the lead's one exception, step by step with the owner's OK.
