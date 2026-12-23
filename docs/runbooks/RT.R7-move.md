# Moving the agents from Hermes to Score (RT.R7)

For the owner and the lead, together. The lead types nothing into `~/.hermes` without a yes to that line. `<id>` is the name of the
agent's profile in Hermes, `<job>` the id of a job there; the page "Move to Score" shows both filled in, with a button that copies them.
A test compares the Hermes commands here with the ones Score shows (`apps/server/test/hermes-copy/runbook.test.ts`).

Score writes nothing to Hermes. Whatever has to change there is a command in this file, and each has one that undoes it.

## Part 1: the rehearsal, on a copy
The real move doesn't start while this part leaves a question open.

**1. The copy.** The owner runs it, because it reads the owner's profiles. It takes a list of what comes along, so no sign-in does.
`<empty folder>` is new and empty; the copy can still hold a key in `config.yaml` or a skill, so only its owner may read it.
```bash
umask 077; C=<empty folder>/hermes-copy; mkdir "$C"; cd ~/.hermes
for p in . profiles/*; do for f in config.yaml profile.yaml SOUL.md AGENTS.md memories skills cron/jobs.json; do
  [ -e "$p/$f" ] && rsync -aR --no-links --exclude='.env*' "$p/$f" "$C/"; done; done
node -e "const s=require('node:sqlite');s.backup(new s.DatabaseSync(process.argv[1],{readOnly:true}),process.argv[2])" kanban.db "$C/kanban.db"
find "$C" -type f | sort | less      # names only: is there one that shouldn't be?
cp -a "$C" "$C-to-try"               # the second copy: only here are commands of Hermes tried
```

**2. The mark of the copy**, before Score has seen it:
```bash
cd "$C" && find . -type f -print0 | sort -z | xargs -0 sha256sum > ../before.txt && wc -l ../before.txt
```

**3. A Score of its own**, from the built `v2` checkout. Not with `scripts/score`, and no gateway is started on the copy: it would answer
the same messengers and run the same jobs. Port 9 is closed, so that no message can reach a real agent.
```bash
R=<empty folder>/score; mkdir "$R"; ss -ltn | grep -E ':(9|8760) ' ; # must show nothing
SCORE_MODE=live SCORE_PORT=8760 SCORE_HOME="$R/home" SCORE_JOURNAL_DIR="$R/journal" SCORE_VAULT="$R/vault" \
  SCORE_WORKSPACES="$R/agents" SCORE_HERMES_HOME="$C" SCORE_HERMES_URL=http://127.0.0.1:9 pnpm start
```
**Read its line aloud before the first click:** `Hermes: folder …/hermes-copy, gateway http://127.0.0.1:9`. Anything else: stop it with
Ctrl-C. Then `ls "$R/home/hermes-keys"` must show nothing or say that there is no such folder.

**4. Each agent**, with a clock beside it: time per preview, and for texts, notes, skills, jobs and tasks how many were found, copied and left.
1. The agent's page, "Move to Score": the owner reads the preview.
2. Move it. One turn with a cheap model.
3. Back to Hermes, with the security password. **Write nothing to an agent that is on Hermes.**
4. Move it a second time: no job and no task may be there twice.

One agent: "Leave in Hermes", then take it back in Settings › Connections.

What is different here and isn't a fault: the number of sessions from outside is unknown (`state.db` stays behind), and the kind of sign-in can
be "other". Whether every part can be read without a gateway isn't known: write down each that can't.

**5. The mark again.** Stop Score first (Ctrl-C).
```bash
cd "$C" && find . -type f -print0 | sort -z | xargs -0 sha256sum | diff ../before.txt - && echo same
```
It must say `same`. Otherwise it names the files, and the real move waits until each is explained. Reading makes the `hermes` program run
on the copy too; a file that only that program made is still a line to explain. The result is noted at R7-7a.

**6. The commands of Hermes**, on the second copy and never on the first. A job that is on is needed; `cron list` shows its id.
```bash
export HERMES_HOME="$C-to-try"
hermes -p <id> cron pause <job>
hermes -p <id> cron resume <job>
unset HERMES_HOME
```
After each, `enabled` of the job in `cron/jobs.json` of the second copy has changed. `gateway stop` and `gateway start` are **not** tried:
Hermes looks for one gateway per computer, and one started or stopped for a copy could be the real one.

**7. The end.** Look at what is in `<empty folder>`, then the owner deletes it: the copy can hold keys.

## Part 2: the move
**First** an agent with little to lose, last the one that leads. One at a time.

