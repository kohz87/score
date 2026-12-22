# RT.U1-1 — The shell: icon rail, phone bar with More, tokens, page frame

Read `RT.U1-0-overview.md` first. **Goal:** the top bar goes; a 76px icon rail (desktop) and a bottom bar with More (phone) take
its place, with the prototype's colours, font and page frame. Every page keeps working at its present address.
**Prototype:** `core.js` `NAV`, `rail()`, `moreSheet()`; `style.css` lines 8–38, 73–79, 283–288, 303–311. Any view, dark and light.

## Part A: new files (Haiku; complete as written, open nothing else but `BoldIcons.tsx`)

`apps/web/src/bold/shell/rail-items.ts`
```ts
import type { View } from '../bold-shell-model.ts'
export type RailItem = { view: View; label: string; to: string; group: 1 | 2 | 3 | 4; phone: boolean }
export const RAIL_ITEMS: readonly RailItem[]
export function railGroups(items: readonly RailItem[]): RailItem[][] // groups in order 1..4, empty ones left out
```
Items: Chats `room` `/b` 1 phone; Tasks `tasks` `/b/tasks` 1 phone; Knowledge `knowledge` `/b/knowledge` 2; Screens `screens`
`/b/screens` 3 phone; Agents `agents` `/b/agents` 3; Settings `settings` `/b/settings` 4. Later tasks add lines.

`apps/web/src/bold/shell/RailIcon.tsx`: `export function RailIcon(props: { view: View })`, a `Record<View, ReactNode>` lookup, so a view
without an icon fails typecheck. From `../BoldIcons.tsx`, each with `size={16}`: `room` RoomIcon, `knowledge` BookIcon, `screens`
ScreenIcon, `agents` TeamIcon, `settings` GearIcon. `tasks` is a new 16px line icon, a 2×2 grid of squares (24px viewBox, no fill,
`currentColor`, stroke 1.8, `aria-hidden`). Tasks 3 and 6 add a loop arrow, a flag, a bar chart and a plug the same way.

`apps/web/src/bold/shell/ShellRail.tsx`
```ts
type NavProps = {
  view: View; badge: string | null; chatsLabel: string; inert: boolean
  terminal: { on: boolean; toggle: () => void } | null   // null: the server offers none
  searchOpen: boolean; onSearch: () => void; searchRef: RefObject<HTMLButtonElement | null>
  onGo: (to: string) => void
}
export function ShellRail(props: NavProps): JSX.Element      // <nav className="bold-rail" aria-label="Main">
export function ShellTabBar(props: NavProps): JSX.Element    // <nav className="bold-tabbar" aria-label="Main">
```
- Rail, top to bottom: `<button className="word" aria-label="Score, go to the team room">score</button>` to `/b`; groups 1–3 with
  `<div className="bold-rail-div" aria-hidden />` between them; `<span className="bold-rail-space" />`; then Search
  (`aria-haspopup="dialog"`, `aria-expanded`, title "Search (⌘K)"), Terminal when offered (`className` includes
  `bold-terminal-btn`, `aria-keyshortcuts="Control+\` Meta+\`"`), and group 4. Settings has class `gear` and `data-protected="raised"`.
- Each item is a `<button type="button">`: icon (`aria-hidden`), then the label. Active: class `on` and `aria-current="page"`.
- The Chats item has `aria-label={chatsLabel}` and, when `badge` is not null,
  `<span className="bold-nav-count" data-protected="inline-flex">{badge}</span>` (`bold-tab-count` in the tab bar).
- Tab bar: the items with `phone: true`, then More (`aria-haspopup="dialog"`, `aria-expanded`, `data-protected="raised"`), then a
  Settings button with class `bold-tab-settings` and `data-protected="raised"` (CSS shows it only under a custom look).

`apps/web/src/bold/shell/MoreSheet.tsx`: `export function MoreSheet(props: { view: View; terminal: boolean; onGo: (to: string) =>
void; onSearch: () => void; onTerminal: () => void; onClose: () => void })`. A native `<dialog className="bold-more" aria-label="Go
to">` opened with `showModal()` in an effect (set the `open` attribute when jsdom has no `showModal`). Head "Go to" and Close; a
4-column grid of every rail item, Search, and Terminal when offered. Settings has `data-protected="raised"`. A pick calls
`onClose` and then its action. Escape and a click on the backdrop close it; focus returns to the opener natively.

