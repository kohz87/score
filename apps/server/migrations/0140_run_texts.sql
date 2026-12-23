-- RT.U4-12: what stood in a file before a run of Score's own agent changed it first, so that "Undo these changes" can put it back.
-- The texts are files in $SCORE_HOME/code/before, never here. A row is written before the agent's write: whoever finds
-- `settled` = 0 looks at the file, which is then either `was_etag` or `left_etag`, or somebody else's.
CREATE TABLE run_texts (
  run_id TEXT NOT NULL CHECK (run_id != ''),
  path TEXT NOT NULL CHECK (path != ''),
  agent_id TEXT NOT NULL CHECK (agent_id != ''),
  folder TEXT NOT NULL CHECK (length(folder) = 64 AND folder NOT GLOB '*[^0-9a-f]*'),
  -- absent: there was no file. The last three have no copy: it may hold a key, there was too much of it, or the disk failed.
  before TEXT NOT NULL CHECK (before IN ('absent', 'kept', 'key', 'full', 'lost')),
  before_etag TEXT CHECK (before_etag != ''), -- null: there was no file
  before_copy TEXT CHECK (before_copy != ''),
  before_size INTEGER NOT NULL DEFAULT 0 CHECK (before_size >= 0),
  mode INTEGER CHECK (mode BETWEEN 0 AND 511), -- of the file before; of one the run made, once undoing took it away
  was_etag TEXT CHECK (was_etag != ''), -- before the last write; null: no file
  left_etag TEXT NOT NULL CHECK (left_etag != ''), -- after it
  settled INTEGER NOT NULL CHECK (settled IN (0, 1)),
  others INTEGER NOT NULL CHECK (others IN (0, 1)), -- something else changed the file between two writes of the run
  after_copy TEXT CHECK (after_copy != ''), -- what the run left, once undoing took it away
  after_size INTEGER NOT NULL DEFAULT 0 CHECK (after_size >= 0),
  at TEXT NOT NULL,
  PRIMARY KEY (run_id, path),
  CHECK ((before = 'kept') = (before_copy IS NOT NULL)),
  CHECK ((before = 'absent') <= (before_etag IS NULL))
) STRICT, WITHOUT ROWID;
CREATE INDEX run_texts_at ON run_texts(at);
