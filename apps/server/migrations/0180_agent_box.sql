-- Decision 266: commands of a Claude Code agent on Workspace write run in a closed box without asking. On also for those there already.
ALTER TABLE coding_agents ADD COLUMN box_commands INTEGER NOT NULL DEFAULT 1 CHECK (box_commands IN (0, 1));
-- What a card asks of the box: to run a command outside it, to let it download packages, or, where the project's own check asks, neither: it stays in the box. NULL: every other question.
ALTER TABLE coding_asks ADD COLUMN box TEXT CHECK (box IN ('leaves', 'downloads', 'stays'));
-- The turns that had one, and of their commands those that asked to leave it: for the chat, which says "In the box" at the others.
CREATE TABLE coding_box_runs (run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE) STRICT;
CREATE TABLE coding_box_left (
  run_id TEXT NOT NULL REFERENCES coding_box_runs(run_id) ON DELETE CASCADE, tool_use_id TEXT NOT NULL,
  PRIMARY KEY (run_id, tool_use_id)
) STRICT;