`apps/web/src/bold/shell/shell-rail.css`, every selector under `[data-ui='bold']`. Rail: 76px, `position: sticky; top: 0; height:
100dvh`, background `var(--rail)`, right border `var(--line2)`, padding 14px 0, column, gap 2px, `overflow-y: auto`. Wordmark 17px/700,
letter-spacing −.02em, 8px below. Item: 68px wide, padding 6px 0, radius 12px, 11px, `var(--muted)`, icon 16px in an 18px row, gap
2px; hover ink; `.on` background `var(--field)`, ink, 600. Divider 34×1px, margin 6px 0. Count: absolute, top 2px, right 8px,
background `var(--you)`, `#111`, 10px/700, radius 8px, padding 0 5px. Tab bar (≤600px only): fixed to the bottom, z-index 40, row,
space-around, padding `6px 4px calc(6px + env(safe-area-inset-bottom, 0px))`, items min 44×44px, 10px. More grid: 4 equal columns, gap
6px, padding 12px. `:focus-visible` has a 2px outline. No animation.

`e2e/shell.ts`: `goTo(page, label)` (presses the item in nav "Main"; on a phone through More when it is not in the bar),
`openSearch(page)`, `shellNav(page)`. Unit tests `shell/rail-items.test.ts` and `shell/ShellRail.test.tsx`.

## Part B: edits (Sonnet)

1. `BoldShellFrame.tsx`: replace the header, the inline nav and the tab bar with the parts above inside `.bold-frame` (a row; a
   column-reverse on phones). Keep the search, terminal, start-job, look, `fit` and preview logic. `inert` when `sheetOpen` at any
   width. If the file stays over 300 lines, move the badge text into `shell/needs-badge.ts` (move only).
2. `bold-shell-model.ts`: `PHONE = '(max-width: 600px)'`, `SHEET = '(max-width: 900px)'`, `NO_LIST = '(max-width: 1180px)'`.
3. `tokens.css`, dark/light: `--bg #111318/#f6f7f9`, `--panel #1a1d24/#ffffff`, `--deep #14161b/#ffffff`, `--field
   #262b35/#e6e9ef`, `--line #2a2f39/#d9dde4`, `--ink #e8eaee/#1d1f24`, `--ink2 #c3c8d1/#3d424c`, `--muted #9aa1ad/#626875`,
   `--hi-bg`/`--hi-ink` from ink and bg; new `--rail #0b0d11/#eceef2`, `--line2 #1f232b/#e3e6ec`, `--you #e0a526`. Fonts: `--font-d`
   and `--font-b` Inter. Map the new tokens in `bold-theme.css` for custom looks.
4. `main.tsx`: import `@fontsource/inter` 400, 500, 600, 700 (already a dependency at 5.3.0, licence OFL-1.1). Keep the other fonts:
   classic parts and protected text use them.
5. `bold-base.css`, `bold-topbar.css`, `bold-responsive.css`, `bold-fit.css`: remove the top-bar rules; `.main` fills the row and
   gets the frame `padding: 18px max(24px, calc((100% - var(--frame, 1200px)) / 2)) 28px`; `20px 16px` plus the bar's height on
   phones; h1 28px/1.1 (26px on phones). In these files the phone and touch-size rules move from 860 to 600px, **except the room's**
   (`.bold-sidecol`, `.sideclose`, `.roomgrid`, `.roomhead`, `.stream`): they stay at 860px until task 4, because `BoldRoom.tsx` does.
   The room and the Customizer keep a full-width frame.
6. `themes/guard-overlays.ts`: add `.bold-rail` and `.bold-more`. Remove nothing. The look banner's offset follows the 600px bar.
7. Tests: write the e2e spec below; point the existing specs at `e2e/shell.ts`; the matchMedia stub in `BoldShell-helpers.tsx` answers
   all phone queries. `bold-tablet.spec.ts` (768 and 820px) now expects the rail. The Chats badge tests move to their own file,
   `shell/shell-badge.test.tsx`, so task 6 can change them without touching what tasks 3 and 4 edit.
8. The new colours, font and rail change every screenshot baseline: the lead re-records them after this task, protected-card crops first.

**Between tasks:** `BoldRoom.tsx` still uses 860px for its own phone layout until task 4; at 601–860px that layout sits beside the rail.

## Tests

- Property (fast-check): `railGroups` keeps every item exactly once and in order, for any subset of items.
- E2E `e2e/v2-shell.spec.ts`, at 1440, 1000 and 390px, dark and light: rail width 76, item width 68, page title at one height on Tasks,
  Agents and Screens, no sideways scroll; Tab reaches every item in reading order with a visible focus; Enter opens it; on a
  phone More opens, Escape closes it and focus returns to More; the same with reduced motion.
- Must pass with unchanged assertions: `themes-protection-way-back`, `themes-safety-*`, `themes-boundary`, `bold-protection`. Where
  their hostile CSS names `.gear` or `.bold-tabbar`, add `.bold-rail` and `.bold-more` equivalents.

**Done when** no top bar is left at any width, every page is reachable by mouse, keyboard and touch, the shell matches the prototype
at the three widths in both themes, and the theme-safety specs pass.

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
