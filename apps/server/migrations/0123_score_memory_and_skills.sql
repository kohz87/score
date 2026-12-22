-- RT.R4: what a Score agent remembers, and the team's skills. A time is checked whole and a name character by character, so
-- that every row the database takes is one the contract can read.
CREATE TABLE score_memory (
  -- The ids the contract has: m- the agent's notes, u- about the person.
  id TEXT PRIMARY KEY CHECK (length(CAST(id AS BLOB)) = 14
    AND id GLOB '[mu]-[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'),
  agent_id TEXT NOT NULL CHECK (agent_id != ''), text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 2000),
  written_by TEXT NOT NULL CHECK (written_by IN ('agent', 'person')),
  run_id TEXT, -- no foreign key: the note outlives a deleted run
  created_at TEXT NOT NULL CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at) AND created_at NOT GLOB '*T24*'),
  removed_at TEXT, -- a removed note keeps its row for the old run's step; a person's "Delete" also sets text to one space
  CHECK ((written_by = 'agent') = (run_id IS NOT NULL))
) STRICT;
CREATE INDEX score_memory_live ON score_memory(agent_id, created_at) WHERE removed_at IS NULL;
CREATE TABLE score_skills (
  name TEXT PRIMARY KEY CHECK (length(name) BETWEEN 1 AND 64 AND length(CAST(name AS BLOB)) = length(name)
    AND name GLOB '[a-z0-9]*' AND name NOT GLOB '*[^a-z0-9-]*'),
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 500),
  digest TEXT NOT NULL CHECK (length(digest) = 64 AND length(CAST(digest AS BLOB)) = 64 AND digest NOT GLOB '*[^0-9a-f]*'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) AND updated_at NOT GLOB '*T24*')
) STRICT;
CREATE TABLE score_skill_files (
  skill TEXT NOT NULL REFERENCES score_skills(name) ON DELETE CASCADE,
  path TEXT NOT NULL CHECK (length(path) BETWEEN 1 AND 200), text TEXT NOT NULL CHECK (length(CAST(text AS BLOB)) <= 262144),
  PRIMARY KEY (skill, path)
) STRICT, WITHOUT ROWID;
CREATE TABLE score_skill_agents ( -- no row: this agent doesn't have the skill
  skill TEXT NOT NULL REFERENCES score_skills(name) ON DELETE CASCADE,
  agent_id TEXT NOT NULL CHECK (agent_id != ''), created_at TEXT NOT NULL,
  PRIMARY KEY (skill, agent_id)
) STRICT, WITHOUT ROWID;
