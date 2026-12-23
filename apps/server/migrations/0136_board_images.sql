-- migrate: foreign_keys=off
-- RT.U2-8: a picture on a board. The table is rebuilt for the CHECK of `kind`; every row stays as it is. The connections name the
-- table, so theirs are the same foreign keys after it.
CREATE TABLE board_items_new (
  id TEXT NOT NULL,
  board_id TEXT NOT NULL REFERENCES boards(id),
  kind TEXT NOT NULL CHECK (kind IN ('sticky', 'box', 'frame', 'image')),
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
  -- Of an image: its file, which stays as long as this row does, so also for an undo; the picture's own size; the change that last
  -- set its size on the board.
  media_id TEXT REFERENCES media(id),
  image_w INTEGER CHECK (image_w BETWEEN 1 AND 100000),
  image_h INTEGER CHECK (image_h BETWEEN 1 AND 100000),
  size_seq INTEGER CHECK (size_seq > 0),
  PRIMARY KEY (board_id, id),
  CHECK ((kind = 'image') = (media_id IS NOT NULL)),
  CHECK ((kind = 'image') = (image_w IS NOT NULL)),
  CHECK ((kind = 'image') = (image_h IS NOT NULL)),
  CHECK ((kind = 'image') = (size_seq IS NOT NULL))
) STRICT;
INSERT INTO board_items_new (rowid, id, board_id, kind, x, y, w, h, colour, text, pos_seq, text_seq, layer, layer_seq, by_kind, by_id, deleted_seq)
SELECT rowid, id, board_id, kind, x, y, w, h, colour, text, pos_seq, text_seq, layer, layer_seq, by_kind, by_id, deleted_seq
FROM board_items;
DROP TABLE board_items;
ALTER TABLE board_items_new RENAME TO board_items;
-- The clean-up of files asks for it.
CREATE INDEX board_items_media ON board_items(media_id) WHERE media_id IS NOT NULL;
