-- Decision 263: a Linux desktop instead of the browser. An agent has one of them, or none; every agent keeps what it had.
ALTER TABLE coding_agents ADD COLUMN desktop INTEGER NOT NULL DEFAULT 0
  CHECK (desktop IN (0, 1) AND NOT (desktop = 1 AND browser = 1));
ALTER TABLE agent_profiles ADD COLUMN desktop INTEGER NOT NULL DEFAULT 0
  CHECK (desktop IN (0, 1) AND NOT (desktop = 1 AND screen = 1));
