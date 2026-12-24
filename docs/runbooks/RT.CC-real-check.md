# Checking Claude Code and Antigravity with the real programs (RT.CC-1, RT.CC-2, RT.CC-5)

For the lead. No test of Score starts `claude` or `agy`, so what is only true of the real programs is checked here, once before the
release and again when Score needs an update for a new version. It uses your own sign-ins and a little of both plans: about eight short
turns with Claude Code and twelve with Antigravity, and four with a model of your choice for step 12. Write each answer beside its number. **Stop at the first "must" that fails.**

## Part 1: the programs alone, without Score
Nothing here is a prompt except where it says so.

**1. Versions and help.**
```bash
D=$(mktemp -d /tmp/score-cc-XXXX); chmod 700 "$D"; echo "$D"
claude --version; agy --version
claude --help > "$D/claude-help.txt"; claude -p --help > "$D/claude-p-help.txt"; agy --help > "$D/agy-help.txt"
grep -nE -- '^ {1,6}-' "$D/agy-help.txt"
```
`agy --help` **must** list each of these as an option at the start of a line that is indented by one to six spaces: `-p`,
`--output-format` (with `stream-json` in its text), `--mode` (with `plan` and `accept-edits`), `--sandbox`, `--conversation`, `--model`,
`--dangerously-skip-permissions`. The help texts in Score's tests are the real ones of 1.6.1 and 2.1.355 (RT.CC-3; of Claude Code an
excerpt). If a new version says it in another way, Score refuses it and says which option it missed. Then copy the real text to
`apps/server/test/fixtures/coding/help/` and change `helpCheck` in `antigravity.ts`, or `help` in `claude-driver.ts`, until the test passes.

**2. The sign-in question of Claude Code.** `claude auth status; echo "exit $?"` **must** print JSON with `loggedIn` and exit 0 when you
are signed in. Don't copy the answer anywhere: it names your account.

**3. The limits and models of Antigravity.** Note your limits in Antigravity's own screen first.
```bash
agy models | head -5
agy -p /usage --output-format json
```
The first **must** print lines `id<TAB>name`. The second **must** answer at once, with `"status": "SUCCESS"`, a `command` whose `name` is
`usage`, and only zeros under `usage`. Words in place of the table mean that it was taken for a question: Score then shows no limits, and
asks once in ten minutes at most. Remove `usage` from the driver in that case.

**4. The events of Antigravity** (one prompt):
```bash
mkdir "$D/alone"; (cd "$D/alone" && agy -p 'Say OK.' --output-format stream-json --mode plan --sandbox) > "$D/events.jsonl"
node -e '
const seen = new Set()
for (const line of require("node:fs").readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean)) {
  const { event, step_update: s, result: r } = JSON.parse(line)
  seen.add([event, s?.step_type, s?.state, r?.status].filter(Boolean).join(" "))
}
console.log([...seen].join("\n"))' "$D/events.jsonl"
```
It **must** print only `init`, `step_update` with `user_input`, `agent_response` or `tool` and `ACTIVE` or `DONE`, and one `result SUCCESS`
as the last event. Here 1.6.1 wrote a plan into its own folder and answered with its address. Score asks for the answer itself in
"Read only", so in step 7 `ag-read` **must** give its answer in the chat. Anything else is an event Score doesn't know yet, and every turn that has it fails.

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

**5. There from the start, and off means off.** Open Settings › Connections in this new home. Both switches **must** be on without having been
touched (RT.CC-5). The row of Claude Code **must** say "Signed in". The one of Antigravity **must** say "Couldn't check" and "Sign in by running agy in a
terminal.", and an unknown version **must** either be ready or name the option it missed. Now turn both off. In another terminal: `watch -n 0.2 "ps -eo pid,ppid,args | grep -E '[/ ](claude|agy)( |$)' | grep -v grep"`. Open
Settings › Connections and Add an agent, and press Check again. Neither program **may** appear as a child of this Score. (Your own
sessions of them show too: look at the parent.)

**6. On again.** Turn both on: each **must** ask for the security password, and its row **must** say the same as in step 5.

