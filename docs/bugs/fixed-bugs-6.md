# Fixed bugs 6: commits 2351–2804 of `git log main --no-merges --reverse`

**What this is.** The EG.6 share of "turn every bug we've ever fixed into a property test" (owner, 2026-12-07): the 454
non-merge commits from 2026-11-02 (`43cbee89`) to 2026-12-04 (`2d6a3960`). Each row is one bug that was wrong and then
corrected, the commit that fixed it, and the test that pins it. Rows marked *new* got a test in this task
(`*.fixed-bugs-6.test.ts`, `test_fixed_bugs_6_*.py`).

**Totals.** Bugs itemised: **27**. Already pinned by an existing test: **21** (rows 22 and 23 judged from the commit's
test diff stat, scenario names not re-read). Pinned only by a new test: **2** (rows 2 and 8). **Not testable: 1** (row 25).
**Open, itemised but not searched: 3** (rows 24, 26, 27). Plus the un-itemised remainder of the range (below).
New: **9 test files, 20 test cases** (7 schedule, 2 quota, 1 usage card, 1 recipe edit, 1 recipe layers, 3 routine
outputs, 2 subagent count, 1 run cost, 2 plugin guard); 11 of the 27 bugs got a new test, 9 of them on top of an existing one.
Bugs found still present: **0**.

**What I could not itemise, and why.** The range is 454 commits; about 300 are features, briefs, mock-ups, splits
(CS.2), release notes and task-log entries, which hold no bug fix. The remaining ~150 are mostly "review fixes" and
"gate fixes" commits whose one-line messages pack 5 to 20 fixes each (for example `96f29fc2`, `9373c7c3`, `00af5905`,
`d04ae7ca`, `61a53311`, `3.22.0`, `3.24.0`, `3.28.0`, `3.29.0` and the `3.32.0` to `3.37.0` reviews). I read the diffs of
the ones in the table; the others I did **not** itemise or search for coverage, so they are **open work, not
"covered"**. Most of the unread fixes are screen behaviour (focus, layout, phone sheets, e2e baselines) that need
the web testing setup per component; the pure-logic ones are listed first below as the next candidates.

## Bugs

