# RT.U2-6 - Join: rail, wiring, sample, e2e

Read `RT.U2-0-overview.md` first. **Goal:** Boards is on, and the "Done when" of the overview is shown in real browsers.
**Size 1 h. The lead. Review: full** (the batch's one review). Starts after 2 to 5.

## Edits
1. `apps/web/src/bold/shell/rail-items.ts`, `RailIcon.tsx`, `bold-shell-model.ts`, `App.tsx`, `bold-links.ts`: "Boards" after Knowledge, `/b/boards` and `/b/boards/:id`; also in the phone's "More" sheet.
2. `app-routes-collaboration.ts`: the routes. `start-server*.ts`: the handler's dependencies and the daily tidy.
3. `reset-history` retires open work, not content (`history-reset-work.ts`): boards stay, and a test says so. A removed agent's name stays on its cards.
4. Sample content in fake mode: the prototype's "Release 2.4 plan", drawn by `lead`, `builder` and `designer`; one other board that is empty. The scripted agent answers "draw" with three connected cards.
5. `docs/SETUP.md`: nothing. README: one screenshot (fake mode).

## Tests (`e2e/v2-boards.spec.ts`)
- Two browser windows and the scripted agent work on one board; one window goes offline for some changes and comes back: all three are equal, and equal to `GET /api/boards/:id`.
- Both windows edit one text: the second sees both and keeps its own; the first one's is in the history.
- The keyboard path from an empty board to an exported SVG.
- Undo in one window while the other works.
- Dark and light, 1440, 1100 and 390 wide: pictures beside the prototype.

## Then
Full check, fixes, one review, fixes, touched tests again. TASKLOG, CODEMAP, both ledgers. Report the measured time from a change in one window to the other: under 200 ms on this computer is wanted.

## Invariants
`U2-6a`: `reset-history` changes no board (PROVEN (exhaustive): the four tables before and after).

## Bugs that could come back
A rail item whose page needs a reload; the badge test of the rail counts items (`shell-rail-badge.test.ts`).

**Done when** the overview's "Done when" passes three times in a row.

**Rules:** the block at the end of `RT.U2-0-overview.md`, word for word.
