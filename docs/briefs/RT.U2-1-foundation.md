# RT.U2-1 - Foundation: contract and tables

Read `RT.U2-0-overview.md` first. **Goal:** tasks 2 to 5 can start without asking each other anything.
**Size 1 h. The lead. Review: full** (migration). Starts after RT.R6-1 is merged, so that the number of the migration is free.

## Part A: new files

**1. `packages/contract/src/boards.ts`**
- `BoardItem`: `id`, `kind: sticky|box|frame`, `x`, `y` (whole numbers, 0 to 20,000), `w`, `h` (20 to 4,000), `colour` (one of the prototype's), `text` (at most 2,000 characters), `textRev` (the order of the change that last set the text), `by: { kind: 'person'|'agent', id, name }`.
- `BoardLink`: `id`, `from`, `to`, `by`.
- `BoardChange`, one of: `add {item}`, `move {id,x,y}`, `text {id,text,baseRev}`, `delete {id}`, `connect {id,from,to}`, `disconnect {id}`.
- `BoardChangeRequest`: `{ changeId, change }`; `changeId` and the ids of new items are made by the client (UUID).
- `BoardChangeResult`: `applied {seq}`, `conflict {current, currentRev, by}`, `gone` (somebody deleted it), `refused {reason}`.
- `StoredBoardChange`: `boardId`, `seq`, `changeId`, `change`, `by`, `at`, `undoes: seq|null`.

**2. Migration, next free number, `NNNN_boards.sql`** (all `STRICT`)
```sql
CREATE TABLE boards (id TEXT PRIMARY KEY, name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  seq INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE board_items (id TEXT NOT NULL, board_id TEXT NOT NULL REFERENCES boards(id), kind TEXT NOT NULL CHECK (…),
  x INTEGER …, y …, w …, h …, colour TEXT NOT NULL, text TEXT NOT NULL, pos_seq INTEGER NOT NULL, text_seq INTEGER NOT NULL,
  by_kind …, by_id …, deleted_seq INTEGER, PRIMARY KEY (board_id, id));
CREATE TABLE board_links (id …, board_id …, from_id …, to_id …, by_kind …, by_id …, deleted_seq INTEGER,
  PRIMARY KEY (board_id, id), CHECK (from_id != to_id), FOREIGN KEY (board_id, from_id) REFERENCES board_items(board_id, id), …);
CREATE TABLE board_changes (board_id …, seq INTEGER NOT NULL, change_id TEXT NOT NULL, change TEXT NOT NULL CHECK (json_valid(change)),
  before TEXT, undoes INTEGER, by_kind …, by_id …, run_id TEXT, at TEXT NOT NULL,
  PRIMARY KEY (board_id, seq), UNIQUE (board_id, change_id));
```
Plus two triggers: `board_changes` takes no `UPDATE`, and no `DELETE` while its board has `deleted_at` null. `before` holds what an undo needs. A deleted item stays as a row, so a late change of it is told `gone` and doesn't bring it back.

## Part B: edits
1. `packages/contract/src/stream.ts`: `board.changed` with `{ boardId, changes: StoredBoardChange[] }` (at most 50) and `board.upserted` (name, deleted). `index.ts` exports.
2. `docs/API-CONTRACT.md`, a new section "Boards":

| Endpoint | Does |
|---|---|
| `GET /api/boards` | id, name, seq, number of items |
| `POST /api/boards`, `PATCH`, `DELETE /api/boards/:id` | make, rename, delete |
| `GET /api/boards/:id` | the whole board and its `seq`, read in one transaction |
| `GET /api/boards/:id/changes?since=` | changes after that number, at most 500; `reset: true` when the browser should load the board anew |
| `POST /api/boards/:id/changes` | 1 to 50 changes, in order; one result each |
| `POST /api/boards/:id/undo` | takes back one change of the caller: `{ seq, changeId }` |

All of them, reading too, need a paired browser or this computer's person (`humanGuard`), as notes do.

## Tests
Contract round trip; the migration on an empty home and on a copy with v2's tables filled; each CHECK refuses its counterexample; the triggers hold.

## Invariants
`U2-1a`: two changes of one board never have the same number (PROVEN (database)). `U2-1b`: a change sent twice is one row (PROVEN (database)). `U2-1c`: a stored change is never altered (PROVEN (database)). `U2-1d`: a connection joins two items of one board (PROVEN (database)).

## Out of scope
Pictures on boards, free drawing, comments on items, sharing outside.

**Done when** the migration runs forward on both homes and 2, 3 and 4 type-check against the contract.

**Rules:** the block at the end of `RT.U2-0-overview.md`, word for word.
