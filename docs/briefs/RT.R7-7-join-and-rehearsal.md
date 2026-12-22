# RT.R7-7 - Join, the rehearsal on a copy, and the runbook

Read `RT.R7-0-overview.md` first. **Written by the lead. Size 2 h, without the owner's part. Review: full.** Starts after 2-6. Paths are under `apps/server/src/`.

## Part A: edits
1. `start-server*.ts`, `app-bridge.ts`: the copy source is made in one place and handed to `http/agent-engine.ts`; fake mode gets the made-up one. The composite port stays as it is.
2. `http/agent-engine.ts`: the two routes of task 1, `hermes-left`; paired browser, idempotency key, the password when the target can do more than before (as in R3-13).
3. R5-6's merged lists leave out `hiddenHermesWork`. A test: one job is never shown twice.
4. `domain/key-readers.ts`: no change; an agent that has moved leaves the list by its engine. Test it.
5. Static: `HermesSource` has one maker; `domain/hermes-copy/` imports only types and its source from `hermes/`.

**Join test** (`apps/server/test/hermes-copy/join.test.ts`): with the made-up source: preview, blocked by a job that is on, "off", move, a turn in the old room with the recap, a job turned on, back to Hermes, a second move. Then the full check (decision 181).

## Part B: the rehearsal, with the owner present
**A copy of Hermes' folder, without its secrets.** The owner runs the copy command, because it reads the owner's profiles; the lead shows it first:
```
rsync -a --no-links --exclude='.env*' --exclude='auth.json' --exclude='state.db*' --exclude='sessions/' \
  --exclude='logs/' --exclude='hermes-agent/' ~/.hermes/ <empty folder>/hermes-copy/
```
- The list of what to leave out is checked with the owner against the real folder's **names** (`ls`, by the owner) before it runs: other files with sign-ins may exist **(unverified)**. `config.yaml` can hold a key, too: the copy is `0700` and is deleted at the end.
- Score v2 with its own `SCORE_HOME`, journal, vault and ports (decision 189) and `SCORE_HERMES_HOME` on the copy. **No gateway is started on the copy** and no job can run there: it would answer the same messengers and fire the same jobs. Whether every read works without a gateway is **(unverified)**; what doesn't is written down.
- `state.db` is left out because it holds the chats of all sessions. So the number of outside sessions is "unknown" here; the real preview counts them. `kanban.db` comes along, because the tasks are in it.
- Then for each agent: the preview, read by the owner; the move; one turn with a cheap model; back; the second move.
- Before and after: a hash over the whole copy. It must be the same.
- What to measure: time per preview; texts, notes, skills, jobs, tasks: found, copied, left.

The rehearsal must end without an open question, or the real move doesn't start.

## Part C: the runbook, `docs/runbooks/RT.R7-move.md` (new, under 200 lines)
For the owner and the lead together. Each line: the command, why, how to see that it worked, **the command that undoes it**. The lead types nothing into `~/.hermes` without a yes to that line.

| Step | Command (exists in Hermes' source; tried in the rehearsal where possible) | Undone by |
|---|---|---|
| 0 Backup of Score's home, and a restore of it into an empty folder that starts | as `docs/SETUP.md` says | - |
| 0 Backup of Hermes' folder, by the owner, kept by the owner, with its secrets | the owner's choice of place | - |
| 1 The list: each agent, its new engine and model, or "retires" (question 3) | - | - |
| 2 Import the outside sessions that matter | the button in Score | - |
| 3 Per agent: pause its jobs | `hermes -p <id> cron pause <job>` | `hermes -p <id> cron resume <job>` |
| 4 Per agent: preview, move, a turn in an old chat, a turn in a room | Score | "Back to Hermes" |
| 5 Turn on the copied jobs, one at a time | Score | the switch |
| 6 Stop its gateway, when no messenger is used there | `hermes -p <id> gateway stop` | `hermes -p <id> gateway start` |
| 7 Next agent: at least one day later for the first two, then as the owner likes | | |

- **First** an agent with little to lose, last the one that leads.
- A retired agent: removed from the team in Score as today; its profile stays in Hermes.
- A page of "What can go wrong": a turn that needs a tool that is off now; a job that shows in both places; a model that answers differently; the first cards after the move, because nothing is allowed yet.
- The waiting time begins with the last move; its end is a date in `docs/TASKLOG.md`.

## Tests
The join test; the static checks; and: every command in the runbook with `<id>` matches the texts that 3 makes (one test over both, so that they don't drift apart).

## Invariants
`R7-7a`: the copied folder is the same before and after (noted from the rehearsal; R7-2a is its test). 13 #25 gets its final status.

## Bugs that could come back
Two servers on one home or one Hermes (design 11.4); a rehearsal that touched the real thing: `SCORE_HERMES_HOME` is printed by the server's start and compared aloud before the first click.

## Out of scope
Removing anything, changing Hermes' config, the move from 3.x (RT.M, done before).

**Done when** the rehearsal passed for every agent, the runbook has been read by the owner, and the owner said when to start.

**Rules:** the block at the end of `RT.R7-0-overview.md`, word for word; parts B and C are done by the owner and the lead together.
