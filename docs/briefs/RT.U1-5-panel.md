# RT.U1-5 — The panel: resize, full screen that resets, Results and Activity

Read `RT.U1-0-overview.md` first. **Goal:** the room's side panel can be dragged wider, hidden, or made full screen, and full screen
ends by itself when the person goes somewhere else. After tasks 2 and 4; side by side with task 6.
**Prototype:** `chat.js` `panelTabs()`, `panelBody()`, `panelHtml()`, the pointer code at lines 117–126 and `ACT.chat`; `core.js` `go()`;
`style.css` lines 143–151, 292–295. States: open at 460px, dragged, hidden ("Show panel" in the head), full, the sheet at 390px.

## Part A: new files (Haiku; complete as written)

`apps/web/src/bold/chats/panel-model.ts`, pure:
```ts
export type PanelMode = 'open' | 'full' | 'hidden'
export const PANEL_DEFAULT = 460
export const PANEL_MIN = 300
export const ROOM_MIN = 320
export const RESIZER = 6
/** The widest panel for a main area `main` px wide, with a chat list `list` px wide (0 when hidden). */
export function panelMax(main: number, list: number): number
export function clampPanel(width: number, main: number, list: number): number
/** The width after a key on the separator, or null when the key does nothing. */
export function panelKey(key: string, shift: boolean, width: number, main: number, list: number): number | null
/** Whether going from one address to the next ends full screen. */
export function endsFull(from: { pathname: string; search: string }, to: { pathname: string; search: string }): boolean
export function readPanelWidth(): number   // localStorage 'score.panel.width'; PANEL_DEFAULT when absent, unreadable or not a number
export function savePanelWidth(width: number): void // never throws
```
- `panelMax = Math.max(PANEL_MIN, Math.min(main - 420, main - list - RESIZER - ROOM_MIN))`. `clampPanel` rounds, treats a non-finite width
  as `PANEL_DEFAULT`, and keeps the result within `PANEL_MIN`…`panelMax`.
- `panelKey`: the panel is on the right, so ArrowLeft widens and ArrowRight narrows by 16px (64px with Shift); Home gives the minimum, End
  the maximum, Enter the default; every result is clamped; other keys give null.
- `endsFull`: true when the pathname differs, when any of `room, with, chat, job, message, ref` differs (absent and empty are the
  same), or when `work` changes to one of `workbench, code, screen, draft` or `file` changes while `work` is one of them (the viewer
  opens over the conversation, which full screen hides). False for anything else: `work=graph`, `work=results`, `jobs`, `open`, order.

`apps/web/src/bold/chats/PanelResizer.tsx`: `export function PanelResizer(props: { width: number; min: number; max: number; onWidth: (width:
number) => void; onReset: () => void; onKey: (key: string, shift: boolean) => boolean; rightEdge: () => number })`. A
`<div className="bold-panel-resizer" role="separator" aria-orientation="vertical" aria-label="Panel width" aria-controls="bold-side-panel"
aria-valuemin aria-valuemax aria-valuenow tabIndex={0}>`. Pointer down (main button only) captures the pointer and adds class `drag`; each
move calls `onWidth(rightEdge() - event.clientX)`; pointer up, cancel and lost capture end the drag. Double-click calls `onReset`. On
keydown, `onKey` returning true means the key was used: call `preventDefault`.

`apps/web/src/bold/chats/PanelTabs.tsx`: `export type PanelTab = 'results' | 'activity' | 'info' | 'graph'` and `export function
PanelTabs(props: { tabs: readonly { id: PanelTab; label: string; count?: number }[]; active: PanelTab; onPick: (tab: PanelTab) => void;
mode: PanelMode; sheet: boolean; onMode: (mode: PanelMode) => void; onClose: () => void; closeRef: RefObject<HTMLButtonElement | null> })`.
A `role="tablist"` named "Panel": tabs have `role="tab"`, `aria-selected`, `id="bold-panel-tab-<id>"`,
`aria-controls="bold-panel-body"`, and a roving `tabIndex`; ArrowLeft and ArrowRight move and pick, Home and End go to the ends. Then, when not
`sheet`: "Make the panel full screen" (⤢) or "Back to the chat" (⤡), and "Hide the panel" (⇥, not in full). When `sheet`: "Close side panel".