| # | bug, one plain line | commit | test that pins it |
|---|---|---|---|
| 1 | A quota window that reset since it was read still showed its old share ("7% left this week") | `99be9b80` | existing `apps/web/src/routes/team/quota-view.test.ts` ("a window that reset since it was read"); *new* `quota-view.fixed-bugs-6.test.ts` (property) |
| 2 | The `/usage` card drew a share and bar for a reset window | `99be9b80` | *new* `apps/web/src/routes/chat/usage-card.fixed-bugs-6.test.ts` |
| 3 | A cron `1-7` day range (Monday to Sunday) did not parse, because 7 was rewritten to 0 inside the range | `96f29fc2` | existing `schedule-next.test.ts` ("1-7 is Monday to Sunday…"); *new* `apps/server/test/domain/schedule-next.fixed-bugs-6.test.ts` (property) |
| 4 | A 29 February schedule was never found (400-day search horizon) | `96f29fc2` | same two files |
| 5 | A time the clocks skip, or that happens twice, fired late or twice | `96f29fc2` | existing `schedule-next.test.ts` ("a time the clocks skip…"); the new DST property passes on the old code too, so it is a guard, not a proof |
| 6 | A run's answer was cut at the first `## Response` text, so a prompt holding it (or a failed run repeating its prompt) was posted as the answer | `96f29fc2` | existing `routine-outputs.test.ts`; *new* `apps/server/test/hermes/live/routine-outputs.fixed-bugs-6.test.ts` (property, prompts with headings and emoji) |
| 7 | A folder that is a symlink on the way to a job's output was followed | `96f29fc2` | existing `routine-outputs.test.ts` ("a folder on the way that is a link is not followed") |
| 8 | A room's first message of a request sent a subagent event although the count was already 0 | `2329de7d` | existing `subagents.test.ts` ("only a room's own thread starts its count again…") covers the reset, not the no-event case; *new* `apps/server/test/domain/subagents.fixed-bugs-6.test.ts` |
| 9 | A task list Hermes accepts as a JSON string was counted as one task, so a batch passed the limit | `00af5905` | existing `hermes-plugin/tests/test_subagent_guard.py` (JSON string case); *new* `hermes-plugin/tests/test_fixed_bugs_6_subagent_guard.py` (seeded loop, list and string agree) |
| 10 | Limits did not survive a session compression (the guard now follows a session's parents) | `00af5905` | existing `test_subagent_guard.py` ("a compressed session keeps its limits", "…stays a subagent even after a restart") |
| 11 | A reply that arrived with its usage missing (calls counted, no tokens) was costed as free | `9373c7c3` | existing `run-cost.test.ts` ("a reply with its usage missing…"); *new* `apps/server/test/hermes/live/run-cost.fixed-bugs-6.test.ts` (property over trees) |
| 12 | A Hermes session with status `unknown` and 0.0 was counted as free instead of unknown | `26eb0bee` | existing `run-cost.test.ts` ("status unknown with 0.0…"); same new file |
| 13 | A run's cost counted a session that began seconds before Score's first run in it | `9373c7c3` | existing `run-cost.test.ts` ("a session that began seconds before…") |
| 14 | Deleting a middle recipe step left a hole; the step before now joins the step after | `72e8ceba` | existing `workflow-model.test.ts` ("deleting a middle step joins…"); *new* `apps/web/src/routes/workflows/workflow-model.fixed-bugs-6.test.ts` (property) |
| 15 | A recipe step with no connection was drawn as a first step running at the same time (now a "Not connected" group) | `72e8ceba` | existing `recipe-layers.test.ts` ("a step with no connection is an orphan…"); *new* `recipe-layers.fixed-bugs-6.test.ts` (property) |
| 16 | A key up released the wrong key when Shift changed `key`; keys stayed held on blur, loss or Hand back | `ad08f136` | existing `BoldTakeOver.test.tsx` ("a key up releases the keysym its down sent…", "blur and Hand back release every held key") |
| 17 | Modifier auto-repeat flooded the screen with key downs | `ad08f136` | existing `BoldTakeOver.test.tsx` ("modifier auto-repeat is ignored…") |
| 18 | Composed (IME) text was sent twice, including Safari's trailing input event | `ad08f136`, `bd078804`, `24fd6a6b` | existing `BoldTakeOver.test.tsx` ("composition is sent once…", "Safari's order…") |
| 19 | An agent taken out of a chat kept its chat effort when asked by name again | `d04ae7ca` | existing `test/domain/chat-efforts.test.ts` ("an agent taken out of the chat goes back to its own…"), `test/http/chat-efforts.test.ts` |
| 20 | A reply's created event lacked the effort its trigger gave it | `d04ae7ca` | existing `test/domain/chat-efforts.test.ts` ("a reply's created event carries the effort…") |
| 21 | Going back to "its own" effort was refused for an agent no longer in the chat | `d04ae7ca` | existing `test/http/chat-efforts.test.ts` ("going back to its own is allowed…") |
| 22 | A job that closes when answered closed while another run (a summary) or the settling turn itself was open | `2a6d6bb8` | existing `apps/server/test/domain/close-when-answered.test.ts` (extended in the same commit; checked by diff stat, scenario names not re-read) |
| 23 | A turn could be retried on a closed job | `2a6d6bb8` | existing `close-when-answered.test.ts` / `webhooks-close-when-answered.test.ts` (same caveat as 22) |
| 24 | A stale page verdict kept blocking a CLI version that had since passed the check | `e1e36f5b` | **open**: not searched |
| 25 | The 3.15.0 gate e2e specs depended on run order (shared security password) | `43cbee89` | not testable: e2e test hygiene, no production behaviour |
| 26 | Phone needs-you card offered Unblock when Hermes did not report the task blocked | `25ab171d` | **open**: not searched |
| 27 | `/model` in the bold shell set the agent's own model instead of the chat's; Undo did not restore model, provider and label | `d7ea63f7`, `61a53311` | **open**: not searched (web, `model-command.ts`) |


## Verified by reverting
The old code was put back, the new test was run and failed, and the production file was restored with `git checkout`
(`git status` shows no production change). **15 new test cases failed on the old code, in 9 areas:**

| area | old code put back | new tests that failed |
|---|---|---|
| server schedule | day-of-week 7 rewritten to 0 inside ranges; 400-day horizon | `1-7 is every day…`, `any day-of-week range up to 7 parses…`, `29 February is found years ahead` (3) |
| web quota | `freshQuota` returns its input | both in `quota-view.fixed-bugs-6` (2) |
| web usage card | card reads the raw quota | `usage-card.fixed-bugs-6` (1) |
| web recipe edit | deleting a step never joins | `workflow-model.fixed-bugs-6` (1) |
| web recipe layers | no orphan group | `recipe-layers.fixed-bugs-6` (1) |
| server routine outputs | `outputText` cut at the first `## Response` | all 3 in `routine-outputs.fixed-bugs-6` (3) |
| server subagents | event sent even when the count was 0 | both in `subagents.fixed-bugs-6` (2) |
| server run cost | `api_call_count` ignored | `run-cost.fixed-bugs-6` (1) |
| plugin guard | JSON-string task list counted as one | `test_list_and_json_string_batches_get_the_same_answer` (1) |

Guards that pass on the old code too (they pin the behaviour, but did not bite): the 7/0 Sunday equality, the
daylight-saving and `every n` schedule properties, the "not a list string counts as one task" plugin test.

## Bugs found still present
None. Every new test passes on today's code.
