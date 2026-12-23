# RT.U2-5 - Keyboard, undo, export

Read `RT.U2-0-overview.md` first. **Goal:** the whole page without a mouse, an Undo that hurts nobody, and three kinds of export.
**Size 2 h. Review: full** (export of text that agents wrote). Starts after 4. Beside 3. New files under `apps/web/src/bold/boards/`; edits only in 4's files.

## Keyboard (`board-keys.ts`, pure: key and state give an act)
| Key | Does |
|---|---|
| Tab, Shift+Tab | next, previous item, in reading order (top to bottom, then left to right) |
| Arrows; with Shift | move by 10; by 1 |
| Enter; Escape | edit the text; stop editing, leave Connect, let go |
| Delete, Backspace | delete the selected item or connection |
| C, then Tab and Enter | connect with the item reached |
| S, B, F | new sticky, box, frame, ready to type |
| Ctrl/Cmd+Z | Undo |
| +, −, 0 | zoom; 100% |

- No key does anything while text is edited or a dialog is open. The canvas is one stop in the page's own Tab order: Escape, then Tab leaves it.
- Arrow keys held down become one `move`, sent 400 ms after the last one (clock handed in).
- A screen reader hears each item as "Sticky, Launch on Friday, by builder, connected to Upgrade page", and each result ("Moved", "Deleted. Undo with Control Z"), politely.
- Connections can be selected (a click within 8px, or Tab after the items), so that they can be deleted; the prototype can only delete cards.

## Undo (`undo-list.ts`)
The last 30 of one's own acts on this board in this tab, by their numbers. It calls the undo route. Refused: the sentence of the server as a notice, and that act leaves the list. "Undo what designer drew" appears for one minute under the panel after an agent's run changed the board.

## Export (`export-*.ts`, pure)
- **Mermaid:** `flowchart LR` as in the prototype, frames left out. Text goes between quotes with `"`, `<`, `>`, `&`, `#`, backticks and line breaks written as Mermaid's own codes; ids are made new (`n1`, `n2`), never taken over.
- **SVG:** drawn from the data, not copied from the page: only `rect`, `line`, `text`, `tspan`, `marker`. Text is escaped; no links, styles or scripts. Fonts by name with a fallback.
- **PNG:** the same SVG through an `Image` and a canvas, twice the size, at most 8,000 pixels a side; bigger: a sentence and a smaller scale.
- The dialog is the prototype's, with "Copy", "Download SVG" and "Download PNG". File name from the board's name, cleaned.

## Tests
- **Exhaustive:** every key in every state (nothing chosen, item, connection, editing, connecting, dialog open).
- **Property:** random board texts, hostile ones included: the SVG parses as XML, holds only the five elements, and its text equals the board's; every Mermaid line has the shape of a node or an arrow.
- **Property:** random acts of two people with undos: with 2's rules, the other's items are as they left them.
- e2e belongs to 6.

## Invariants
`U2-5a`: every act of the mouse has a key (PROVEN (exhaustive)). `U2-5b`: exported files hold no code from a board (PROPERTY-TESTED). `U2-5c`: undo names one's own acts only (PROPERTY-TESTED).

## Bugs that could come back
A shortcut that stayed alive after leaving its page (NEW e2e-2).

## Out of scope
Redo, choosing several items, import.

**Done when** a board is made, filled, connected, corrected and exported without a mouse.

**Rules:** the block at the end of `RT.U2-0-overview.md`, word for word.
