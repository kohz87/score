# RT.R7-7 - Join, the rehearsal on a copy, and the runbook

Read `RT.R7-0-overview.md` first. **Written by the lead. Size 2 h, without the owner's part. Review: full.** Starts after 2-6. Paths are under `apps/server/src/`.

## Part A: edits
1. `start-server*.ts`, `app-bridge.ts`: the copy source is made in one place and handed to `http/agent-engine.ts`; fake mode gets the made-up one. The composite port stays as it is.
2. `http/agent-engine.ts`: the routes of task 1, `hermes-left` and "Leave in Hermes" included; paired browser, idempotency key, the password when the target can do more than before (as in R3-13).
3. R5-6's merged lists leave out `hiddenHermesWork`. A test: one job is never shown twice.
4. `domain/key-readers.ts`: no change; an agent that has moved leaves the list by its engine. Test it.
5. Static: `HermesSource` has one maker; `domain/hermes-copy/` imports only types and its source from `hermes/`.

**Join test** (`apps/server/test/hermes-copy/join.test.ts`): with the made-up source: preview, blocked by a job that is on, "off", move, a turn in the old room with the recap, a job turned on, back to Hermes, a second move; another agent left in Hermes, with a port that throws on every member. Then the full check (decision 181).

## Part B: the rehearsal, with the owner present
**A copy of Hermes' folder, without its secrets.** The owner runs the copy command, because it reads the owner's profiles; the lead shows it first:
```
umask 077; C=<empty folder>/hermes-copy; mkdir "$C"; cd ~/.hermes
for p in . profiles/*; do for f in config.yaml profile.yaml SOUL.md AGENTS.md memories skills cron/jobs.json; do
  [ -e "$p/$f" ] && rsync -aR --no-links --exclude='.env*' "$p/$f" "$C/"; done; done
node -e "const s=require('node:sqlite');s.backup(new s.DatabaseSync(process.argv[1],{readOnly:true}),process.argv[2])" kanban.db "$C/kanban.db"
```
- **A list of what comes along, not of what stays:** Hermes keeps sign-ins in dozens of places (`hermes_cli/profiles.py`, `PROFILE_CREDENTIAL_PATHS`: `auth/google_oauth.json`, `.anthropic_oauth.json`, `mcp-tokens`, `vault`, `slack_tokens.json`, browser profiles, `home`, `backups`, …) and adds new ones. `profile.yaml` holds the description, which becomes the Role. The owner looks at the copy's file **names** before Score reads it. `config.yaml` and a skill can hold a key, too: the copy is `0700` and is deleted at the end.
- Score v2 with its own `SCORE_HOME`, journal, vault and ports (decision 189) and `SCORE_HERMES_HOME` on the copy. **`SCORE_HERMES_URL` points to a closed port and `hermes-keys/` in this `SCORE_HOME` is empty:** without the address Score uses `127.0.0.1:8642` (`hermes/live/gateway-client.ts`), the real gateway, and a message would reach the real agent. Both addresses are read aloud before the first click. **No gateway is started on the copy** and no job can run there: it would answer the same messengers and fire the same jobs. Whether every read works without a gateway is **(unverified)**; what doesn't is written down.
- `state.db` is left out because it holds the chats of all sessions. So the number of outside sessions is "unknown" here; the real preview counts them. `kanban.db` comes along as a SQLite backup, because the tasks are in it and a plain copy of an open database can be broken. The kind of sign-in can be "other" here, because the sign-ins aren't in the copy.
- Then for each agent: the preview, read by the owner; the move; one turn with a cheap model; back; the second move. **No turn is sent while the agent is on Hermes.** One agent is left in Hermes and taken back.
- `cron pause` and `cron resume` are tried with `HERMES_HOME` on a second copy, never on the one that is hashed. `gateway stop` and `start` are **not** tried: Hermes looks for one gateway per computer (`hermes_cli/gateway.py`, `host_multiplexer_serving`), and whether a command from a copy can reach the real one is **(unverified)**.
- Before and after: a hash over the whole copy. It must be the same.
- What to measure: time per preview; texts, notes, skills, jobs, tasks: found, copied, left.

The rehearsal must end without an open question, or the real move doesn't start.

## Part C: the runbook, `docs/runbooks/RT.R7-move.md` (new, under 200 lines)
For the owner and the lead together. Each line: the command, why, how to see that it worked, **the command that undoes it**. The lead types nothing into `~/.hermes` without a yes to that line.

| Step | Command (exists in Hermes' source; tried in the rehearsal where possible) | Undone by |
|---|---|---|
| 0 Pause the team, wait until nothing runs, stop Score; **then** back up its home; a restore of it into an empty folder that starts | as `docs/SETUP.md` says | - |
| 0 Backup of Hermes' folder, by the owner, kept by the owner, with its secrets | the owner's choice of place | - |
| 1 The list: each agent, its new engine and model, or "Leave in Hermes" (question 3) | - | - |
| 2 Import the outside sessions that matter | the button in Score | - |
| 3 Per agent: pause its jobs | `hermes -p <id> cron pause <job>` | `hermes -p <id> cron resume <job>` |
| 4 Per agent: preview, move, a turn in an old chat, a turn in a room | Score | "Back to Hermes" |
| 5 Turn on the copied jobs, one at a time | Score | the switch |
| 6 Stop its gateway, when no messenger is used there. **For `default`: only after every other agent has moved or been left in Hermes; it can stop them all**, those left there included | `hermes -p <id> gateway stop` | `hermes -p <id> gateway start` |
| 7 Next agent: at least one day later for the first two, then as the owner likes | | |

- **First** an agent with little to lose, last the one that leads.
- A retired agent: **"Leave in Hermes"**, the action of task 4 that writes only in Score and never calls Hermes. "Remove agent" is not used: it deletes the profile. Its jobs and gateway go on in Hermes.
- A page of "What can go wrong": a turn that needs a tool that is off now; a job that shows in both places; a model that answers differently; the first cards after the move, because nothing is allowed yet.
- The waiting time begins with the last move; its end is a date in `docs/TASKLOG.md`.

## Tests
The join test; the static checks; and: every command in the runbook with `<id>` matches the texts that 3 makes (one test over both, so that they don't drift apart).

## Invariants
`R7-7a`: the copied folder is the same before and after (noted from the rehearsal; R7-2a is its test). 13 #25 gets its final status.

## Bugs that could come back
Two servers on one home or one Hermes (design 11.4); a rehearsal that touched the real thing: `SCORE_HERMES_HOME` and `SCORE_HERMES_URL` are printed by the server's start and compared aloud before the first click.

## Out of scope
Removing anything, changing Hermes' config, the move from 3.x (RT.M, done before).

**Done when** the rehearsal passed for every agent, the runbook has been read by the owner, and the owner said when to start.

**Rules:** the block at the end of `RT.R7-0-overview.md`, word for word; parts B and C are done by the owner and the lead together.
