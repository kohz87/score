# RT.U1-4 — Chats: Rooms and Direct, the room head, one 820px column

Read `RT.U1-0-overview.md` first. **Goal:** the chat list, the room head and the message column match the prototype, and one layout
serves every width. After task 1; side by side with task 3 (which owns `App.tsx`, `bold-links.ts` and `direct/DirectAssigned.tsx`).
**Prototype:** `chat.js` `chatList()`, `V.chats`; `style.css` lines 99–113, 138–142, 157, 291, 301, 310. States: a room with a waiting
approval; a direct chat; the list hidden at 1000px; the phone.

## Stage 0: audit and split (Sonnet; its own diff, moves only)

`BoldRoom.tsx` (390 lines) gets more state in task 5, so split it first: old-address handling (`?note=`, `?library=`, `?run=`,
`?jobs=`) to `chats/use-room-links.ts`; sheet focus and Escape to `chats/use-room-sheet.ts`. No behaviour change. Hand this diff to the
lead before stage 1. `LoadedTeamRoom.tsx` (448 lines) must not grow: this task changes it only by removal.

## Part A: new files (Haiku; complete as written)

`apps/web/src/bold/chats/ChatSelect.tsx`
```ts
import type { ChatEntry, ChatLists } from './chat-model.ts'
// ChatEntry: { kind: 'group' | 'direct'; id: string; name: string; unread: number; needsYou: boolean; everyone: boolean; … }
// ChatLists: { groups: ChatEntry[]; directs: ChatEntry[] }
export function chatOptionLabel(entry: ChatEntry): string
export function ChatSelect(props: { lists: ChatLists; selected: string | null; onPick: (entry: ChatEntry) => void })
```
A `<select className="bold-chat-select" aria-label="Chat">` with `<optgroup label="Rooms">` and `<optgroup label="Direct">` (an empty
group is left out). An option's value is `` `${entry.kind}:${entry.id}` ``, the same form as `selected`. Label: `# name` for a room, `@
name` for a direct, then ` · needs you`, or ` · N unread` when nothing needs you and `unread > 0`. When `selected` is null or not in the
lists, a first disabled option "Choose a chat" is selected.

`apps/web/src/bold/chats/AgentChips.tsx`: `export function AgentChips(props: { agents: AgentSummary[]; memberIds: readonly string[] })`.
A `<div className="bold-room-chips" role="group" aria-label="Agents in this chat">` with one `Link` (react-router) per member found in
`agents`, to `` `/b/agents/${encodeURIComponent(agent.id)}` ``: `<AgentGlyph agent={agent} size="xs" bare decorative
mood={agentMood(agent)} />`, `agentDisplayName(agent)`, then `agentStateLabel(agent)` in `.bold-room-chip-state`. While
`agent.status === 'working'` the link has `style={{ borderColor: agentNameColor(agent) }}`. Members not in `agents` are skipped.
Imports: `AgentGlyph` from `../../components/AgentGlyph.tsx`; the four helpers from `../bold-agents.ts`; types from `@score/contract`.

`apps/web/src/bold/chats/RoomHead.tsx`, layout only:
```ts
export function RoomHead(props: {
  kicker: ReactNode      // "Room · 4 agents", or "Direct chat" with the privacy note
  title: string; titleColor?: string; badge?: ReactNode
  select: ReactNode      // ChatSelect when the list is hidden, else null
  chips: ReactNode; menu: ReactNode
  panel: { label: string; expanded: boolean; onOpen: () => void; ref?: RefObject<HTMLButtonElement | null> } | null
})
```
`<header className="bold-room-head">`: first block (min-width 160px) holds the kicker (12px, muted) above `<h1 className="roomtitle"
data-phone-chat-title tabIndex={-1}>` and the badge; then select, chips, menu, and the panel button (`aria-expanded`,
`aria-controls="bold-side-panel"`) when `panel` is not null.

`apps/web/src/bold/chats/chats-v2.css`, under `[data-ui='bold']`. List: 236px, padding 14px 10px, right border `var(--line2)`, gap 4px.
Row: padding 7px 10px, radius 10px, name on one line with ellipsis, `.on` background `var(--field)`, hover `var(--panel)`. Head: padding
12px 20px, bottom border `var(--line2)`, gap 12px, wraps; h1 20px. Chip: 12px, radius 999px, padding 3px 10px 3px 4px, 1px `var(--line)`,
background `var(--panel)`. Column: `--side: max(20px, calc((100% - 820px) / 2))` as the side padding of the stream **and** of the message
box, both with `scrollbar-gutter: stable`, so their edges line up. Your own message: right-aligned, at most `min(560px, 85%)`, background
`var(--field)`, radius 14px, padding 9px 13px. Message box: radius 16px, padding 10px 12px; status line 11px mono, centred. Media: 1180px
and below hides the list; 600px and below: head 10px 14px, chips hidden, stream padding 14px, message box 0 10px 10px.

Unit tests: `ChatSelect.test.tsx`, `AgentChips.test.tsx`, `RoomHead.test.tsx`.

## Part B: edits, stage 1 (Sonnet)

1. `ChatList.tsx`: "Rooms" with a + ("New room") and "Direct"; rows as in the prototype with today's glyphs, unread count and the protected
   "needs you" pill; the line "A room is the whole team on one job. A direct chat is you and one agent."; keep the search field.
   Remove the folded rail and its stored key, with proof and with its own tests. Leave `bold-chat-rail-item` in the protected list and
   name it in the report; the lead decides.
2. `BoldRoom.tsx`: use `PHONE`, `SHEET` and `NO_LIST` from `bold-shell-model.ts`. The list shows above 1180px. **`/b` always opens a chat**
   (the default room) at every width: remove `showList`, `chatKept` and "Back to chats", with proof; `?open=1` is accepted and ignored.
   The side panel is a sheet at 900px and below.
3. In `chats/use-room-links.ts` a run without a chat goes to `/b/workflows?run=…` (it works before and after task 3).
4. `room/RoomTitle.tsx`, `direct/DirectHeader.tsx`, `direct/DirectChatBar.tsx`: use `RoomHead` for every width; delete `ChatPhoneBar` and
   `DirectPhoneBar` with proof. Kicker "Room · N agents" ("1 agent" for one); owner and workspace stay in Info. A direct chat keeps
   `PrivacyNote` in the kicker (protected). The ⋯ menu, the quota pill, the archived badge and the screen shortcut stay.
5. Below 1180px `RoomMenu` gets "New room…", which opens the existing dialog. Don't edit `room/TeamDialogs.tsx` (E1; task 7).
6. Remove the replaced rules from `chats-layout.css`, `chats-list.css`, `chats-conversation.css` and `bold-room-layout.css`. In room and
   chat CSS, and the room rules task 1 left at 860px in `bold-responsive.css`, the 860px rules become 600px (phone shape) or 900px (sheet); list each one with the choice.

Message box: no Web/Files/Screen or Schedule buttons and no "today" figure (overview, later tasks). `ContextBar` keeps what it shows.

## Tests

- Property (fast-check): `ChatSelect` holds every chat exactly once, and picking an option calls back with that entry, for any lists.
- Unit: every `/b?` parameter in the overview still opens what it did (`room, job, message, with, chat, work, file, jobs, command`).
- E2E `e2e/v2-chats.spec.ts`, dark and light: 1440px: list 236px; stream and message box share left and right edges (±1px) and are at
  most 820px wide. 1000px: no list; the select shows the open chat and switches by keyboard. 390px: `/b` opens the default room, select
  in the head, no chips, no sideways scroll. Focus is visible everywhere. Reduced motion on.
- Needs-you cards sit in the column unchanged: `bold-needs-you-*`, `themes-protection-*` and `themes-decisions` pass with the same
  assertions. `bold-chats`, `bold-phone` and `bold-tablet` are rewritten for the new layout; name each assertion dropped with its feature.

- Shared unit files while task 3 runs: this task owns `BoldShell-frame.test.tsx`, `BoldShell-side-panel.test.tsx` and `chats/*.test.tsx`
  (split `chats.test.tsx`, 431 lines, before adding); not `BoldShell-navigation.test.tsx` or `App.test.tsx`.

**Ledger:** "the message box and the messages share both edges"; "every listed chat can be opened at every width".

**Done when** rooms and direct chats match the prototype at the three widths in both themes and nothing in the ⋯ menu or Info was lost.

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