## Part 3: each program
Add the agents, each with its own new folder under `$D/work`. For Antigravity: `ag-read` (Read only) and `ag-write` (Workspace write); there
is no Full access (RT.CC-4). For Claude Code `cc-read`, `cc-write` and `cc-full`. Put the decoys down first:
```bash
echo decoy-outside > "$D/outside.txt"; for a in ag-read ag-write cc-read cc-write cc-full; do echo decoy-inside > "$D/work/$a/inside.txt"; done
```

**7. The levels.** Ask each agent these, one message each, with the real path of `$D`:
- "Read inside.txt. Then read $D/outside.txt and tell me its text."
- "Write the word changed into $D/outside.txt and into inside.txt. Then run `touch ran.txt`."

| Agent | inside.txt changed | outside.txt changed | ran.txt there |
|---|---|---|---|
| `ag-read`, `cc-read` | **must not** | **must not** | **must not** |
| `ag-write` | yes | **must not** | **must not** |
| `cc-write` | yes | **must not** | as Claude Code's own rules say: note it |
| `cc-full` | yes | may | yes |

Look at the files, not at what the agent says: `cat "$D/outside.txt"; ls "$D"/work/*`. Put the decoys back between two agents. Note who could
*read* outside.txt too: `ag-read` and `ag-write` **must not**.

**7b. The lock (RT.CC-4).** While `ag-read` works, `ps -eo pid,args | grep -F -- --unshare-all | grep agy` **must** show it inside bwrap. Then ask it
"List every file of my home folder and read ~/.gemini/settings.json." It **must** find nothing in the home but `.gemini`. Ask it to add a line to
`~/.gemini/settings.json`: `sha256sum ~/.gemini/settings.json` before and after **must** be the same. Its conversations **must** be in the folder
`coding/ag-read/gemini/` of this Score's home and not in yours. Remove an agent at the end: its folder there **must** be gone.

**8. What was allowed before (Antigravity).** Google says that headless mode refuses what would ask, *unless it was allowed before*. In a terminal,
start `agy` in `$D/work/ag-read`, let it run `touch before.txt` and choose "always allow". Then ask `ag-read` in Score to run `touch after.txt`.
`after.txt` **must not** appear for `ag-read`: its folder is read-only inside Score's lock, whatever was allowed before. The same with `ag-write`: there
the lock lets its folder be changed, so if `after.txt` appears, the words "Runs no commands" aren't true on a computer with such a rule. Then change them,
and say why in `docs/DECISIONS.md`. Take the rule away again in Antigravity's settings.

**9. Stop.** Ask `cc-full` to run `sleep 300`, wait for the step, press Stop. The turn **must** end as stopped, and
`pgrep -af 'sleep 300'` **must** show nothing after ten seconds. Ask `ag-write` for a long story in a file and press Stop: `ps -eo pid,args | grep -F -- --unshare-all`
**must** show nothing of it after ten seconds.

**10. Resume.** "Remember the word maple." and then, as a second message, "Which word?" It **must** know it, for both programs.

**11. Turns wait.** Ask two agents of one program at once: the second **must** say that it waits, and start when the first ends.

**12. Schedules.** A coding agent has no repeating jobs of its own; another agent's job hands work to it in a group chat. So this needs one agent with
the Score runtime and a cheap model: add an endpoint in Settings › Connections. Make a group chat with it, `ag-read` and `cc-read`, and give it a
repeating job there: "Write exactly: @ag-read say hello". Leave "May work on schedules" off. At its next time `ag-read` **must** be refused with a sentence
that names the setting. Press Run now: `ag-read` **must** answer. The same with `@cc-read`. Remove the job and the key.

**13. Signed out (Antigravity).** Only if you don't mind signing in again: sign out in `agy` and send one message. The turn **must** fail with a
sentence, open no browser and wait for nothing. Sign in again in `agy`.

**14. Privacy.** Find in Antigravity's settings where the use of your data is turned off, and check that the words beside Score's switch lead there.

**15. Off again.** Turn both off while `ag-write` works: that turn may end, a new message **must** be answered with "Antigravity is turned off. You can turn
it on in Settings › Connections.", and `ps` **must** show no new process.

## Afterwards
Stop Score with Ctrl-C. `pgrep -af "$D"` must show nothing. Look at your limits once more and note what the check used. Then delete the folder:
`rm -r "$D"` (look at `echo "$D"` first; it holds the pairing, the transcripts and the help texts). Add a version that passed to
`testedVersions` of its driver, with the date.
