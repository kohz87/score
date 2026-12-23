-- RT.U1-22: the files that a command of a Score agent made, changed or removed in the agent's folder, found by looking at the
-- folder before and after it (runtimes/score/made-files/). A command that changed nothing has no row. The chat is the run's.
CREATE TABLE command_looks (
  run_id TEXT NOT NULL,
  seq INTEGER NOT NULL, -- the step: `tool_calls.seq`
  folder TEXT NOT NULL, -- the agent's folder at that time, as its real path
  at TEXT NOT NULL,
  more INTEGER NOT NULL CHECK (more IN (0, 1)), -- there may be more files than these: a limit was reached
  PRIMARY KEY (run_id, seq),
  FOREIGN KEY (run_id, seq) REFERENCES tool_calls(run_id, seq) ON DELETE CASCADE
) STRICT;
CREATE TABLE command_files (
  run_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  path TEXT NOT NULL, -- inside `folder`
  what TEXT NOT NULL CHECK (what IN ('made', 'changed', 'removed')),
  PRIMARY KEY (run_id, seq, path),
  FOREIGN KEY (run_id, seq) REFERENCES command_looks(run_id, seq) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
-- The folders Score made for its agents. "Make a folder" gives one back to its own agent only when it is still that very
-- folder: the inode and the time it was made, not just its name.
CREATE TABLE agent_folders (
  agent_id TEXT PRIMARY KEY,
  folder TEXT NOT NULL,
  inode TEXT NOT NULL,
  born_ns TEXT NOT NULL,
  made_at TEXT NOT NULL
) STRICT;