### 0. Before the first one
| What | How | It worked when | Undone by |
|---|---|---|---|
| Pause the team | "Pause everyone" on the Team page | nothing runs any more | "Resume everyone" |
| Stop Score | `scripts/score stop` | `scripts/score status` says so | `scripts/score start` |
| Back up its home, **only now** | `cp -a "$SCORE_HOME" <backup>` | `score.db` is in `<backup>` | - |
| Try the backup | in a folder of its own, see below | the test server lists the team | delete that folder |
| Back up Hermes' folder with its secrets | the owner, in a place of the owner's choice | the owner says so | - |
| Start Score, let the team go on | `scripts/score start`, "Resume everyone" | its line names the **real** folder and gateway | - |

A backup counts only once it has started somewhere else. With nothing of Hermes in reach:
```bash
T=<empty folder>/restored; mkdir -p "$T"
SCORE_HOME="$T/home" SCORE_JOURNAL_DIR="$T/journal" scripts/score restore <backup>
mkdir "$T/no-hermes"; SCORE_MODE=live SCORE_PORT=8760 SCORE_HOME="$T/home" SCORE_JOURNAL_DIR="$T/journal" SCORE_VAULT="$T/vault" \
  SCORE_HERMES_HOME="$T/no-hermes" SCORE_HERMES_URL=http://127.0.0.1:9 pnpm start
```
It holds all agent work after a restore. That is meant so: look at the chats and the team, then stop it.

### 1. The list
Each agent, and beside it: Score or Codex, its model, or "Leave in Hermes". The owner decides; nothing below starts without the list.

An agent that is retired is **left in Hermes**. "Remove agent" isn't used for it: that deletes its profile. Its jobs and its gateway go on in
Hermes, and Score neither shows nor starts it. Undone in Settings › Connections.

### 2. Sessions from outside
Those that matter are imported with the button in Score while the agent is still on Hermes. Afterwards they are only in Hermes.

### 3. Each agent
| # | What | How | It worked when | Undone by |
|---|---|---|---|---|
| 1 | Pause its jobs, one by one | `hermes -p <id> cron pause <job>` | the page no longer names the job | `hermes -p <id> cron resume <job>` |
| 1b | Hold its tasks that are ready to start | `hermes -p default kanban --board <board> schedule <task>` | the page no longer names the task | `hermes -p default kanban --board <board> unblock <task>` |
| 2 | Look | the agent's page, "Move to Score" | nothing is in the way, and the owner has read what stays behind | - |
| 3 | Move | "Move" | the page says Score, or Codex | "Back to Hermes" on the same page, with the security password; then the commands it shows |
| 4 | A turn in an old chat | ask what was said last | it knows, from the recap | - |
| 5 | A turn in a room | mention it | it answers there | - |
| 6 | Turn on its jobs in Score, one at a time | the switch in Repeating jobs | the next time is right; Settings › Connections names no job that is on twice | the switch |
| 7 | Stop its gateway, if no messenger is used there | `hermes -p <id> gateway stop` | the messenger gets no answer, and the agent still answers in Score | `hermes -p <id> gateway start` |

**`default` is different.** Its gateway can be the one of all agents, also of those that were left in Hermes. Step 7 is done for it only after
every other agent has moved or was left there. Score shows the command with the last one.

**The next agent** comes a day later at the earliest for the first two, then as the owner likes.

### 4. After the last one
Settings › Connections: nobody "on Hermes", no job on twice, nothing that couldn't be read. The waiting time of 14 days begins with the last
move; the page shows its end. That date goes into `docs/TASKLOG.md`. Until then nothing of Hermes is removed.

## What can go wrong
| What you see | Why | What to do |
|---|---|---|
| "Something changed in Hermes since you looked" | a job, a note or a task is another one by now | look again; nothing was moved |
| A turn says that a tool is off | rights aren't copied: Docker, no network, no connectors | turn it on on the agent's page, if the owner wants it |
| Many cards after the move | nothing is allowed yet | answer them; "always" is remembered |
| "On in Hermes and in Score, so each would run twice" | it was turned on in Score and is still on in Hermes | step 1, or its switch in Score |
| A task is done twice | one that waited for another became ready in Hermes after the move, while a gateway is on | hold it in Hermes, or step 7 right after the move |
| It answers differently | another model, or another way of being told its texts | compare the texts on its page; choose the model again |
| It doesn't know what was said | the recap is short | ask it to read the chat; or "Back to Hermes" |
| "Back to Hermes" names turns, texts, jobs and open tasks | Hermes doesn't know what happened since the move | read them first; the chats stay in Score, and a second move offers the texts again. An open task stays in Score with the agent named beside it: finish or cancel it there **before** its `unblock` is typed, or it is done twice |
| The line at the start names another folder or gateway | `SCORE_HERMES_HOME` or `SCORE_HERMES_URL` is set wrong | stop Score before anything is clicked |
| Two servers on one home or one Hermes | the rehearsal's was still on | stop the rehearsal's; it has port 8760 |
