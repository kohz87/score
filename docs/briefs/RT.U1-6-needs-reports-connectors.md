# RT.U1-6 — Needs you, Reports and Connectors as pages

Read `RT.U1-0-overview.md` first. **Goal:** three rail pages made of parts that exist. Needs you shows every waiting card from every
chat, and its count is the badge. After task 3; side by side with task 5.
**Prototype:** `work.js` `V['needs-you']`; `setup.js` for reports and connectors; `style.css` lines 73–75, 90–95. States: two items waiting
in two chats; nothing waiting; Reports on 7 days; Connectors with one server that needs sign-in.

## Corrected after review (2026-12-22)
The review found the model below wrong in places; these rules replace what Part A and B say.
- Every item the server says waits shows exactly once, can be answered on the page, and is counted once. The model returns each
  section's card keys (`approval:`, `question:`, `task:`, `report-back:`, `exchange:`, `run:`/`workflow:`) and the badge counts them.
- A closed job's report-back and exchange ask nothing; its run's asks still count and draw. A run lives on an open job's chat, else a
  closed one's, else in a section of its own with its real cards (`RunSafetyRequests`) and "Open the run". Not just a line.
- An exchange counts when its job is not closed and has `needsYou` (any state), and exchanges are read only for those jobs.
- No team room is not a failure: the team id comes from the team-room list, and an item naming no chat sits under "No chat yet".
- Chats the list leaves out are read too (not rooms on @mentions). Only `tasks?needsYou=true` is read.
- A task only its pending approval holds up is that approval: one card. The page draws task cards with `BlockedTaskCard`
  (exported from `room/RoomTasks.tsx`), not `RoomTaskRequests`.
- A section whose cards lag shows "N more waiting in this chat". A failed read says "couldn’t check everything" on page and badge.

## Part A: new files (Haiku; complete as written)

`apps/web/src/bold/needs/needs-model.ts`, pure. It gives every waiting item one home, so nothing shows twice:
```ts
import type { AgentQuestion, Approval, Exchange, Job, TaskSummary } from '@score/contract'
export type NeedsSection = {
  roomId: string; approvals: Approval[]; questions: AgentQuestion[]; jobs: Job[]
  exchanges: number; reportBacks: number; runNeeds: number; tasks: number; total: number
}
export type NeedsInput = {
  teamId: string; roomIds: readonly string[]            // the chats the list shows
  approvals: readonly Approval[]; questions: readonly AgentQuestion[]; tasks: readonly TaskSummary[]
  jobsByRoom: Readonly<Record<string, readonly Job[]>>; exchanges: readonly Exchange[]
  runNeedsOf: (job: Job) => number; fenced: boolean
}
export function homeRoom(named: readonly string[], roomIds: readonly string[], teamId: string): string
export function needsSections(input: NeedsInput): { sections: NeedsSection[]; total: number }
```
- `homeRoom`: the first named room that is in `roomIds`, else the first named room, else `teamId`.
- An approval counts when `approvalNeedsYou(approval)`; its named rooms are `approval.refs` of kind `room` (their `roomId`). A question
  counts when `questionNeedsYou(question)`; its room is `question.roomId`, or none. A task counts when `blockedTask(task)`; its room is
  `task.roomId`, or none. An exchange counts when `needsYou(exchange)` and its `jobId` is a job of that room in state `working` or
  `waiting_on_you`. Report-backs: `reportBackWaiting(jobs).length`. Run needs: the sum of `runNeedsOf` over jobs that are not `closed`.
- Imports: `approvalNeedsYou`, `needsYou`, `reportBackWaiting` from `../room/room-model.ts`; `questionNeedsYou` from
  `../../data/question-queries.ts`; `blockedTask` from `../room/task-queries.ts`.
- `jobs` is the room's jobs that are not closed. A section's `total` is the sum of its counts; sections with total 0 are left out; the
  default room is first, the rest keep the order of `roomIds`, unlisted rooms last. The overall `total` adds 1 when `fenced`.

`apps/web/src/bold/needs/needs-page.css`: `.bold-needs-page` uses `--frame: 860px`; sections 14px apart; section head flex, space-between,
gap 10px, margin-bottom 6px, 13px; lede 14px `var(--muted)`, margin 4px 0 20px. It must not style `.bold-request` or anything in it.

`needs-model.test.ts`: examples plus the properties under Tests.

`apps/web/src/bold/BoldReports.tsx`: `export function BoldReportsPage()`: `<div className="page bold-reports" data-ui-page="reports">` around
`<BoldUsage />` from `./BoldUsage.tsx`.

## Part B: edits (Sonnet)

1. `needs/use-needs-everywhere.ts`: feeds `needsSections` from `useChatLists()` (jobs by room), `approvalsQuery`, `questionsQuery`,
   `allTasksQuery`, `roomExchangesQuery`, `orchestrationsQuery`, `workflowRunsQuery` and `useFence`. `runNeedsOf` uses
   `orchestrationNeedEntries` and `workflowNeedEntries`. Returns `{ sections, total, ready, incomplete }`; a failed read sets
   `incomplete`, never a confident smaller number.
