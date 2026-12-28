-- LW-2: long work of a coding agent. Off for everybody; no screen sets it yet (docs/runbooks/LW-1-real-check.md says how a trial does).
ALTER TABLE coding_agents ADD COLUMN long_work INTEGER NOT NULL DEFAULT 0 CHECK (long_work IN (0, 1));

-- What a long turn does: its steps, commands in the background and sub-agents (packages/contract/src/long-work.ts).
CREATE TABLE coding_work (
  run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (json_valid(state)), updated_at TEXT NOT NULL,
  beside INTEGER NOT NULL DEFAULT 0 CHECK (beside IN (0, 1)) -- only its commands or own agents are at work: a step is open
) STRICT;
CREATE TABLE coding_work_output ( -- the end of what a command wrote, keys taken out, once it is over: its file goes
  run_id TEXT NOT NULL REFERENCES coding_work(run_id) ON DELETE CASCADE, command_id TEXT NOT NULL,
  text TEXT NOT NULL, cut INTEGER NOT NULL CHECK (cut IN (0, 1)),
  PRIMARY KEY (run_id, command_id)
) STRICT;

-- A card may be answered after the program went on with other work. The yes is for the call that was asked about
-- (`tool_use_id`); this is the later call, for exactly the same, that used it.
ALTER TABLE coding_allows ADD COLUMN used_call TEXT;

-- "Always" in a long turn lasts as long as that turn, however many hours, and not a moment longer.
ALTER TABLE coding_grants ADD COLUMN of_run TEXT;
CREATE TRIGGER coding_grants_end_with_run AFTER UPDATE OF status ON runs
WHEN NEW.status NOT IN ('queued', 'running', 'waiting_for_approval')
BEGIN
  UPDATE coding_grants SET ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE of_run = NEW.id AND ended_at IS NULL;
END;
