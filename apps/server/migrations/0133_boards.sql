-- RT.U2: boards on which people and agents draw at the same moment. `board_changes` is what happened, in the order of its
-- numbers; the items and the connections are what follows from it. Only domain/boards/store.ts reads and writes the four.
CREATE TABLE boards (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  seq INTEGER NOT NULL DEFAULT 0 CHECK (seq >= 0), -- the number of its last change
  created_at TEXT NOT NULL,
  deleted_at TEXT
) STRICT;
-- A deleted item stays as a row: a late change of it is told so and doesn't bring it back. The same for connections.
CREATE TABLE board_items (
  id TEXT NOT NULL,
  board_id TEXT NOT NULL REFERENCES boards(id),
  kind TEXT NOT NULL CHECK (kind IN ('sticky', 'box', 'frame')),
  x INTEGER NOT NULL CHECK (x BETWEEN 0 AND 20000),
  y INTEGER NOT NULL CHECK (y BETWEEN 0 AND 20000),
  w INTEGER NOT NULL CHECK (w BETWEEN 20 AND 4000),
  h INTEGER NOT NULL CHECK (h BETWEEN 20 AND 4000),
  colour TEXT NOT NULL,
  text TEXT NOT NULL CHECK (length(text) <= 2000),
  pos_seq INTEGER NOT NULL CHECK (pos_seq > 0), -- the change that last set its place, its text, its layer
  text_seq INTEGER NOT NULL CHECK (text_seq > 0),
  layer INTEGER NOT NULL CHECK (layer != 0), -- the higher one lies on top
  layer_seq INTEGER NOT NULL CHECK (layer_seq > 0),
  by_kind TEXT NOT NULL CHECK (by_kind IN ('person', 'agent')),
  by_id TEXT NOT NULL CHECK (by_id != ''),
  deleted_seq INTEGER CHECK (deleted_seq > 0),
  PRIMARY KEY (board_id, id)
) STRICT;
CREATE TABLE board_links (
  id TEXT NOT NULL,
  board_id TEXT NOT NULL REFERENCES boards(id),
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  by_kind TEXT NOT NULL CHECK (by_kind IN ('person', 'agent')),
  by_id TEXT NOT NULL CHECK (by_id != ''),
  deleted_seq INTEGER CHECK (deleted_seq > 0),
  PRIMARY KEY (board_id, id),
  CHECK (from_id != to_id),
  FOREIGN KEY (board_id, from_id) REFERENCES board_items(board_id, id),
  FOREIGN KEY (board_id, to_id) REFERENCES board_items(board_id, id)
) STRICT;
CREATE TABLE board_changes (
  board_id TEXT NOT NULL REFERENCES boards(id),
  seq INTEGER NOT NULL CHECK (seq > 0),
  change_id TEXT NOT NULL CHECK (change_id != ''),
  change TEXT NOT NULL CHECK (json_valid(change)),
  before TEXT CHECK (before IS NULL OR json_valid(before)), -- what an undo needs
  undoes INTEGER CHECK (undoes BETWEEN 1 AND seq - 1), -- the change that this one takes back
  by_kind TEXT NOT NULL CHECK (by_kind IN ('person', 'agent')),
  by_id TEXT NOT NULL CHECK (by_id != ''),
  run_id TEXT,
  at TEXT NOT NULL,
  PRIMARY KEY (board_id, seq),
  UNIQUE (board_id, change_id)
) STRICT, WITHOUT ROWID; -- so no hidden row number is a second way to replace a row
CREATE INDEX board_changes_run ON board_changes(run_id) WHERE run_id IS NOT NULL;
CREATE TRIGGER board_changes_stay BEFORE UPDATE ON board_changes
BEGIN
  SELECT RAISE(ABORT, 'a stored change of a board cannot change');
END;
CREATE TRIGGER board_changes_kept BEFORE DELETE ON board_changes
WHEN (SELECT deleted_at FROM boards WHERE id = OLD.board_id) IS NULL
BEGIN
  SELECT RAISE(ABORT, 'the changes of a board stay while the board is there');
END;
-- INSERT OR REPLACE takes the old row away without asking the trigger above, so a taken number or id is refused here.
CREATE TRIGGER board_changes_once BEFORE INSERT ON board_changes
WHEN EXISTS (SELECT 1 FROM board_changes WHERE board_id = NEW.board_id AND seq = NEW.seq)
  OR EXISTS (SELECT 1 FROM board_changes WHERE board_id = NEW.board_id AND change_id = NEW.change_id)
BEGIN
  SELECT RAISE(ABORT, 'a stored change of a board cannot be replaced');
END;
