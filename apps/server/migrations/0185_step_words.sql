-- What a program itself calls a step: Claude Code's description of a command, or what it searches for. "Work status" shows it as what the
-- agent does now. Plain text of one line, without keys. Null: it gave none, and the arguments (`preview`) are all there is.
ALTER TABLE tool_calls ADD COLUMN says TEXT;
-- The newest step of a turn's own, and the newest that still runs: found at once, however many steps its sub-agents made.
CREATE INDEX tool_calls_own ON tool_calls(run_id, seq) WHERE parent_call_id IS NULL;
CREATE INDEX tool_calls_own_running ON tool_calls(run_id, seq) WHERE parent_call_id IS NULL AND status = 'running';
