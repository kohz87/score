# RT.U2-2 - Changes in order: store, routes, event

Read `RT.U2-0-overview.md` first, then `hub/ingest.ts` and `domain/score-tasks/`. **Goal:** any number of writers, one order, nothing lost.
**Size 2 h. Review: full** (stored data). Starts after 1. Beside 4. Paths are under `apps/server/src/`.

## Part A: new files

**1. `domain/boards/apply.ts`**, pure: `applyChange(board, change, by): { board, result, before }`. The rules:

| Two do this at once | What happens |
|---|---|
| move and text of one item | both stay: they are different fields |
| move and move | the later number wins; both are in the history |
| text and text | the second names an old `baseRev`: `conflict` with the text that is there and its author. Nothing is overwritten and nothing thrown away: the browser keeps what was typed |
| delete and anything | delete wins; the other gets `gone` |
| connect to an item deleted meanwhile | `gone` |
| the same connection twice | the second is `applied` with the first one's number |

Deleting an item deletes its connections in the same change; `before` holds them all.

**2. `domain/boards/store.ts`**, the only SQL on the four tables. `changeBoard(sqlite, boardId, requests, by, runId, now)` in one transaction: known `changeId`? the stored result again; else apply, `seq + 1`, row, projection. A batch isn't all or nothing: each change has its own result, in order. Limits: 2,000 items and 5,000 connections per board, 100 boards; over it, `refused` with a sentence.

**3. `domain/boards/undo.ts`**: `undoChange(…, seq, by)`. Only one's own change, and only once (the last point below is the one exception). The opposite is a new change with `undoes`:
- `add` → delete, unless somebody else changed or connected the item since: `refused`, "builder has changed this card since."
- `move` → back to the old place, only if `pos_seq` is still this change's; `text` likewise with `text_seq`.
- `delete` → the item and those of its connections whose other end still exists.
- A person may also take back everything one agent's run did: `{ runId }`, newest first, the same rules for each; the answer counts what stayed and why.

**4. `http/boards.ts`**: the routes of the contract. Every write goes through `ingest.submit`, so the event leaves in the order of the numbers. `by` comes from the session, never from the body.

**5. `domain/boards/tidy.ts`**: a board deleted more than 30 days ago is removed with its changes. The history of a living board stays whole; `changes?since=` answers `reset: true` when more than 500 are missing.

## Tests (`apps/server/test/domain/boards/*.test.ts`)
- **Property, the main one:** three writers with random changes, lost answers sent again, connections cut and caught up by `since`, events doubled or in a wrong order: at the end every copy equals the server's board, and equals the board built anew from the changes alone.
- **Property:** every `applied` change can be found in the history with its author; every change that isn't has a result that says so.
- **Property:** random undos: never changes a field that somebody else set later; undoing everything of one author leaves the others' work.
- `by` or `runId` in a body: refused by the schema.
- An unpaired browser: 401 on reading as on writing.
- Report: time of one change on a board of 2,000 items, and of loading it.

## Invariants
`U2-2a`: the board is what its changes say, in order (PROPERTY-TESTED). `U2-2b`: no change is dropped without its sender being told (PROPERTY-TESTED). `U2-2c`: undo never takes back what somebody else did later (PROPERTY-TESTED). `U2-2d`: a browser that was away ends up with the same board (PROPERTY-TESTED).

## Bugs that could come back
A finished edit overwrote what the person kept typing (`fixed-bugs-2` #13); a draft lost its etag, so that a save could overwrite (`fixed-bugs-1` #27); guarded reads open to an unpaired browser (NEW JOIN-7, NEW U1-14c).

## Out of scope
Agent tools (3), wiring into the server's start (6).

**Done when** the main property holds with three writers and lost connections.

**Rules:** the block at the end of `RT.U2-0-overview.md`, word for word.
