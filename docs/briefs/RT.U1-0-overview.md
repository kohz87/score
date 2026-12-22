# RT.U1 — Baseline UI: overview

PLAN RT.U1: the v2 shell from `docs/design/v2/` (icon rail, chat list, room, resizable panel with full screen that resets on
navigation, one-line steps, phone layout); Recipes become Workflows and Groups become Rooms, old links redirected. Done when
each changed screen matches the prototype at 1440, 1000 and 390px, keyboard and reduced motion work, and protected cards are
unchanged. Seven briefs, `RT.U1-1` to `RT.U1-7`. Web and e2e only: no server, contract, plugin or migration change.

Sources: `docs/design/v2/README.md` and `prototype/` (binding, decision 190), `docs/design/RT-runtime.md` 2.5 and 11.3,
decisions 183, 184, 189–194. **`docs/design/v2/OWNER-DECISIONS.md` does not exist** in this checkout or in git history; decisions
189–194 were used instead. If the file exists elsewhere, compare it with "Contradictions" before task 1 starts.

## Prototype against today

| Screen | Prototype | Today | Work |
|---|---|---|---|
| Navigation | 76px icon rail, 11px labels, four groups; phone: bottom bar of 4 + More | Top bar (`BoldShellFrame.tsx`), phone tab bar of 5 + links on top | Task 1 |
| Page frame | Centred 1200px; 860px for single columns; titles at one height | Page padding differs per screen | Task 1 sets it, 3, 6, 7 use it |
| Colour, type | `#111318` ground, Inter, JetBrains Mono | `#12131a`, Bricolage + Hanken | Task 1 (tokens) |
| Steps | One line per step: mark, verb, target, chevron; click opens it | A `<details>` card with a status word | Task 2 |
| Workflows | Own page: Designer, Scheduled, Runs | Tasks › Recipes and Tasks › Repeating; no list of runs | Task 3 moves two, adds Runs |
| Tasks | Board only | Board, Repeating, Recipes tabs | Task 3 |
| Chat list | 236px, Rooms and Direct, hidden at 1180px and below | "Groups" and "Direct", search, folds to a rail; a phone screen | Task 4 |
| Room | Head with agent chips, 820px column shared by messages and message box | Full-width column (3.27.1), owner line | Task 4 |
| Panel | 460px, drag to resize, full screen, Results / Activity / Sources / Page | Fixed 300px (Info) or 340px (Graph) | Task 5 |
| Needs you | Own 860px page, badge on the rail | Cards only inside each room; count on Chats | Task 6 |
| Reports | Own page | Settings › Usage | Task 6 moves it |
| Connectors | Own page: servers, tool levels, catalogue | Settings › Tools and triggers (tool servers) | Task 6 moves the servers |
| Agents | Cards; page with Persona, Instructions, Runs on | Cards; page with Personality, Model, Safety, Tools, Memory, Work | Task 7 |
| Settings | 230px list, 860px content | Same idea, other sizes; starts on Usage | Task 7 |
| Screens, Knowledge | Desks grid and viewer; notes with editor | Both exist | Frame only (task 1) |

**Only moves:** Recipes and Repeating to Workflows; Usage to Reports; tool servers to Connectors; Files and results from Info to
Results; needs-you cards (same components) onto a page as well. Graph, Info, take-over, replay and the viewer sheet stay.

## Later tasks: left out now, never a dead control

| Prototype shows | Needs | In RT.U1 |
|---|---|---|
| Code, Boards, Apps; Open in Code; Save as app | No PLAN task: owner to place | Not in the rail, no button |
| Shared browser, This computer, Settings › Computer | No PLAN task: owner to place | Not drawn |
| Page tab (sandboxed HTML), Save to Knowledge | No PLAN task: owner to place | Files keep opening in today's viewer sheet |
| Web / Files / Screen switches in the message box | R3 | Not drawn |
| Sources tab | R3/R4 (nothing records sources) | Not drawn |
| Time on each step, tokens per group | Contract field, R3 | Not drawn, never estimated |
| Tool levels per connector, catalogue, test | R3 | Connectors has one plain line saying where tools are managed today |
| Runs on: engine list, fallback models | R1b, R2 | Today's model section stays; no new control |
| Schedule from the message box; event and file triggers | R5 | Not drawn; Scheduled keeps today's schedules |
| Settings › Usage limits | R6 | Section not listed |
| Room status line "today $" | R6 | Not drawn |
| Undo these changes | R3 | Not drawn |
| Watch screen on a working group of steps (`chat.js:45`) | No PLAN task: owner to place | Not drawn |

