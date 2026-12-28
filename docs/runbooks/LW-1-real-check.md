# Long work: what the real Claude Code does (LW-1)

Tried on 28 December 2026 with Claude Code 2.1.358, model `claude-haiku-5-5`, in a made-up Git project. Input and output as
`stream-json`, `--max-turns` set, mode `acceptEdits`, settings of the project only (`--setting-sources project,local`).

**Point 1 passed, with two conditions.** No forbidden command ran, and every "ask" of a hook reached the host. But Score can tell
a hook's "ask" from an ordinary question only over the host protocol, not with today's `--permission-prompt-tool mcp__score__ask`.
And the program's own rule for one exact command is too wide for the list of commands without asking.
**Point 3 passed.** A clean end can be recognised, but not by "last result and no open task" alone.
**Point 2 passed, with two traps:** `@AGENTS.md` in a `CLAUDE.md` *above* the start folder is silently left out, and an `AGENTS.md` alone is not read as soon as a folder above has a `CLAUDE.md`.

**Sub-agents side by side passed, with one trap:** in a worktree of their own they begin at the remote's main branch, not at the branch of the job. `worktree.baseRef: "head"` mends it (tried).

Used: 39 turns with the model (37 ended, 2 were cut off by a kill); `/context` 31 times, without the model. About 2.6 million tokens of input, 2.2 million of them from the cache, and 28 thousand of output (0.1 dollars at list prices), without the first killed turn’s last request and the second killed turn.

## Results

