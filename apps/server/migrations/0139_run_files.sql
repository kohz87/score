-- RT.U4-9: what a run left in each file it changed, so that "Undo these changes" is offered only while the file is still that.
-- Texts aren't kept: the text before is worked out from the run's recorded changes.
CREATE TABLE run_files (
  run_id TEXT NOT NULL CHECK (run_id != ''),
  folder TEXT NOT NULL CHECK (length(folder) = 64 AND folder NOT GLOB '*[^0-9a-f]*'),
  path TEXT NOT NULL CHECK (path != ''),
  left_etag TEXT CHECK (left_etag != ''), -- null: the run took the file away
  undone_etag TEXT CHECK (undone_etag != ''), -- null, once `undone_at` is there: undoing took it away
  undone_at TEXT,
  at TEXT NOT NULL,
  PRIMARY KEY (run_id, path),
  CHECK (undone_etag IS NULL OR undone_at IS NOT NULL)
) STRICT, WITHOUT ROWID;
CREATE INDEX run_files_at ON run_files(at);

-- Whose folder a copy for push and pull ($SCORE_HOME/code) was made for: it goes when all of them are removed.
CREATE TABLE code_copies (
  folder TEXT NOT NULL CHECK (length(folder) = 64 AND folder NOT GLOB '*[^0-9a-f]*'),
  ref TEXT NOT NULL CHECK (ref GLOB 'agent:?*' OR ref GLOB 'project:?*'),
  PRIMARY KEY (folder, ref)
) STRICT, WITHOUT ROWID;
