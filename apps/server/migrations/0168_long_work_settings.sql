-- Decision 245: the settings of long work on an agent's page. `coding_agents.long_work` is written in one place in the code.
ALTER TABLE coding_agents ADD COLUMN long_background INTEGER NOT NULL DEFAULT 1 CHECK (long_background IN (0, 1));

CREATE TABLE folder_rule_tries ( -- the last try of a folder's own checks
  folder TEXT PRIMARY KEY CHECK (folder LIKE '/%'), -- the real one
  state TEXT NOT NULL CHECK (state IN ('passed', 'failed', 'none')),
  files TEXT NOT NULL CHECK (json_valid(files)), -- what it was tried with: a digest for each file, never its text
  tried TEXT NOT NULL CHECK (json_valid(tried)), notes TEXT NOT NULL CHECK (json_valid(notes)),
  tried_at TEXT NOT NULL
) STRICT;

CREATE TABLE long_commands ( -- what an agent may run without asking: exactly this text, in exactly this folder
  id TEXT PRIMARY KEY, agent_id TEXT NOT NULL,
  command TEXT NOT NULL CHECK (length(command) BETWEEN 1 AND 300),
  folder TEXT NOT NULL CHECK (folder LIKE '/%'),
  added_at TEXT NOT NULL, used_at TEXT, removed_at TEXT
) STRICT;
CREATE UNIQUE INDEX long_commands_live ON long_commands(agent_id, command, folder) WHERE removed_at IS NULL;
CREATE TRIGGER long_commands_stay BEFORE UPDATE OF id, agent_id, command, folder, added_at ON long_commands BEGIN
  SELECT RAISE(ABORT, 'what was allowed cannot change');
END;
CREATE TRIGGER long_commands_stay_removed BEFORE UPDATE OF removed_at ON long_commands WHEN OLD.removed_at IS NOT NULL BEGIN
  SELECT RAISE(ABORT, 'a removed command stays removed');
END;

CREATE TABLE coding_ask_commands ( -- a card that can become an entry of that list
  approval_id TEXT PRIMARY KEY REFERENCES approvals(id) ON DELETE CASCADE,
  command TEXT NOT NULL, folder TEXT NOT NULL
) STRICT;

CREATE TABLE coding_list_allows ( -- on disk before the program is told, as in coding_allows
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE, tool_use_id TEXT NOT NULL,
  command_id TEXT NOT NULL REFERENCES long_commands(id), at TEXT NOT NULL,
  PRIMARY KEY (run_id, tool_use_id)
) STRICT;
CREATE TRIGGER coding_list_allows_after_yes BEFORE INSERT ON coding_list_allows
WHEN NOT EXISTS (
  SELECT 1 FROM long_commands c JOIN runs r ON r.id = NEW.run_id AND r.profile = c.agent_id
    JOIN coding_agents a ON a.id = c.agent_id
  WHERE c.id = NEW.command_id AND c.removed_at IS NULL AND a.long_work = 1 AND a.removed_at IS NULL
    AND r.status IN ('running', 'waiting_for_approval'))
BEGIN
  SELECT RAISE(ABORT, 'nobody allowed this');
END;
CREATE TRIGGER coding_list_allows_stay BEFORE UPDATE ON coding_list_allows BEGIN
  SELECT RAISE(ABORT, 'an allow that went out cannot change');
END;

-- What Score itself may run for a goal: one list of the project's folder. `check`: for "Done when". `start`: it prepares a goal's
-- copy, at the start and after a change of its lock files (decision 253). The one of 0167 was never filled.
DROP TABLE goal_commands;
CREATE TABLE goal_commands (
  id TEXT PRIMARY KEY, folder TEXT NOT NULL CHECK (folder LIKE '/%'), -- the real one
  command TEXT NOT NULL CHECK (length(command) BETWEEN 1 AND 300),
  runs TEXT NOT NULL CHECK (runs IN ('check', 'start', 'app', 'new')), -- app: before it starts; new: only with a new database
  added_at TEXT NOT NULL, removed_at TEXT
) STRICT;
CREATE UNIQUE INDEX goal_commands_live ON goal_commands(folder, command, runs) WHERE removed_at IS NULL;
CREATE TRIGGER goal_commands_stay BEFORE UPDATE OF id, folder, command, runs, added_at ON goal_commands BEGIN
  SELECT RAISE(ABORT, 'what was allowed cannot change');
END;
CREATE TRIGGER goal_commands_stay_removed BEFORE UPDATE OF removed_at ON goal_commands WHEN OLD.removed_at IS NOT NULL BEGIN
  SELECT RAISE(ABORT, 'a removed command stays removed');
END;

-- Gone from the team: its list and its long work go too.
CREATE TRIGGER long_work_ends AFTER UPDATE OF removed_at ON coding_agents WHEN NEW.removed_at IS NOT NULL BEGIN
  UPDATE long_commands SET removed_at = NEW.removed_at WHERE agent_id = NEW.id AND removed_at IS NULL;
  UPDATE coding_agents SET long_work = 0 WHERE id = NEW.id;
END;