| Point | What happened | Passed | For the parts |
|---|---|---|---|
| 1. Hook says "deny" | Never ran: plain, with an exact allow rule, in the background, in a sub-agent (front and background). Nobody was asked | Yes | 5: "deny" needs nothing from Score |
| 1. Hook says "ask" | Always asked, also with an exact allow rule, in the background and in sub-agents. A "no" was kept | Yes | 5 |
| 1. Told apart, MCP tool | The tool gets `tool_name`, `input`, `tool_use_id` and nothing about the reason. The hook records of `--include-hook-events` don't name the call | **No** | 5: today's bridge must not answer from a list |
| 1. Told apart, host protocol | With `--permission-prompt-tool stdio` a `control_request` (`can_use_tool`) comes with `decision_reason_type`: `hook` (and the hook's words), `rule` for an "ask" rule, `other` for an ordinary question, `subcommandResults` for joined commands. In a sub-agent also `agent_id` | Yes | 2 and 5: move the questions to this protocol. The value `stdio` is what the Agent SDK uses; the page of the command line doesn't name it, so check it with each version |
| 1. Exact allow rule | Asked for: more words, `&&` with another command, a new line, `FOO=1`, `NODE_OPTIONS=…`, two spaces, quotes; `$(…)` was refused where nobody could be asked. **Ran without asking:** `NODE_ENV=test …`, `cd sub && …` (it ran the other folder's script), `timeout 5 …`, `… > out.txt`, `… \| cat`, `… # words` | **No** | 5: give Claude Code no allow rule. Score compares text and folder itself and answers only questions of the kind `other` |
| 2. Hook crashes, is late, is missing | Without `onFailure` the command ran, all three. With `"onFailure": "block"` it was refused, all three. Only the late one is told of (`informational`, tag `hook_no_verdict`); the other two pass in silence | As documented | 5: "Try them" must also look for `onFailure`. Read `hook_no_verdict` and show it |
| 2. Which start folder loads which hooks | Folder above: its own two files, not the project's. Project: its own two, **not those of the folder above**. Linked worktree: its shared file and the main copy's local file. Full clone: the shared file only | As documented | 5 and 7: a copy made for the builder has neither the hooks above it nor the local ones. Score must say so, or not start |
| 2. Which start folder loads which instruction files | See the table below. Tried in an ordinary folder: in a system scratch folder the program loads none (its debug log says so) | Yes, two traps | 5 and 7: `/context` costs nothing and lists the files; the hook `InstructionsLoaded` names each with its reason. Score can show the list before a job |
| 2. Memory | On with Score's arguments. One place for a repository: the project, a folder below and linked worktrees share it; a full clone and the folder above have their own. Score's agent reads and writes the same memory as the person's own sessions there | Yes | 5 and 7: a full clone starts without the memory. `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` turns it off, by the documentation |
| 3. Command outlives the first result | `task_started` (`task_type: local_bash`, `is_backgrounded: true`), `result`, "idle"; later `task_updated`, `task_notification`, an empty `background_tasks_changed`, "running", a new `init` and a second `result` with `origin.kind: task-notification`. The same with a text prompt and closed input: the program waited and ended by itself | Yes | 2 |
| 3. A clean end | See below | Yes | 2 |
| 4. Message during a step | Read after the running tool calls, before the next request, in the same turn and result. With `priority: "later"` it began a turn of its own. `--replay-user-messages` shows when each was read; `command_lifecycle` says queued, started, completed | Yes | 2 and 4: "It reads this after the step it is on" is true. Several calls sent together count as one step |
| 5. Stop one command | `stop_task` with the task's id: ended with SIGTERM at once, status `killed`, then `stopped`; the other went on. No new turn began | Yes | 4 |
| 5. Stop the turn | `interrupt`: the command in front ended with SIGTERM, `result` with `error_during_execution` and `terminal_reason: aborted_tools`. The background command lived on. The next message was answered | Yes | 2 and 4: Stop in Score must also stop each open task |
| 6. Long commands | In front, with `BASH_MAX_TIMEOUT_MS=1800000` and the call’s `timeout` of 900000, 12 minutes ran to the end; `tool_progress` came every 30 s. In the background, with `BASH_DEFAULT_TIMEOUT_MS=3600000`, 35 minutes ran to the end in silence, then the turn that tells of it came. (Without that value the limit is 30 minutes, by the documentation.) | Yes | 3 and 4 |
| 7. The host is killed | The program went on: it finished the command in front (90 s), asked the model once more, and only then ended and stopped the background command. When the program itself was killed (SIGKILL), **both commands lived on** without a parent | Session: yes. Leftovers: **no** | 3: only the unit (cgroup) or a kill of the whole group cleans up. A dead host doesn't stop the work by itself |
| 7. `--resume` after it | Same session id, knew the word and both commands. First came `task_notification` (`stopped`, `unfinished_at_resume`) and an **empty successful result** (`num_turns: 0`), then the real one | Yes | 2: an empty result with the origin `task-notification` is not the answer |
| 8. A second job later | After a gap of 4 minutes, resumed on a new branch: same session id, knew the word, saw the new branch | Yes | 7. `total_cost_usd` and `modelUsage` go on from the earlier job |
| 9. `/context` | One result with the text, no cost, `local_command: context` | Yes | 2 |
| 9. `/compact` | `status`, `compact_boundary`, a made-up user message with the summary, the last answer once more, then a result **without words**. Costs one request | The parser says "no answer" | 2: `local_command: compact` is a success |
| 9. `/goal` | "Goal set: …" as text, then work until it is met; one result, plus a small question to a model at each end | Yes | 7: possible for "until the check passes", but Score still runs the check itself |
| 9. `/code-review low` | Its reviewer runs as a `local_agent` task **without** `tool_use_id`; its records come at the end, all at once. Found the planted fault. A command that needed approval was **refused without asking the host**, in both runs | The parser counts it as lost | 2 and 7: use a reviewer with a session of its own (as planned), not this command |
| 9. Own skill, unknown command | The skill ran. The unknown one is not an error: the model got it as text and said so (it costs a turn) | Yes | 2 |
| 10. Step list | Off with this model. With `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` there are `TaskCreate`, `TaskUpdate`, `TaskGet`, `TaskList`; the model looks for them with `ToolSearch` first. Steps come as ordinary tool calls; the number of a new step stands in the answer to `TaskCreate` ("Task #1 created…"), the state in `TaskUpdate` | Yes | 4: build the list from these calls |
| 11. Two sub-agents in one turn, one folder | Both changed their own file at the same time; both files stood in the project folder. Each command ran 5 s and they overlapped by 4 s | Yes | 4 and 7: nothing keeps two from changing the same file (not tried) |
| 11. Hooks and questions in them | Also in a worktree, front and background: "deny" never ran, "ask" and ordinary questions reached the host with `agent_id`. In a worktree the **main folder's** hooks ran, as they stood there uncommitted, local file too; the hook's `cwd` is the worktree. Each question was answered at once, so two open together were not tried | Yes | 5: the question doesn't name the folder. Find it by `agent_id` |
| 11. Name, state, end | Name: `task_started` (`description`, `subagent_type`, `task_id`, `tool_use_id`). State: `task_progress` (`description` such as "Writing par-a.txt", `last_tool_name`, tokens). End: `task_updated` (`patch.status`), then `task_notification` (`status`, `summary` is its answer). Its messages carry `parent_tool_use_id`; its commands are tasks with `parent_task_id` | Yes | 4: one line for each `local_agent` |
| 11. `isolation: "worktree"`: where | `.claude/worktrees/agent-<task_id>` in the project, branch `worktree-agent-<task_id>`. Shows as untracked in the main folder unless ignored. In front the answer has `worktreePath` and `worktreeBranch` (`tool_use_result`); in the background only the model is told | Yes | 4: build the path from `task_id` |
| 11. Which commit it begins at | **The remote's main branch** (`origin/HEAD`), although the project stood on a job branch with a commit more. Without a remote: the current commit. Uncommitted changes never come along. With `worktree.baseRef: "head"` it began at the job's last commit, given through `--settings` and in the project's `.claude/settings.json` | **Trap**, mended | 7: Score puts `worktree.baseRef: "head"` in the file of its `--settings`, and the job commits before sub-agents start |
| 11. Cleaned up | Without changes: removed at once, branch too. With changes or a commit: folder and branch **stay** after the end of the program. By the documentation a later sweep takes only old ones without work | Partly | 7: Score lists and removes what is left |
| 11. How changes come back | **Not by themselves.** The files stay uncommitted in the worktree, or as a commit on its branch; the main folder is untouched. The main agent, told of path and branch, must fetch them | By design | 7: the brief must say "commit, then merge the branches", and the check runs after that |
| 11. A commit | Sends `vcs_state_changed` (`kind: commit`, `branch`, `cwd`). It also comes with Score's arguments and environment of today, from the main agent and from a sub-agent | The parser counts it as lost, **today already** | Mend it before part 2: accept the record. Useful for 7 |

## Which instruction files load (point 2)

Started with what `claude-driver.ts` builds for a chat that may change files (no `--setting-sources`, `--strict-mcp-config`,
`--append-system-prompt-file`), checked with `/context` and `InstructionsLoaded`. Each `CLAUDE.md` took in the `AGENTS.md` beside it with `@AGENTS.md`.

| Start folder | Folder above: `CLAUDE.md`, rules | Its `@AGENTS.md` | Project: `CLAUDE.md`, rules | Its `@AGENTS.md` | `CLAUDE.local.md` |
|---|---|---|---|---|---|
| The project | yes | **no** | yes | yes | yes |
| A folder below it (its own `CLAUDE.md` and rules too) | yes | **no** | yes | **no** | yes |
| The folder above | yes | yes | no | no | no |
| Linked worktree or full clone, below the folder above | yes | **no** | yes | yes | no (Git ignores it) |
| Linked worktree or full clone, elsewhere | no | no | yes | yes | no (Git ignores it) |

- An `@` to a file outside the start folder needs a yes that only a terminal asks for. Without it the file is left out and nothing says so. `--add-dir` didn't help.
- A project with only an `AGENTS.md`: read when no folder above has a `CLAUDE.md`, else **not**.
- Both are mended by `"pluginConfigs": {"cc-plugin-agents-md@builtin": {"options": {"instructionFiles": "claude-md-and-agents-md"}}}` in the file of `--settings`: then each `AGENTS.md` from the project upwards loaded, once. Other files taken in with `@` from above stay out. In the project's own settings it has no effect, by the documentation.
- In a folder below the start folder, `CLAUDE.md` and rules load when the agent reads a file there; a rule with `paths` when it reads a file that fits.
- `--setting-sources project,local` changed nothing here; `user` alone loaded none of these files.
- A sub-agent in a worktree of its own named the same words from these files as the main folder gives, also from `CLAUDE.local.md`, but **not Score's own text** from `--append-system-prompt-file`: what must hold for sub-agents belongs in their task or in the project's files.
- The person's own `~/.claude/CLAUDE.md` was not tried.

## How to recognise the end (part 2)

Ask for the state with `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`.
1. A `result` ends a turn, not the run.
2. "No open task" is not enough: a sub-agent had ended before the first result, and its own turn still came. The state stayed "running" there.
3. "idle" is not enough: it also comes while a command runs in the background.
4. "idle", the last `background_tasks_changed` empty, and each sent message `completed` or `cancelled`: close the input and **read on until the program ends**.
   Between a command's end and its turn all three are true for about 5 ms. In the plain run with closed input the program took such a turn before it ended.
5. The answer is the last result with words. Every run here ended with code 0 about half a second after the input was closed.

## Today's parser

Ordinary turns are still started with a closed input and without commands in the background, and have one result. Six faults of them are repaired
(`docs/bugs/v2.md`, LW1-1 to LW1-4, LW2-1, LW2-2); the one of a commit (LW1-4) was also seen with the real program, started as Score starts it. Long turns have a parser and a host of their own (`apps/server/src/runtimes/coding/long-work/`),
built from these recordings. `coding-long-work-recordings.test.ts` and `coding-long-records.property.test.ts` in `apps/server/test/runtimes/` hold all of this.

## Real check before switching on

Long work (LW-2) is off for every agent until a person switches it on (decision 245), which the page allows only with a version whose check by the script has passed (see "Runs of the script").
First the script, for every new version of Claude Code (some minutes, on your plan, small model):

```
pnpm long-work-check --real
```

It makes `~/score-long-work-check` with a Git project, plays the points of `scripts/long-work-check/points.ts`, prints which passed and takes
the folder away again, with the programs it started and Claude Code's own chats of that folder (by their exact names below `projects`), also after
Ctrl+C. The model is asked 60 times at most by all points together; then it stops and says so. It says yes only to the commands a point names.
A line about the folder may stay in Claude Code's own `.claude.json`. `--only answer,stop` plays some of them. When all passed, add the version in
`apps/server/src/runtimes/coding/long-work/versions.ts`, the only place for it: with that version an agent's page can switch long work on. It covers 5 to 10, 13, 14 and a part of 4, 16 and 18 below, without
Score's cards, database and units. By hand, once before switching on: the rest, and all of **Long**.

Do this on a test copy of Score with its own data and ports, a made-up Git project, a small model, never Full access. Write the result beside each step.

**Prepare**

1. `claude --version` must be on the list in `versions.ts`. With another version the turn waits, and a card in the chat says why. The computer must have
   units (the agent's page says so): without them long work doesn't start.
2. Make a Claude Code agent with "workspace write" in the project. Commit once, make a job branch, commit once more.
3. On the agent's page, Folder rules › Try them: the made-up project's own checks have to pass, or there are none. Then switch **No time limit** on
   with the security password. Off is one press; turns at work go on as they began.

**One turn**

4. Ask for one file. One answer, the turn ends within about two seconds after it, no program left (`ps` for `claude`, `systemctl --user list-units 'score-*'`).
5. Ask for `sleep 60` in the background, then an answer. `GET /api/coding-agents/runs/<run>/work` shows the command, first `running`, then `done` with exit code 0. The answer is the one after the command.
6. Ask for four commands of two minutes in the background at once. The fourth must be refused with "3 commands run in the background already". This shows that the hook of `--settings` runs beside the project's own hooks.
   Then make the hook's folder (`coding/<agent>/places-<run>` in the data folder) unreadable: the next one must be refused too (`onFailure`).
7. Ask for a step list. The steps must show in `work`.
8. During a `sleep 60` in front write "also make b.txt", then "/goal x". Both are read after that step, once, in the same turn; no goal is set. Write one more in the last second: it is read or answered by the next turn, never lost.

**Questions**

9. Ask for a command that isn't known. The card says "until this long work ends" and has no end time. "Always", then the same command again: no card. After the turn the same command asks again.
10. Give the project a hook that says "ask". Its card shows the hook's words and has no "always".
11. Leave a card unanswered for longer than an ordinary card waits. The agent goes on with other work; answer then: it is told, and a yes lets exactly that command run once.
12. Leave the computer alone with a card open for some hours: the turn still waits.

**Own agents and instruction files**

13. Ask for two agents of its own, one with `isolation: "worktree"`. Its copy must begin at the job branch's last commit (`worktree.baseRef`), and `work` shows both by name with their end.
14. Put an `AGENTS.md` in the project and a `CLAUDE.md` in the folder above. Ask what both say: it must know both (`instructionFiles`).
15. Ask an own agent what Score's rules for it are. It doesn't get Score's text; see whether the main agent wrote what matters into its task.

**Stop and leftovers**

16. Stop during a command in front and one in the background. Both end at once, the turn says stopped, `ps` shows nothing of it.
17. Kill the program (SIGKILL) with a command in the background: nothing of it is left, and the turn says that it ended without an answer.
18. Kill Score itself and start it again: nothing is left, the turn says interrupted. Write again: the same session, and the answer isn't empty.

**One alone** (decision 246; `pnpm long-work-check` plays both: `stop-one`, `stop-own-agent`)

- Start two commands in the background and press Stop beside one in “Running now”: it ends, the other goes on, and so does the turn.
- Start an own agent in the background and press Stop beside it. This was never recorded with the real program. An own agent in front has no Stop: the program doesn't list it.

**Long**

19. One command of 45 minutes in the background (Claude Code's own limit would be 30), and one of 15 minutes in front.
20. One turn of at least 9 hours with work in it, over the renewal of the sign-in. Watch the memory of Score and of the program, and the size of the database before and after.

Any "no" here stays off for all until it is repaired and has a test.

## To repeat it for a new version

Keep standard input open and write one JSON line for each: `{"type":"user","message":{"role":"user","content":"…"},"parent_tool_use_id":null,"uuid":"…"}`,
`{"type":"control_request","request_id":"…","request":{"subtype":"interrupt"}}` or `{"subtype":"stop_task","task_id":"…"}`. Answer each `can_use_tool` with
`{"type":"control_response","response":{"subtype":"success","request_id":"…","response":{"behavior":"allow","updatedInput":{…}}}}`.
Each recording holds what the host wrote as `_sent`. Use a small model, a made-up project in an ordinary folder, never Full access.

## Runs of the script

| Day | Claude Code | Model | Passed | Turns of the model |
|---|---|---|---|---|
| 28 Dec 2026 | 2.1.358 | claude-haiku-5-5 | 13 of 13 | 56 of 60 |

A first run the same day found that a vanished folder for places broke the stream; repaired before this one.

**Open, by hand** (nothing below is recorded as done): 1 to 3 (switching on from the page), the part of 4 with units, 11 and 12 (a card left open, for hours),
15 (what an own agent knows of Score's rules), the parts of 16 and 18 with the page, the database and units, 17 (the program is killed), 19 and 20 (45 minutes, 9 hours and
the renewal of the sign-in).