Rule (RT-runtime 2.5): a whole section an engine lacks stays with one plain line; a single control it lacks is not drawn.

## Names and links

Visible words: Recipe(s) → Workflow(s); Repeating → Scheduled; Groups → Rooms; "team room" (the kind) → "room", while the default
room keeps its own name; Usage → Reports; Personality → Persona. Contract fields, API paths, `?recipe=`, CSS classes, file names
and `/run` stay as they are.

| Old address (query and #hash kept) | New |
|---|---|
| `/b/tasks/recipes`, `/b/recipes`, `/b/settings/recipes`, `/workflows`, `/now/flow/workflows`, `/b?recipes=1` | `/b/workflows` |
| The same five paths with `/:id` (also `new`, `lead-decides`) | `/b/workflows/:id` |
| `/b/tasks/repeating` (with `?agent=`, `?new=1`) | `/b/workflows/scheduled` |
| `/runs/:briefId`, `/b/runs/:briefId`, `/now/flow/:briefId`, and `/b?run=` for a run without a chat | `/b/workflows?run=:briefId` |
| `/reports`, `/b/settings/usage` (with `?tab=`, `?range=`, `?from=`, `?to=`) | `/b/reports` |
| `/b/settings/<unknown>` | `/b/settings/connections` |

`/b/workflows[/:id]` redirects to `/b/tasks/recipes` today; the direction flips in one task (3) so no loop can exist. Unchanged:
`/b/team/*`, `/b/watch/:id`, `/now/watch/:id`, `/now/routines`, `/now/*`, `/tasks/*`, `/chat/*`, `/team/*`, `/knowledge/*`,
`/settings/*`, `/terminal`, `/watch/:id`, `/attempts/:id`, `/u/*`, and every `/b?` parameter (`room job message with chat ref work
file jobs open note library command start recipe first run`). `/b/settings/tools` stays (triggers).

## Tests

**Change** (selectors, names, addresses; assertions as strong as before): unit `BoldShell-*.test.tsx` and `BoldShell-helpers.tsx`,
`App.test.tsx`, `framed-paths.test.tsx`, `bold-links.test.ts`, `preview-pages.test.ts`, `BoldRecipes-*`, `BoldRepeating-*`,
`BoldSettings-*`, `BoldUsage`, `BoldTools`, `chats/*.test.tsx`, `AssignedTile`, `DirectAssigned`. E2E `bold-shell`,
`bold-responsive`, `bold-tablet`, `bold-phone`, `bold-chats`, `bold-search`, `bold-tasks*`, `bold-recipes-*`, `workflows`,
`coding-workflows`, `routines`, `bold-usage`, `bold-settings`, `bold-layout-209`, `bold-thread-info`, `bold-update-banner`,
`bold-library-phone`, `readme-screenshots` and their helpers.

**Must not change:** `styles/protected.css`, `protected-setup.css`, `protected.test.ts`; existing entries of
`protected-surfaces.ts` and `guard-overlays.ts` (additions only); `themes/guard*.test.ts`; `ApprovalCard.tsx`,
`ApprovalRequests.tsx`, `QuestionCard.tsx`, `ExchangeRequests.tsx`, `RunSafetyRequests.tsx`, `PinCards.tsx`; assertions of
`bold-needs-you-*`, `bold-protection`, `themes-protection-*`, `themes-safety-*`, `themes-consent-*`, `themes-decisions`; every
fixed-bug and invariant test. Hostile-theme CSS in those specs may gain rail selectors, never lose one.
Screenshot baselines are re-recorded by the lead only, after the protected-card crops are compared.

## Order and ownership

1 Shell → 3 Workflows → 6 Needs you, Reports, Connectors → 7 Agents, Settings (also waits for E1 to merge).
1 Shell → 4 Chats → 5 Panel. 2 Steps depends on nothing, and must be merged before 5 (Activity uses its verbs).

| Side by side | Why it is safe |
|---|---|
| 1 and 2 | 2 touches only `routes/chat/` |
| 3 and 4 | 3 owns routes, links, Tasks, Workflows; 4 owns `BoldRoom.tsx`, `chats/`, room heads |
| 5 and 6 | 5 owns the panel and `BoldRoom.tsx`; 6 owns `App.tsx`, settings and the shell badge |

| File many would touch | Owner, in order |
|---|---|
| `App.tsx`, `shell/rail-items.ts`, `shell/RailIcon.tsx`, `bold-shell-model.ts` | 1, 3, 6 |
| `BoldShellFrame.tsx`, `shell/ShellRail.tsx`, `shell/MoreSheet.tsx`, `shell/shell-badge.test.tsx` | 1, then 6 (badge only) |
| `bold-responsive.css`, `BoldShell-helpers.tsx` (401 lines: split before adding) | 1, then 4 |
| `BoldShell-navigation.test.tsx`, `App.test.tsx`, `bold-links.test.ts`, `framed-paths.test.tsx` | 1, 3, 6 |
| `BoldShell-frame.test.tsx`, `BoldShell-side-panel.test.tsx`, `chats/*.test.tsx` | 1, 4, 5 |
| `bold-phone.spec.ts`, `bold-chats.spec.ts`, `bold-tablet.spec.ts` | 1, 4, 5; the count in `bold-phone` 6, merged after 5 |
| `BoldRoom.tsx`, `BoldRoomSidePanel.tsx`, `chats/*`, `bold-room-layout.css` | 4, 5 |
| `BoldSettings.tsx`, `BoldTools.tsx`, `BoldUsage.tsx` | 6, 7 |
| `agent-page/*`, `BoldAgent.tsx`, `BoldRecipeText.tsx`, `routes/team/*`, `room/TeamDialogs.tsx` | E1, then 7 |

`docs/CODEMAP.md` and the two v2 ledgers are appended to by every task; the lead merges one branch at a time. A rail item is added
by the task that adds its page. Inside a brief, part A (new files) comes before part B (edits); since 22 December one Opus 5.6 agent does both, and part B
writes the new e2e specs, because they need the finished markup. Wording is mixed (Recipe and Workflow) between tasks 3 and 7. The
lead runs tests, e2e and the prototype comparison, then the one review for the batch.

## Decisions taken here (say so if wrong)

- **Phone starts at 600px** (prototype), not 860px. From 601px there is the rail; at 900px and below the panel is a full sheet.
  Page-content rules at 860px (cards in one column) stay; only shell, room and touch-size rules move.
- **Search and Terminal** have no place in the prototype. Both become rail items in the last group and tiles in More; ⌘K and
  Ctrl+` stay. The "Y" avatar did nothing and goes.
- **Settings on a phone** is inside More in the prototype, but a theme-safety test needs it directly in the bar. While a custom
  look is worn the bar also shows Settings; in Score's own look it matches the prototype.
- **Panel tabs** are Results, Activity, Info, and Graph when the job has a run. Info is not in the prototype but holds members,
  workspace and jobs, which have no other home.
- **New room** at 1180px and below (list hidden) moves to the room's ⋯ menu; the prototype has no way there.

## Contradictions

1. Panel width: the prototype allows `main − 420`, which with the 236px list leaves the room 178px at 1440 although its own minimum is
   320px. Task 5 also keeps 320px for the room.
2. The approval card's amber look and "Always for this job" button against "protected cards are unchanged" (RT.U1): today's cards stay.
3. Agents as plain coloured circles against colour + shape (AGENTS.md, decision 184): `AgentGlyph` stays.
4. Needs-you count on its own rail item against decision 184 (count on Chats): the prototype wins from task 6.
5. Repeating and Recipes under Tasks (decision 183) against Workflows: decision 190 is later, so the prototype wins.
6. Tasks: "drag a card", four columns; today agents move their own tasks and In review is a fifth column. Both kept as today.
7. README: tool screens start 16px from the rail at one title height; the designer header uses 18px, `.view` 18px, `.subhead` 14px.
   16px and one title height are used.
8. Persona and Instructions are two texts; Codex has one ("Personality and instructions", RT-runtime 2.5). Task 7 follows 2.5.
