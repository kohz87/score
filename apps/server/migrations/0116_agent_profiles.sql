-- RT.R2: profiles of Score's own agents. A row that is not removed decides the agent's engine.
CREATE TABLE agent_profiles (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '',
  engine TEXT NOT NULL CHECK (engine IN ('score', 'codex')), -- codex: the details are in coding_agents; hermes: not yet
  provider_id TEXT REFERENCES model_providers(id), model TEXT, effort TEXT,
  fallbacks TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(fallbacks) AND json_array_length(fallbacks) <= 3),
  sandbox TEXT NOT NULL DEFAULT 'docker' CHECK (sandbox IN ('docker', 'local')),
  network INTEGER NOT NULL DEFAULT 0 CHECK (network IN (0, 1)),
  workspace TEXT, imported_from TEXT CHECK (imported_from IS NULL OR json_valid(imported_from)),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT,
  CHECK (engine != 'score' OR (provider_id IS NOT NULL AND model IS NOT NULL))
) STRICT;
CREATE TABLE agent_profile_texts (
  agent_id TEXT NOT NULL REFERENCES agent_profiles(id),
  section TEXT NOT NULL CHECK (section IN ('persona', 'instructions')),
  revision INTEGER NOT NULL CHECK (revision > 0), -- goes up by one with each save; only the current text is kept
  text TEXT NOT NULL CHECK (length(CAST(text AS BLOB)) <= 262144),
  updated_at TEXT NOT NULL, PRIMARY KEY (agent_id, section)
) STRICT, WITHOUT ROWID;