2. `needs/BoldNeedsYou.tsx`: "Needs you", the lede "Everything waiting for your answer, from every chat and workflow run.", the fence card
   once at the top, then per section the chat's name and "Open chat" above its cards. The cards are today's components, unchanged:
   `RoomApprovals`, `RoomQuestions`, `RoomExchanges`, `RoomReportBacks`, `RunSafetyRequests`, `RoomTaskRequests`, inside one
   `PinsProvider` and **without** `NeedsSlotsProvider` (they then draw in place). Pass `roomId` = the section's room, `selectedJob="all"`,
   `messages={[]}`. Each card appears once. When a card goes, focus moves to the next card, else to the page title. Two live regions
   announce as in `RoomRequests.tsx`; share that code, don't copy it. Empty: "Nothing waiting."; when `incomplete`: "Couldn’t check
   everything. There may be more."
   A run that belongs to no chat and needs an answer is not in any room today: show it as one line linking to `boldRunLink(briefId)`, and
   count it.
3. `BoldShellFrame.tsx`, `shell/ShellRail.tsx`, `shell/MoreSheet.tsx`: the badge moves from Chats to Needs you (`bold-nav-count`, `bold-tab-count`, both still protected) and uses
   `useNeedsEverywhere`. Accessible name: "Needs you, 2 waiting", "Needs you, at least 2 waiting", or "Needs you, couldn’t check
   everything". Remove `use-needs-elsewhere.ts` once unused, with proof; its cases move to the new tests.
4. `shell/rail-items.ts` and `App.tsx`: Needs you `/b/needs-you` (group 1, after Workflows, in the phone bar between Tasks and Screens),
   Reports `/b/reports` (group 3, after Agents), Connectors `/b/connectors` (group 4, before Settings); the views in
   `bold-shell-model.ts` and their icons in `shell/RailIcon.tsx` (flag, bar chart, plug); redirects `/reports` and `/b/settings/usage` to `/b/reports`, query and hash kept, also in
   `framed-paths.tsx`.
5. `BoldUsage.tsx`: title "Reports" as the page's h1; the third figure is "Median wait for you". Overview, Journey, ranges, CSV, "where
   providers report it" and "cost not known" stay; never $0 for an unknown cost.
6. `BoldSettings.tsx`: no Usage section; `/b/settings` and unknown sections open Connections.
7. `BoldTools.tsx`: move the tool-server card, moves only, to `connectors/BoldConnectors.tsx` (h1 "Connectors", lede "Apps your agents can
   use."), keeping `bold-tool-add`, `bold-remove-confirm` and the text about secrets. One plain line under the list: "What each tool may
   do is still set in Hermes and in Settings › Rules." No level switches, no catalogue. Settings › Tools and triggers keeps
   triggers and links to Connectors; `OtherAppsCard.tsx` links there too.

## Tests

- Properties (fast-check): for any input, every waiting item is in exactly one section; the overall total equals the sum of the
  sections plus the fence; an item naming two rooms, no room or an unlisted room still has one home; a closed job adds only its
  run's cards.
- Component: for one fixture of every kind, the number of `[data-pin-key]` cards on the page (those of runs without a chat included) equals
  the badge, and answering one lowers both.
- E2E `e2e/v2-needs-you.spec.ts` at 1440, 1000 and 390px, dark and light: approvals in two rooms and a question in a direct chat all
  show; answering here clears the card in the chat; the card's markup and computed style equal the ones in the room, except the job name an approval takes from its message; keyboard only;
  reduced motion on; the page is centred at 860px.
- E2E `v2-reports.spec.ts`: the old addresses with `?tab=journey` and `?range=30d`. `bold-usage`, `bold-settings`, `bold-team-choice` and
  `agent-tabs` change addresses and titles only.
- `shell/shell-badge.test.tsx`, `bold-phone.spec.ts` and `bold-agent-questions.spec.ts` assert the count on Chats: point them at Needs you
  with the same numbers and the same `data-protected` check. No other spec counts there. While task 5 runs, don't edit
  `BoldShell-frame`, `BoldShell-side-panel` or `chats/*` tests.
- Theme safety: add the new page to the surfaces `themes-protection-surfaces.spec.ts` visits; nothing is removed there.

**Ledger:** "the Needs you badge equals the cards on the page"; "a waiting item has exactly one home".

**Done when** the badge and the page always agree, the cards are the same as in the room, and all three pages match the prototype apart
from what the overview leaves for later.

## Rules (all RT.U1 briefs)
Follow AGENTS.md, licensing rules included. Files under 450 lines, tests too. Keep `docs/CODEMAP.md` accurate for every file or
folder added, moved or removed. Every fixed bug keeps its property or regression test; a new one gets a test that fails without
the fix and a row in `docs/bugs/v2.md`. Write each implicit invariant into `docs/invariants/v2-runtime.md`, proven or with its
counterexample. No persona names (use lead, builder, reviewer, designer). No new dependency; if one seems needed, stop and name it with
its licence (MIT, Apache-2.0, BSD or ISC). No network in tests, no live Hermes, no `SCORE_E2E_DEV=1`, and never run the real
hermes, claude or codex. Never call `fc.configureGlobal`; keep numRuns modest. Don't change `docs/API-CONTRACT.md`,
`docs/ARCHITECTURE.md`, `packages/contract`, `apps/server`, `hermes-plugin` or any protected card. Never weaken a test. Don't
commit, `git stash`, `pkill` or `killall`; don't touch ports 8740/8741; never read `~/.hermes`, `~/.score`, `~/.codex`, `.env`
or `auth.json`. Coders run `pnpm lint`, `pnpm format:check`, `pnpm typecheck` and `pnpm structure:check`; the lead runs the tests.
Report: files changed, lines added and removed, measured time of what changed, check results, differences from the prototype, open questions.
