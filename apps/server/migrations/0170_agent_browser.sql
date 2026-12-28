-- Decision 248: a Codex or Claude Code agent may have a browser in long work. Only a person turns it on.
ALTER TABLE coding_agents ADD COLUMN browser INTEGER NOT NULL DEFAULT 0 CHECK (browser IN (0, 1));
