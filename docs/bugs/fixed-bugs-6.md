# Fixed bugs 6: commits 2351–2804 of `git log main --no-merges --reverse`

**What this is.** The EG.6 share of "turn every bug we've ever fixed into a property test" (owner, 2026-12-07): the 454
non-merge commits from 2026-11-02 (`43cbee89`) to 2026-12-04 (`2d6a3960`). Each row is one bug that was wrong and then
corrected, the commit that fixed it, and the test that pins it. Rows marked *new* got a test in this task
(`*.fixed-bugs-6.test.ts`, `test_fixed_bugs_6_*.py`).

**Totals.** Bugs itemised: **57**. Pinned by an existing test: **53** (every row but 2, 8, 24 and 25; rows 22, 23, 26 and 27 had their test bodies read, rows 28 to 57
are matched by the titles of the tests the fix commit added, and only the ones marked "fails…" were confirmed by reverting). Pinned only
by a new test: **3** (rows 2, 8 and 24). **Not testable: 1** (row 25, e2e hygiene). **Open: 0 of the itemised rows.**
New: **10 test files, 22 test cases** (7 schedule, 2 quota, 1 usage card, 1 recipe edit, 1 recipe layers, 3 routine
outputs, 2 subagent count, 1 run cost, 2 plugin guard, 2 CLI help-check verdict). Bugs found still present: **0**.

**Tests that guard without pinning (said plainly).** Three new tests pass on the old code too, so they guard the behaviour
but would not have caught the bug: the "7 and 0 are the same Sunday" equality (the old rewrite of 7 to 0 was right outside a
range; the range tests are the ones that bite), the `every n` schedule property (the commit changed no `every n` code), and
"a string that is not a list counts as one task" (the old code also counted one; it guards against over-fixing). The
"every minute is quick" timing test in the existing `schedule-next.test.ts` is a budget, not a proof.

**What I could not itemise, and why.** The range is 454 commits; about 300 are features, briefs, mock-ups, splits
(CS.2), release notes and task-log entries, which hold no bug fix. The remaining ~150 are mostly "review fixes" and
"gate fixes" commits whose one-line messages pack 5 to 20 fixes each (for example `96f29fc2`, `9373c7c3`, `00af5905`,
`d04ae7ca`, `61a53311`, `3.22.0`, `3.24.0`, `3.28.0`, `3.29.0` and the `3.32.0` to `3.37.0` reviews). I read the diffs of
the ones in the table; the five named commits are itemised from the tests they added (rows 28 to 57); their fixes with no test of their own (layout, focus, CSS, wording) are not listed. Still **not** itemised: the 3.22 to 3.37 review and gate
commits (`90dad9c2`, `ca44bd66`, `252ae3b0`, `7653f2c7`, `b3090a7e`, `ac0e2788`, `1d5197a6`, `38566895`, `258d7646`, `a2a68640` and
similar), which are mostly screen behaviour (focus, layout, jump chip, phone sheets, e2e baselines) that need the web
testing setup per component, plus server ones I did not read (`ac0e2788` queue dispatch, `b3090a7e` create retry and
`startFailed`). They are open work, not "covered".

## Bugs