`apps/web/src/bold/chats/step-activity.ts`: `export type ActivityRow = { key: string; agentId: string | null; verb: string; target: string;
status: 'running' | 'ok' | 'error' }` and `activityRows(messages: readonly Message[]): ActivityRow[]`: every part with `kind === 'tool'`, in
message then part order. `key` is `` `${message.id}:${partIndex}` ``; `agentId` from `message.author` when its kind is `agent`; `target` is
`part.args`; `verb` from `stepVerb` in `../../routes/chat/step-model.ts` (task 2); a `running` call in a message that is not streaming is
`ok`.

`apps/web/src/bold/chats/ActivityTab.tsx`: `export function ActivityTab(props: { messages: readonly Message[]; agents: AgentSummary[];
older: boolean })`: a card titled "Every step in this chat"; per row `AgentGlyph` (`size="xs"`), mono verb, one-line target, status mark
with a hidden word. Empty: "No steps yet.". When `older`: "Steps of earlier messages show once you scroll up to them."

`apps/web/src/bold/chats/chats-panel.css`: resizer 6px, `cursor: col-resize`, `touch-action: none`, background `var(--line2)`, a 4×36px grip
in the middle, hover, drag and focus `#7c6cf2`. Panel background `var(--deep)`; tab row padding 10px 12px, gap 4px, border below; tab radius
999px, padding 5px 12px, 13px, active background `var(--ink)`, colour `var(--bg)`, 600; body padding 14px, gap 12px, scrolls. 900px and below:
no resizer, the panel is the fixed full sheet (`.bold-sidecol` as today). `[hidden]` on the list, the room column and the resizer
is `display: none`, whatever their own display. No transitions.

Unit tests for each model and component.

## Part B: edits (Sonnet)

1. `BoldRoom.tsx`: replace `panelShut`, `NARROW_GRAPH` and the 300/340px rules with `{ mode, tab, width }` in `chats/use-panel.ts`. Width is
   kept per device; the mode never is. Measure the main area with a `ResizeObserver` and clamp again when it or the list changes.
   Compare the previous and next `useLocation()` with `endsFull`: when true and the mode is full, set open. Leaving `/b` unmounts the
   room, so coming back starts open.
2. In full mode the list, the room and the resizer are `hidden` and **stay mounted**, so a half-typed message, a half-filled decision and
   the scroll position survive. The rail and its needs-you count stay visible. Escape in full screen returns to the chat unless a
   dialog or menu took it; focus goes to the full-screen button. At 900px and below full mode does not exist: it becomes the sheet.
3. `BoldRoomSidePanel.tsx`: `PanelTabs` with Results, Activity (count), Info, and Graph when the job has a run; Elsewhere stays a view of
   its own as today. Keep `id="bold-side-panel"`, its name, and the sheet's focus and `inert` behaviour.
4. Results: move `FilesAndResults` out of `ChatInfo.tsx` and `DirectInfo.tsx`; under it "Agents in this chat" (agent and status; no column
   without data) and, for an agent with a screen, "Watch" to `/b/screen/:id`. `?work=results` opens Results, `?work=graph` Graph, `?jobs=` Info.
5. Activity reads the messages the room has already loaded, through the same query definition; no new request.
6. The head's button is "Show panel" when hidden and "Results" at 900px and below.

## Tests

- Properties (fast-check): for any width, `main` ≥ 825 and list 0, or `main` ≥ 1105 and list 236, `clampPanel` stays within 300…max and
  leaves the room at least 320px; `panelKey` results are always within limits; `endsFull(a, a)` is false; changing only parameters
  outside the named list never ends full screen; changing any named one always does. `activityRows` keys are unique.
- Component: a half-typed message survives full screen and back; opening a file from Results in full screen shows the viewer.
- E2E `e2e/v2-panel.spec.ts`, dark and light, reduced motion on: 1440px: drag, reload keeps the width, double-click gives 460, keys work,
  full screen covers list and room and ends on picking another chat, a rail item and browser Back. 1000px: same, no list. 390px: the sheet
  opens from "Results", Escape and Close return focus. A waiting approval is unchanged after full screen, under a hostile look too.
- `themes-protection-*`, `themes-safety-*` and `bold-needs-you-*` keep their assertions.

**Ledger:** the width rule, "full screen ends when the chat or page changes", "full screen never unmounts the room".

**Done when** the panel does all of this by mouse, touch and keyboard and matches the prototype at the three widths in both themes.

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
