# RT.R5-8 - Screens: Tasks, and Workflows › Scheduled

Read `RT.R5-0-overview.md` first, then `docs/design/v2/README.md` and the prototype's `work.js` (`V.tasks`, `schedView`), which is binding (decisions 190, 196). **Goal:** the two pages as drawn, for every engine, with the components of today.
**Size 1.5 h. Review: light.** Starts after 7. If RT.U1-3 (workflows) already built "Scheduled", this task only fills it. Paths are under `apps/web/src/`.

## Part A: Tasks (`bold/BoldTasks*.tsx`)
- **Four columns** as drawn: To do, Doing, Needs you, Done. `planned` → To do, `working` → Doing, `needs_you` and `in_review` → Needs you, `done` → Done. A pure function in `bold-tasks-page-model.ts`; the contract keeps five.
- A card: glyph, title, agent, and one line that says what is true: "Waits for T-3", "Waits for this chat", "Working for 4 min", "Finished: look at it", "Stopped by you". The words come from `note`, `badge` and `lastFire`, never made up on the web.
- **Needs you** has two kinds: a card to answer (today's approval card, inside the task) and a finished task with **Done** and **Ask for changes** (a text that starts a new try).
- Dragging does what a button does and nothing else: To do → Doing is Start, Needs you → Done is Done. Any other drop goes back with its reason. On a phone and by keyboard: the menu of the prototype. **A drag never approves anything.**
- New task: what, who, chat (preset: the agent's Direct chat), "after" (other open tasks), start now or later. Agents whose engine can't take tasks aren't in the list; when that hides somebody: "Codex agents work in rooms and workflows, not on tasks."
- An open task: body, steps, what it waits for, activity, and "Open the chat" at the run that did it.
- Due dates are drawn in the prototype but don't exist: not drawn; reported.

## Part B: Scheduled (`bold/repeating/*`)
- One list of repeating jobs and recipe schedules, as in `schedView`: switch, name, kind ("Prompt" or "Workflow"), what, when, next time, "to <chat>", Run now, Edit.
- New here: `lastFire`: "Ran Monday 09:00 · open", "Missed 2 times while Score was off", "Skipped: the last run hasn't finished", and a job that Score turned off: the reason, and the switch to turn it on.
- The editor (`RepeatingFields.tsx`): the schedule words of today (`schedule-words.ts`); "Once, on…" (question 2); "Spend at most $… each time", empty at first (no cap unless the person sets one) and not offered for a Direct chat; the chat, with the hint for a Direct chat: "The agent remembers earlier runs in this chat." Results always go to a chat for Score's jobs, so "nowhere" isn't offered for them.
- Times are shown in the job's own time zone, with its name when it isn't the browser's.
- **Hermes' old jobs** carry the mark "Hermes", can be turned off, deleted and "Moved to Score": a dialog that says what happens (a copy, turned off; the old one stays), then both rows. No text, no copy: when `descriptionComplete` is false the dialog asks for the text.

Both pages: when Hermes can't be read, one line above the list ("Couldn't read the Hermes jobs of builder. Try again"), and the rest is shown.

## Rules for all of it
Contract endpoints only. `capabilitiesOf` instead of engine names; `by` only for the mark. Theme tokens only. Every state drawn: loading, empty, error, not paired. Nothing to touch below 44px at 390px. The approval inside a task keeps `data-protected`; a finished task's Done button asks the person to decide too, so it is added to `styles/protected.css` and its test. No file grows past 450 lines; `BoldTasks.tsx` is split first if needed, in a change of its own.
**Audit first** (AGENTS.md): 14 files of `BoldTask*` and 20 of `repeating/`: list what is unused after this change, with proof, and remove only that.

## Tests
- Models: columns and card lines for every status, badge and note (**exhaustive** over the statuses).
- **Property:** for any list of tasks each one is in exactly one column, and none is lost.
- Schedule words: **property**, words → value → words for every form Score takes, `at` included; the value is sent, never the label.
- Components: drag and menu do the same request; a refused move goes back; double clicks send one request with one key; a job turned off by Score; missed, skipped, waiting.
- All existing tests of both folders stay; the ones that expect five columns change to four, listed with the reason (the binding design).
- e2e: 7's two specs through the real pages, by mouse, by keyboard and at 390px.
- Theme screenshots, compared with the prototype by the lead before the review.

## Invariants
`R5-8a`: every task is shown in exactly one column (PROPERTY-TESTED). `R5-8b`: what a drag can do, a button can do, and neither answers a card (PROPERTY-TESTED).

## Bugs that could come back
The label sent instead of the schedule's value (`fixed-bugs-4` #120); controls that did nothing (#121); a task twice in Needs you (`docs/bugs/v2.md` row 58), "Nothing waiting" flickering (row 56), a failed read that looked empty (row 57); task actions that didn't wait for the answer (`fixed-bugs-5`, the row "Closed jobs not shown after reload").

## Out of scope
The workflow designer, runs, due dates, a calendar.

**Done when** each line of "What the person sees" in the overview can be done at 1440 and at 390px.

**Rules:** the block at the end of `RT.R5-0-overview.md`, word for word.
