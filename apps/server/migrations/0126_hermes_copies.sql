-- migrate: foreign_keys=off
-- RT.R7: agents copied from Hermes. One that goes back keeps its profile, with the engine `hermes`. SQLite can't change a
-- CHECK in place, so agent_profiles is rebuilt with every column, check and row it had; agent_profile_texts points at it by
-- name and stays as it is. A row that isn't removed decides the engine; no row still means Hermes.
CREATE TABLE agent_profiles_new (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '',
  engine TEXT NOT NULL CHECK (engine IN ('score', 'codex', 'hermes')), -- codex: the details are in coding_agents; hermes: it went back
  provider_id TEXT REFERENCES model_providers(id), model TEXT, effort TEXT,
  fallbacks TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(fallbacks) AND json_array_length(fallbacks) <= 3),
  sandbox TEXT NOT NULL DEFAULT 'docker' CHECK (sandbox IN ('docker', 'local')),
  network INTEGER NOT NULL DEFAULT 0 CHECK (network IN (0, 1)),
  workspace TEXT, imported_from TEXT CHECK (imported_from IS NULL OR json_valid(imported_from)), -- {"copy": "<id>"}
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT,
  CHECK (engine != 'score' OR (provider_id IS NOT NULL AND model IS NOT NULL))
) STRICT;
INSERT INTO agent_profiles_new (
  id, name, role, engine, provider_id, model, effort, fallbacks, sandbox, network, workspace, imported_from,
  created_at, updated_at, removed_at
) SELECT
  id, name, role, engine, provider_id, model, effort, fallbacks, sandbox, network, workspace, imported_from,
  created_at, updated_at, removed_at
FROM agent_profiles;
DROP TABLE agent_profiles;
ALTER TABLE agent_profiles_new RENAME TO agent_profiles;
CREATE TABLE hermes_copies ( -- one row per agent and move
  id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, to_engine TEXT NOT NULL CHECK (to_engine IN ('score', 'codex')),
  moved_at TEXT NOT NULL, returned_at TEXT,
  sources TEXT NOT NULL CHECK (json_valid(sources)), -- [{ part, digest, bytes }]: what was read, no text
  taken TEXT NOT NULL CHECK (json_valid(taken))      -- ids of the notes, skills, jobs and tasks this move made
) STRICT;
CREATE UNIQUE INDEX hermes_copies_open ON hermes_copies(agent_id) WHERE returned_at IS NULL;
CREATE TABLE hermes_left ( -- "Leave in Hermes": not in Score's team any more, and Hermes was never told
  agent_id TEXT PRIMARY KEY, name TEXT NOT NULL, left_at TEXT NOT NULL -- the name for old chats, once nothing else has it
) STRICT;
