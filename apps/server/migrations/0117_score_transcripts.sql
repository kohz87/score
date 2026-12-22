-- RT.R2: what a Score agent said and heard, and each paid model call.
CREATE TABLE score_sessions (
  agent_id TEXT NOT NULL, session_id TEXT NOT NULL,
  room_id TEXT NOT NULL REFERENCES rooms(id), job_id TEXT NOT NULL REFERENCES jobs(id),
  created_at TEXT NOT NULL, PRIMARY KEY (agent_id, session_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX score_sessions_job ON score_sessions(job_id);
CREATE TABLE score_entries (
  agent_id TEXT NOT NULL, session_id TEXT NOT NULL, seq INTEGER NOT NULL CHECK (seq > 0),
  run_id TEXT NOT NULL REFERENCES runs(id), turn_id TEXT, step INTEGER, -- turn_id is NULL only for a summary a person asked for
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool', 'summary')),
  parts TEXT NOT NULL CHECK (json_valid(parts)), -- real text without keys (redactKeys), not the chat's redaction
  covers_to INTEGER, created_at TEXT NOT NULL, rewound_at TEXT,
  PRIMARY KEY (agent_id, session_id, seq),
  FOREIGN KEY (agent_id, session_id) REFERENCES score_sessions(agent_id, session_id),
  CHECK ((role = 'summary') = (covers_to IS NOT NULL)), CHECK (covers_to IS NULL OR covers_to < seq),
  CHECK (role = 'summary' OR turn_id IS NOT NULL)
) STRICT;
CREATE INDEX score_entries_run ON score_entries(run_id);
CREATE TABLE model_calls (
  run_id TEXT NOT NULL, n INTEGER NOT NULL CHECK (n > 0), -- no foreign key: these rows outlive a pruned run
  purpose TEXT NOT NULL CHECK (purpose IN ('turn', 'compact')),
  provider_id TEXT NOT NULL, model TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('started', 'ok', 'rejected', 'failed', 'cancelled')), error_code TEXT,
  input_tokens INTEGER CHECK (input_tokens >= 0), cached_tokens INTEGER CHECK (cached_tokens >= 0),
  cache_write_tokens INTEGER CHECK (cache_write_tokens >= 0), output_tokens INTEGER CHECK (output_tokens >= 0),
  reasoning_tokens INTEGER CHECK (reasoning_tokens >= 0),
  cost_usd REAL CHECK (cost_usd >= 0), price_version INTEGER REFERENCES price_versions(id),
  cost_kind TEXT NOT NULL DEFAULT 'unknown' CHECK (cost_kind IN ('reported', 'estimated', 'unknown')),
  started_at TEXT NOT NULL, ended_at TEXT,
  PRIMARY KEY (run_id, n), CHECK ((cost_kind = 'unknown') = (cost_usd IS NULL)),
  CHECK (outcome = 'ok' OR cost_kind = 'unknown'), -- so a failed call is never $0
  CHECK (outcome = 'ok' OR (input_tokens IS NULL AND cached_tokens IS NULL AND cache_write_tokens IS NULL
    AND output_tokens IS NULL AND reasoning_tokens IS NULL)),
  CHECK (price_version IS NULL OR (input_tokens IS NOT NULL AND output_tokens IS NOT NULL)), -- a price needs known tokens
  CHECK (cost_kind != 'estimated' OR price_version IS NOT NULL OR cost_usd = 0)
) STRICT, WITHOUT ROWID;
