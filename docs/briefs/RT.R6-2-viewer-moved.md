# RT.R6-2 - The screen viewer moves out of `hermes/`

Read `RT.R6-0-overview.md` first. **Goal:** the code that reads a screen over RFB belongs to Score and knows nothing of Hermes; Hermes' part is one small file that says where its socket is and who holds its lease.
**Size 1 h. Review: light** (a move, then one small cut). Starts after 1. Beside 3, 4, 5. Paths are under `apps/server/src/`.

## Part A: a pure move, a change of its own
| From `hermes/live/` | To `desks/view/` |
|---|---|
| `bot-screen-protocol.ts` (345 lines) | `rfb-session.ts` |
| `bot-screen-png.ts` | `png.ts` |
| `bot-screen-types.ts` | `types.ts` |
| `bot-screen-screens.ts` (276 lines) | `screens.ts` |
| `bot-screen.ts` (barrel) | deleted; its importers name the files |

`bot-screen-lease.ts` stays in `hermes/live/`: it reads Hermes' `lease.json`. The tests move with their code (`apps/server/test/desks/view/`), `bot-screen-buffer.fixed-bugs-5.test.ts` included, with their paths in `docs/bugs/*.md` and `docs/invariants/*.md` corrected in the same change: `pnpm structure:check` fails otherwise. These ledger lines are the one exception to "the lead edits the ledgers": report them.
**Proof:** a line comparison that shows only moves and import lines. **Audit first:** is an export used by nobody? List it with proof, remove it in the same step, separately shown.

## Part B: the cut
`BotScreens` takes `profileHome` and builds `<home>/bot-desktop/rfb.sock` and reads the lease itself. Replace both by one thing handed in:
```ts
export interface ScreenPlace { folder: string; socket: string }
export interface ScreenSource {
  /** Where the screen of this id is, or why there is none. */
  place(id: string): Promise<ScreenPlace | { state: 'off' | 'sandboxed' | 'unavailable'; reason?: string }>
  /** Who holds it now. */
  lease(id: string): Promise<LeaseView>
}
```
- `hermes/live/bot-screen-source.ts` (new, small): today's rules for Hermes: the profile's folder, `sandboxed`, `readLease`. `LeaseView` moves to `desks/view/types.ts`.
- `screens.ts` keeps every safety check it has: the folder and the socket belong to Score's user, no links, mode, the first frame before an answer, the limit on unread bytes, input only during a take-over whose lease still names it.
- The names `BotScreens`, `BotControl` stay: renaming is noise here.
- `live-port-lifecycle.ts` and whoever builds `BotScreens` pass the Hermes source. `BotTakeovers` isn't touched: task 7 owns it.

## Tests
- All existing tests of the viewer and of the take-over: unchanged but for import paths and the way the source is handed in. List every other changed line in the report.
- New, `screens-source.test.ts`: a made-up source: `place` changes between two calls (the old connection is closed, no picture of the old screen is given for the new one); `lease` throws (treated as "a person holds it", as an unreadable file is today).
- **Property:** the RFB reader over random cuts of a recorded stream gives the same pictures. If such a test exists, name it; don't write a second one.
- Hermes' route tests (`apps/server/test/http/bot-screen.test.ts`) unchanged.
- Static: nothing under `desks/` imports from `hermes/`. Add it to the boundary check that exists for `hermes/` paths and report the line.
- Report: lines moved, lines changed, time of one frame of 1440×900 before and after.

## Invariants
`R6-2a`: the viewer knows no engine (PROVEN (static check)). `R6-2b`: a lease that can't be read counts as held by a person (PROPERTY-TESTED; today's rule, now for every source).

## Bugs that could come back
Polls during the first connect got an empty frame (`fixed-bugs-5`, the row on "Bot Screen polls arriving during the first connect"); a linked or foreign folder was followed (the next row); unread input grew without end (the row after it); the routes asked Hermes' list instead of Score's.

## Out of scope
Score's own desks (3), the lease (7), the web pages, new functions of the viewer.

**Done when** the Hermes screens work as before and `desks/view/` has no Hermes in it.

**Rules:** the block at the end of `RT.R6-0-overview.md`, word for word.
