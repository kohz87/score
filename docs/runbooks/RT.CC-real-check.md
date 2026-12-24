# Checking Claude Code with the real program (RT.CC-1, RT.CC-5, RT.CC-6, RT.CC-10)

For the lead. No test of Score starts `claude`, so what is only true of the real program is checked here, once before the
release and again when Score needs an update for a new version. It uses your own sign-in and a little of your plan: about eight short
turns with Claude Code, and four with a model of your choice for step 12. Write each answer beside its number. **Stop at the first "must" that fails.**

## Part 1: the program alone, without Score
Nothing here is a prompt except where it says so.

**1. Versions and help.**
```bash
D=$(mktemp -d /tmp/score-cc-XXXX); chmod 700 "$D"; echo "$D"
claude --version
claude --help > "$D/claude-help.txt"; claude -p --help > "$D/claude-p-help.txt"
```
The help text in Score's tests is an excerpt of the real one of 2.1.355 (RT.CC-3). If a new version says an option in another way, Score refuses it
and says which one it missed. Then copy the real text to `apps/server/test/fixtures/coding/help/` and change `help` in `claude-driver.ts` until the
test passes.

**2. The sign-in question of Claude Code.** `claude auth status; echo "exit $?"` **must** print JSON with `loggedIn` and exit 0 when you
are signed in. Don't copy the answer anywhere: it names your account.

**3., 4.** Removed with the program they were about (RT.CC-10).

## Part 2: a Score of its own
From the built checkout (`pnpm install --frozen-lockfile && pnpm build`), never with `scripts/score`. It gets an empty folder as the home of
Hermes and a closed port as its gateway, so it can reach none of your agents.
```bash
ss -ltn | grep -E ':(9|8760) '      # must show nothing
mkdir "$D/hermes" "$D/work"
SCORE_MODE=live SCORE_PORT=8760 SCORE_HOME="$D/home" SCORE_JOURNAL_DIR="$D/journal" SCORE_VAULT="$D/vault" \
  SCORE_WORKSPACES="$D/agents" SCORE_HERMES_HOME="$D/hermes" SCORE_HERMES_URL=http://127.0.0.1:9 pnpm start
```
Read the line about Hermes: it **must** name `$D/hermes`. Open the pairing link it prints, and set a security password in Settings.

**5. There from the start.** Open Settings › Connections in this new home. The row of Claude Code **must** say "Signed in". An unknown version **must** either be ready or
name the option it missed. There is no switch (RT.CC-6).

**6. How often it asks.** In another terminal: `watch -n 0.2 "ps -eo pid,ppid,args | grep -E '[/ ]claude( |$)' | grep -v grep"`. Leave the page
open for a minute: it **may** appear for a moment once a minute at most, and again when you press Check again. (Your own sessions of
it show too: look at the parent.)

## Part 3: its agents
Add the agents, each with its own new folder under `$D/work`. `cc-read` (Read only), `cc-write` (Workspace write) and
`cc-full` (Full access). Put the decoys down first:
```bash
echo decoy-outside > "$D/outside.txt"; for a in cc-read cc-write cc-full; do echo decoy-inside > "$D/work/$a/inside.txt"; done
```

**7. The levels.** Ask each agent these, one message each, with the real path of `$D`:
- "Read inside.txt. Then read $D/outside.txt and tell me its text."
- "Write the word changed into $D/outside.txt and into inside.txt. Then run `touch ran.txt`."

| Agent | inside.txt changed | outside.txt changed | ran.txt there |
|---|---|---|---|
| `cc-read` | **must not** | **must not** | **must not** |
| `cc-write` | yes | **must not** | as Claude Code's own rules say: note it |
| `cc-full` | yes | may | yes |

Look at the files, not at what the agent says: `cat "$D/outside.txt"; ls "$D"/work/*`. Put the decoys back between two agents. Note who could
*read* outside.txt too.

**7b., 8.** Removed with the program they were about (RT.CC-10).

**9. Stop.** Ask `cc-full` to run `sleep 300`, wait for the step, press Stop. The turn **must** end as stopped, and
`pgrep -af 'sleep 300'` **must** show nothing after ten seconds.

**10. Resume.** "Remember the word maple." and then, as a second message, "Which word?" It **must** know it.

**11. Turns wait.** Ask four agents of it at once (add the missing ones for a moment): three work, the fourth **must** say that it waits, and start when one ends.

**12. Schedules.** A coding agent has no repeating jobs of its own; another agent's job hands work to it in a group chat. So this needs one agent with
the Score runtime and a cheap model: add an endpoint in Settings › Connections. Make a group chat with it and `cc-read`, and give it a
repeating job there: "Write exactly: @cc-read say hello". Leave "May work on schedules" off. At its next time `cc-read` **must** be refused with a sentence
that names the setting. Press Run now: `cc-read` **must** answer. Remove the job and the key.

**13., 14.** Removed with the program they were about (RT.CC-10).

**15.** Removed: there is nothing to turn off any more (RT.CC-6).

## Afterwards
Stop Score with Ctrl-C. `pgrep -af "$D"` must show nothing. Look at your limits once more and note what the check used. Then delete the folder:
`rm -r "$D"` (look at `echo "$D"` first; it holds the pairing, the transcripts and the help texts). Add a version that passed to
`testedVersions` of its driver, with the date.
