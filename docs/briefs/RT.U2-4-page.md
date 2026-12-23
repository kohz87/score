# RT.U2-4 - The page: canvas, mouse, live

Read `RT.U2-0-overview.md` first, then the prototype: `make.js` from `// Boards`, `style.css` (`.btools`, `.bitem`, `.bby`). **Goal:** the prototype's page, exactly, on live data.
**Size 2.5 h. Review: light.** Starts after 1, beside 2, against the contract with a handed-in `fetch`. All files are new, under `apps/web/src/bold/boards/`.

## Files
1. **`board-model.ts`**, pure: the server's board, the person's own changes that have no answer yet on top, and what is being dragged on top of that. `received(changes)` by number: a gap means "ask for `since`", a known number is ignored.
2. **`use-board.ts`**: loads, listens to `board.changed`, sends changes one batch at a time, sends again with the same `changeId` after a lost answer. On reconnect it asks for `since`.
3. **`BoardsPage.tsx`**: head with "Boards", the select, "agents can draw here too"; the tool row (+ Sticky, + Box, + Frame, → Connect, Delete, Undo, −, 100%, +, Export); canvas; side panel 250px.
4. **`BoardCanvas.tsx`**, `BoardItemView.tsx`, `board-geometry.ts` (`edgePoint` as in the prototype), `boards.css` (tokens only, prefix `board-`).
5. **`BoardMenu.tsx`**: "New board…", "Rename…", "Delete…" at the end of the select; delete asks and names the board.
6. **`AskToDraw.tsx`**: the text field, "Ask designer". A select beside it when more than one agent may draw; the first choice is the one asked last. None may: "Turn on Score's tools for an agent first", with the link.

## Behaviour
- Values from the prototype: canvas 1400×900 that grows with its items, 20px dots, sticky 170×80, frame 260×200 dashed, drag from 3px, never under 0, zoom 0.5 to 1.6 in steps of 0.1. Spacing from RT.U1-8.
- A drag sends **one** `move` when the button is let go. While one drags, somebody else's move of that card is not shown until then.
- A double click edits. Saved on blur; Escape gives up. While editing, an incoming text of this card doesn't touch the field.
- `conflict`: the card shows "builder changed this meanwhile", both texts, "Keep mine", "Keep theirs". What was typed stays until one is chosen, also after leaving the page (session storage).
- `gone`: "builder deleted this card. Put it back with your text?"
- Two clicks connect; the button is amber and says "Click the first card", then "Now click the target".
- Each card has its author with `AgentGlyph` (colour and shape) or "you".
- Empty, loading and failed as on the other pages (`LoadProblem`). Without a connection: "Not connected. Your last 2 changes are sent when it is back."
- Text is always drawn as text, never as HTML.
- At 1180px and under the side panel goes, as in the prototype; touch: a drag moves the card, two fingers the canvas.

## Tests (`*.test.ts(x)` beside the files)
- **Property:** random arrivals of answers and events in any order, doubled and with gaps: the model ends at the server's board, and one's own unsent changes are never lost.
- **Property:** two `use-board` copies on one scripted server: equal at the end.
- Text of 2,000 characters, `<script>`, right-to-left marks: shown as text.
- The first width under 1180 and one at 390: nothing overlaps.

## Invariants
`U2-4a`: what a person typed is on the server or still on the screen (PROPERTY-TESTED). `U2-4b`: an event never moves a card that is being dragged (PROPERTY-TESTED).

## Bugs that could come back
A click lost because the row was drawn anew (NEW pictures-8); a listener of the page just left still answered (NEW e2e-2); buttons over text (NEW U1-14b).

## Out of scope
Rail and route (6), keyboard, undo and export (5): their buttons are there and disabled.

**Done when** the page beside the prototype shows no difference but the ones the overview lists.

**Rules:** the block at the end of `RT.U2-0-overview.md`, word for word.
