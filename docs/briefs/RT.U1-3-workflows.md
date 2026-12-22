# RT.U1-3 — Workflows: one page for Designer, Scheduled and Runs; old links redirected

Read `RT.U1-0-overview.md` first. **Goal:** Recipes and Repeating leave Tasks and become Workflows (Designer, Scheduled, Runs), with
every old link landing in one hop. After task 1; side by side with task 4 (which owns `BoldRoom.tsx` and `chats/`: don't touch them).
**Prototype:** `work.js` `V.workflows`, `wfDesigner`, `schedView`, `runsView`; `style.css` lines 96–97, 165–184. States: each tab.

## Part A: new files (Haiku; complete as written)

`apps/web/src/bold/workflows/old-links.ts`, pure, the one table of moved addresses:
```ts
/** The new address of a moved one (query and hash kept), or null when the path has not moved. */
export function movedPath(pathname: string, search: string, hash: string): string | null
```
| From | To |
|---|---|
| `/b/tasks/recipes`, `/b/recipes`, `/b/settings/recipes`, `/workflows`, `/now/flow/workflows` | `/b/workflows` |
| each of those + `/:id` | `/b/workflows/:id` |
| `/b/tasks/repeating` | `/b/workflows/scheduled` |
| `/runs/:briefId`, `/b/runs/:briefId`, `/now/flow/:briefId` | `/b/workflows` with `run=<briefId>` set (replacing any `run`) and the other parameters kept |

A trailing slash counts as absent. Copy `:id` as it stands in the address (already encoded); for `run`, decode it once and let
`URLSearchParams` encode it (if decoding throws, use it as it is). `/now/flow/workflows` is the list, not a run called "workflows".

`apps/web/src/bold/workflows/WorkflowsHeader.tsx`: `export function WorkflowsHeader(props: { action?: ReactNode })`. A
`<header className="bold-wfp-head">` with `<h1>Workflows</h1>`, a gap, `<nav aria-label="Workflows views" className="seg">` of three
`NavLink`s (react-router) — Designer `/b/workflows`, Scheduled `/b/workflows/scheduled`, Runs `/b/workflows/runs` — and `action`.
Designer is current for `/b/workflows` and `/b/workflows/:id`, not for the other two: compute it from `useLocation().pathname`.

`apps/web/src/bold/workflows/runs-model.ts`:
```ts
export type RunRow = { id: string; name: string; status: string; tone: 'ok' | 'bad' | 'wait' | 'quiet'
  startedAt: string; endedAt: string | null; to: string }
export function runRows(workflows: readonly WorkflowRunSummary[], leads: readonly OrchestrationSummary[]): RunRow[]
export function took(startedAt: string, endedAt: string | null, now: Date): string // "14m", "1h 05m", "40s"; "" if unreadable
```
Types from `@score/contract`. A workflow run's name is `workflowName`; a lead-decides run's is its `title`. If an id is in both lists,
keep the workflow run. `startedAt` is `createdAt`; `to` is `boldRunLink(run.briefId)` from `../bold-links.ts`; `status` is
`statusLabel[run.status]` from `../../routes/orchestrations/orch-model.ts`. Tone: something still asks for the person → `wait`, status "Needs you" (a workflow run: `workflowNeedEntries(run).length > 0` from
`../room/run-safety-entries.ts`, because a stopped or finished run can still list a retry the server refuses; a lead-decides run:
`needsYou.length > 0`);
`succeeded` → ok; `failed` → bad; else quiet. Newest first, ties by id. `took` never returns a negative time.

`apps/web/src/bold/workflows/WorkflowRuns.tsx`: `export function WorkflowRuns()`, the page: `WorkflowsHeader`, then a table with columns
Workflow, Status (chip), Started, Took and a last column with the link "Open" (accessible name "Open <workflow>, <started>"). Data:
`useStreamQuery(workflowRunsQuery)` from `../../routes/workflows/workflow-queries.ts` and `useStreamQuery(orchestrationsQuery)` from
`../../routes/orchestrations/orchestration-queries.ts`, `useStreamQuery` from `../../data/query-client.ts`; each gives `{ data,
status }`. States: pending "Loading the runs…" (`role="status"`), error "Couldn’t load the runs. Try again in a moment."
(`role="alert"`), none "No runs yet. Start one with Run in a chat… in Designer.". **No Run # and no Cost column:** the run list has neither.

`apps/web/src/bold/workflows/workflows-page.css`, under `[data-ui='bold']`: head min-height 66px, padding 14px 16px 12px, border-bottom
`var(--line2)`, h1 28px. Below it the view is full width with 16px padding. Table 13px, header 12px `var(--muted)`, rows padded 10px 8px
10px 0 with a top border `var(--line)`, the last column right-aligned, `overflow-x: auto` around it. Class names start with `bold-wfp-`.

Unit tests: `old-links.test.ts`, `runs-model.test.ts`, `WorkflowRuns.test.tsx`.

## Part B: edits (Sonnet)

1. `App.tsx`: real routes `workflows`, `workflows/scheduled`, `workflows/runs`, `workflows/:workflowId`. Every address in the table uses
   one loader built on `movedPath` and `hashOf`; delete the repeated loaders and `runRedirect`. The flip of `/b/workflows` and the
   removal of `/b/tasks/recipes` as a page happen in this one change.
2. `bold-links.ts` (`boldRecipesLink` now gives `/b/workflows[/:id]`), `shell/framed-paths.tsx` (`recipesPath`), `BoldHome.tsx`
   (`?recipes=1`), `BoldStartJobFields.tsx`, `direct/DirectAssigned.tsx`, `repeating/RepeatingCells.tsx`, `repeating/repeating-helpers.tsx`,
   `BoldRecipes-helpers.tsx`, `routes/customizer/preview-pages.ts`: the new addresses. Leave `agent-page/AssignedTile.tsx` (task 7; its
   old links redirect) and `BoldRoom.tsx` (task 4).
3. `BoldRecipes.tsx`, `BoldRepeating.tsx`: `WorkflowsHeader` in place of `TasksHeader`. Designer: 220px list, the editor, the inspector
   at 340px (300px at 1280px and below), 16px from the rail. At 900px and below the list column goes and the inspector sits under the
   canvas, as today's narrow layout does. The library cards stay as Designer's start, because no workflow is chosen yet.
4. `BoldTasks.tsx` and `tasks-tabs/`: Tasks is the board only. Remove `TasksTabs` once nothing uses it, with proof; keep `TasksHeader`
   for the title and action. The five columns and "agents move their own tasks" stay.
5. Words: every visible "Recipe(s)", accessible names included, becomes "Workflow(s)" and "Repeating job" becomes "Schedule" in the
   files above, `BoldRecipeLibrary.tsx`, `BoldRecipeRoute/Workspace/Editor*`, `RecipesNav`, `RecipeSidePanels`, `RecipeSheet`, Start a job
   and `bold-search-model.ts`. Not `BoldRecipeText.tsx` (E1; task 7). Contract names, API paths, `?recipe=` and class names stay.
6. `shell/rail-items.ts`: Workflows, view `workflows`, `/b/workflows`, group 1, after Tasks, not in the phone bar; a loop-arrow icon in `shell/RailIcon.tsx`. `bold-shell-model.ts`:
   add the view. Scheduled keeps today's behaviour; the prototype's on/off switch is drawn only for schedules that can pause today.

## Tests

- Property (fast-check): for every row of the table with any id, query and hash, `movedPath` gives an address that `movedPath` itself
  leaves alone (one hop, no loop), and keeps every other parameter and the hash. Then walk `appRoutes` with a memory router: every old
  address in the overview's table reaches a page in one redirect.
- `took`: never negative, never "NaN", for any two dates.
- E2E: `bold-recipes-navigation.spec.ts` gains every old address; `bold-tasks-tabs.spec.ts` becomes `v2-workflows-tabs.spec.ts` with the
  same "the views don't move" assertion for Designer, Scheduled and Runs. At 1440, 1000 and 390px in both themes: tabs by keyboard, no
  sideways page scroll, and leaving an unsaved workflow still asks first. Reduced motion on.
- `themes-consent-workflow`, `coding-workflows` and `workflows` change only names and addresses.

- Shared unit files while task 4 runs beside this: this task owns `BoldShell-navigation.test.tsx`, `App.test.tsx`, `bold-links.test.ts` and
  `framed-paths.test.tsx`; task 4 owns `BoldShell-frame.test.tsx`, `BoldShell-side-panel.test.tsx` and `chats/*.test.tsx`.

**Ledger:** "an old address reaches its page in one redirect and keeps its query and hash" (PROPERTY-TESTED); "a workflow id is never
`scheduled`, `runs`, `new` or `lead-decides`" (the server makes every id as `wf-` and 8 hex digits, `workflows/definitions.ts:207`).

**Done when** no visible text in the files above says Recipe (the room, the agent page and `BoldRecipeText.tsx` follow in task 7), every
link in the overview's table except the Reports ones (task 6) works, Tasks shows only the board, and the three tabs match the prototype.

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