| # | bug, one plain line | commit | test that pins it |
|---|---|---|---|
| 1 | A quota window that reset since it was read still showed its old share ("7% left this week") | `99be9b80` | existing `apps/web/src/routes/team/quota-view.test.ts` ("a window that reset since it was read"); *new* `quota-view.fixed-bugs-6.test.ts` (property) |
| 2 | The `/usage` card drew a share and bar for a reset window | `99be9b80` | *new* `apps/web/src/routes/chat/usage-card.fixed-bugs-6.test.ts` |
| 3 | A cron `1-7` day range (Monday to Sunday) did not parse, because 7 was rewritten to 0 inside the range | `96f29fc2` | existing `schedule-next.test.ts` ("1-7 is Monday to Sunday…"); *new* `apps/server/test/domain/schedule-next.fixed-bugs-6.test.ts` (property) |
| 4 | A 29 February schedule was never found (400-day search horizon) | `96f29fc2` | same two files |
| 5 | A time the clocks skip, or that happens twice, fired late or twice | `96f29fc2` | existing `schedule-next.test.ts` ("a time the clocks skip…"); *new* DST property in `schedule-next.fixed-bugs-6.test.ts` (four daily fires around the 8 Mar and 1 Nov 2026 changes: once a local day, at the asked wall time or just after the skipped hour). Fails on the old `zonedToUtc` |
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
| 22 | A job that closes when answered closed while another run (a summary) or the settling turn itself was open | `2a6d6bb8` | existing `apps/server/test/domain/close-when-answered.test.ts` (read: "another run of the job still waiting, a summary included, keeps the job open", "a stopped turn keeps the job open", "the room's own thread never closes"; not reverted) |
| 23 | A turn could be retried on a closed job | `2a6d6bb8` | existing `close-when-answered.test.ts` / `webhooks-close-when-answered.test.ts` (read: "a reply in a job that closed itself cannot be retried"; reverting the closed-job check makes it fail) |
| 24 | A stale page verdict kept blocking a CLI version that had since passed the check | `e1e36f5b` | *new* `apps/server/test/runtimes/cli-version-shown.fixed-bugs-6.test.ts` (property over the age of the remembered failure: a version that has passed the check is re-read, one that has not keeps its remembered failure). Fails on the old code |
| 25 | The 3.15.0 gate e2e specs depended on run order (shared security password) | `43cbee89` | not testable: e2e test hygiene, no production behaviour |
| 26 | Phone needs-you card offered Unblock when Hermes did not report the task blocked | `25ab171d` | existing `apps/web/src/bold/BoldTasks-details.test.tsx` ("on a phone a task waiting on an approval offers Review and decide, never Unblock"; the commit moved its fixture to the server's shape). Fails on the old condition |
| 27 | `/model` in the bold shell set the agent's own model instead of the chat's; Undo did not restore model, provider and label | `d7ea63f7`, `61a53311` | existing `apps/web/src/bold/direct/DirectChat-model.test.tsx` ("/model fake-model in a direct chat sets this chat's model and leaves the agent's own alone"; fails when `composer-send.ts` sends `/model` the classic way); Undo's exact model, provider and label: row 52 |
| 28 | A session once seen as background could become inline again (its limits looser than Hermes said) | `9373c7c3` | existing `apps/server/test/domain/subagents.test.ts` ("a session seen as background stays so"); fails with `inline = excluded.inline` |
| 29 | A job with subagents turned off, at its total, still asked the person to raise the total | `9373c7c3` | existing `subagents.test.ts` ("turned off, a job at its total has nothing to ask"); fails without the enabled check |
| 30 | One request to two agents, or a replayed start, counted subagents twice or reset the room count twice | `9373c7c3`, `00af5905` | existing `subagents.test.ts` ("only a room's own thread starts its count again…"), `apps/server/test/hermes/bridge/subagent-hooks.test.ts` ("a replayed start doesn't count twice"); not reverted |
| 31 | A subagent use did not count against the job or tell the room | `00af5905` | existing `subagents.test.ts` ("a use counts against the job, and tells the room"); not reverted |
| 32 | After a session compression the plugin named a session Score did not know, and a compressed child's stop closed no row | `00af5905`, `9373c7c3` | existing `subagent-hooks.test.ts` ("after a compression the plugin names the session Score knows", "a compressed child's stop closes the row it started under"); not reverted |
| 33 | A session Hermes began before its profile went inline counted as inline when no Score run was in it | `00af5905` | existing `apps/server/test/hermes/live/subagent-setup.test.ts` ("a session Hermes began before the profile went inline is not…"); not reverted |
| 34 | A new profile whose pinned plugin has no guard was accepted | `9373c7c3` | existing `subagent-setup.test.ts` ("a new profile whose pinned plugin has no guard stays refused"); not reverted |
| 35 | Plugin guard: a stop spelled in capitals was not a stop; a child was not told why it cannot delegate | `00af5905` | existing `hermes-plugin/tests/test_subagent_guard.py` ("a stop in capitals is still a stop", "a child is told why it cannot delegate"); not reverted |
| 36 | Plugin guard followed a session lineage that loops forever or is too long | `00af5905`, `9373c7c3` | existing `test_subagent_guard.py` ("a lineage loop ends", "a lineage too long to follow refuses"); not reverted |
| 37 | Plugin guard: an unreadable lineage let Score tools through; a compressed Score session with no policy was ungoverned; an outside session was governed | `00af5905` | existing `test_subagent_guard.py` ("an unreadable lineage refuses Score tools and delegation only", "a compressed Score session with no policy is refused", "an outside session and its compression stay ungoverned"), `test_session_lineage.py`; not reverted |
| 38 | The guard's own count did not give way to Score's as it caught up, and a raised total did not let more through | `00af5905` | existing `test_subagent_guard.py` ("the own count gives way to Score's…", "a lower count from Score starts the own count again", "a raised total lets more through"); not reverted |
| 39 | A recipe fire could start twice (a second tick, or a crash after the claim) | `96f29fc2` | existing `apps/server/test/workflows/schedules.test.ts` ("a fire is claimed before its run starts…"); not reverted |
| 40 | Fires missed while Score was off were not counted, or ran late | `96f29fc2` | existing `schedules.test.ts` ("several fires missed while Score wasn't running are counted, and none runs late"); not reverted |
| 41 | An archived recipe or paused work still started its fire | `96f29fc2` | existing `schedules.test.ts` ("an archived recipe or paused work fails the fire with the reason…"); not reverted |
| 42 | Pausing a repeat lost the agents it was bound to | `96f29fc2` | existing `schedules.test.ts` ("pausing keeps the agents it was bound to…"); not reverted |
| 43 | A recipe with optional inputs could repeat | `96f29fc2` | existing `schedules.test.ts` ("a recipe with optional inputs can't repeat either"); not reverted |
| 44 | Moving a job dropped its skills, results lane, folder, repeat and pause; a script job was moved | `96f29fc2` | existing `apps/server/test/hermes/live/routines.test.ts` ("decision 183: a move carries what the job does…", "a job that runs a script is not moved"); not reverted |
| 45 | Switching a job's results to another chat sent it results saved before the switch; a chat that does not exist was accepted before Hermes changed | `96f29fc2` | existing `apps/server/test/hermes/http/repeating.test.ts`, `apps/server/test/http/repeating.test.ts` (both titles in the commit); not reverted |
| 46 | A long backlog of results was not read oldest first, a page at a time | `96f29fc2` | existing `routine-outputs.test.ts` ("a long backlog comes oldest first, a page at a time"); not reverted |
| 47 | A create or Run now retried after a failure sent a new Idempotency-Key (a duplicate) | `96f29fc2` | existing `apps/web/src/bold/repeating/BoldRepeating-retry.test.tsx` (both tests); not reverted |
| 48 | The Assigned links did not filter by the agent or open the new-job panel; the first job on an empty wide page did not open its panel | `96f29fc2` | existing `BoldRepeating-links.test.tsx` (three tests), `BoldRepeating-list.test.tsx` ("the first job on an empty list opens its panel on a wide page"), same folder; not reverted |
| 49 | A retry of a turn ran on a model chosen since, not the one its first attempt ran on | `61a53311` | existing `apps/server/test/domain/chat-models.test.ts` ("a retry runs on what the turn it repeats ran on, its own included"); fails without `model_chosen` |
| 50 | A member taken out of a chat kept its model overrides, and a deleted chat's stayed | `61a53311` | existing `chat-models.test.ts` ("taking an agent out of the chat drops its overrides at once…"); not reverted |
| 51 | A model name two providers offer was picked without the provider | `61a53311` | existing `apps/server/test/hermes/http/chat-models.test.ts` ("a model two providers offer needs the provider…"); not reverted |
| 52 | Undo did not put back the exact model, provider and label | `61a53311`, `d7ea63f7` | existing `http/chat-models.test.ts` ("Undo puts back the exact model and provider with the label it was chosen by"); not reverted |
| 53 | The agent's model could be saved while its jobs were unread, and a failed pin did not say what it did | `61a53311` | existing `apps/web/src/bold/agent-page/ModelChangeForm.test.tsx` (three tests); not reverted |
| 54 | Arrow keys did not pass from the Model list to the Effort list | `61a53311` | existing `apps/web/src/bold/efforts/EffortControl.test.tsx` ("Down from the last Model choice lands on the first Effort choice…"); not reverted |
| 55 | An unreadable own effort was shown as the default, and a level could be set while the levels were unknown | `d04ae7ca` | existing `EffortControl-states.test.tsx` (first four tests), `effort-menu.test.ts`, same folder; not reverted |
| 56 | Older bold rooms did not handle `/effort`; a mention in an `@agent /effort` line did not complete in the classic view | `d04ae7ca` | existing `apps/web/src/bold/room/BoldTeamRoom-effort-older.test.tsx` (three tests), `apps/web/src/routes/chat/use-composer-menu.test.tsx` (three tests); not reverted |
| 57 | The classic view showed a chat effort on a reply; a coding agent's page named no chats with a different effort | `d04ae7ca` | existing `apps/web/src/routes/chat/MessageItem-effort.test.tsx`, `apps/web/src/bold/bold-team-agent.test.tsx` (two tests); not reverted |


## Verified by reverting
The old code was put back, the test was run and failed, and the production file was restored with `git checkout`
(`git status` shows no production change). **17 new test cases failed on the old code, in 10 areas**, and **8 existing
tests were confirmed to fail on the old code** (second table).

| area | old code put back | new tests that failed |
|---|---|---|
| server schedule | day-of-week 7 rewritten to 0 inside ranges; 400-day horizon | `1-7 is every day…`, `any day-of-week range up to 7 parses…`, `29 February is found years ahead` (3) |
| server schedule (clock changes) | `zonedToUtc` as before 96f29fc2 (one offset guess) | `in a daylight-saving zone a daily time fires once a local day…` (1) |
| server coding CLI check | `versionProblemShown` returns a remembered failure even after the version passed | `a remembered failure gives way to a version that has passed the check since` (1) |
| web quota | `freshQuota` returns its input | both in `quota-view.fixed-bugs-6` (2) |
| web usage card | card reads the raw quota | `usage-card.fixed-bugs-6` (1) |
| web recipe edit | deleting a step never joins | `workflow-model.fixed-bugs-6` (1) |
| web recipe layers | no orphan group | `recipe-layers.fixed-bugs-6` (1) |
| server routine outputs | `outputText` cut at the first `## Response` | all 3 in `routine-outputs.fixed-bugs-6` (3) |
| server subagents | event sent even when the count was 0 | both in `subagents.fixed-bugs-6` (2) |
| server run cost | `api_call_count` ignored | `run-cost.fixed-bugs-6` (1) |
| plugin guard | JSON-string task list counted as one | `test_list_and_json_string_batches_get_the_same_answer` (1) |

Existing tests confirmed by reverting (this round):

| row | old code put back | existing test that failed |
|---|---|---|
| 26 | `BoldTasksNeeds.tsx`: Unblock when `blockedTask(task) && badge !== needs_you` | `BoldTasks-details.test.tsx` "…offers Review and decide, never Unblock" |
| 27 | `composer-send.ts`: `/model` runs the classic local command | `DirectChat-model.test.tsx` "/model fake-model in a direct chat…" |
| 23 | `message-runs-turns.ts`: no closed-job check on retry | `close-when-answered.test.ts` "a reply in a job that closed itself cannot be retried" |
| 28 | `subagents.ts`: `inline = excluded.inline` | `subagents.test.ts` "a session seen as background stays so" |
| 29 | `subagents.ts`: no `subagents_enabled` check | `subagents.test.ts` "turned off, a job at its total has nothing to ask" |
| 49 | `chat-models.ts`: no `model_chosen` | `chat-models.test.ts` "a retry runs on what the turn it repeats ran on…" |
| 19 | `chat-efforts.ts`: the member check never fires | `chat-efforts.test.ts` "an agent taken out of the chat goes back to its own…" |
| 13 | `run-cost.ts`: `startTolerance = 60_000` | `run-cost.test.ts` "a session that began seconds before…" |

## Bugs found still present
None. Every new test passes on today's code.
