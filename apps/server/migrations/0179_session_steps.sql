-- Decision 260: Score's own words on how an agent keeps its steps, as a hash, for each session of a coding program. Codex: what it was last
-- told there. Claude Code: what its recorded system prompt has. NULL: nothing, as for each session that began before Score asked for steps.
ALTER TABLE coding_sessions ADD COLUMN steps_hash TEXT;
