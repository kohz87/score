-- migrate: foreign_keys=off
-- RT.R3-13: web search. A search is a paid call of its run like any other, so spending limits, Reports and recovery find it
-- where they look already. `searches`: how many the provider made in it; its fee is in `cost_usd`. A CHECK can't be changed,
-- so the table is made again.
CREATE TABLE model_calls_new (
  run_id TEXT NOT NULL, n INTEGER NOT NULL CHECK (n > 0), -- no foreign key: these rows outlive a pruned run
  purpose TEXT NOT NULL CHECK (purpose IN ('turn', 'compact', 'search')),
  provider_id TEXT NOT NULL, model TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('started', 'ok', 'rejected', 'failed', 'cancelled')), error_code TEXT,
  input_tokens INTEGER CHECK (input_tokens >= 0), cached_tokens INTEGER CHECK (cached_tokens >= 0),
  cache_write_tokens INTEGER CHECK (cache_write_tokens >= 0), output_tokens INTEGER CHECK (output_tokens >= 0),
  reasoning_tokens INTEGER CHECK (reasoning_tokens >= 0),
  cost_usd REAL CHECK (cost_usd >= 0), price_version INTEGER REFERENCES price_versions(id),
  cost_kind TEXT NOT NULL DEFAULT 'unknown' CHECK (cost_kind IN ('reported', 'estimated', 'unknown')),
  started_at TEXT NOT NULL, ended_at TEXT,
  searches INTEGER CHECK (searches >= 0),
  PRIMARY KEY (run_id, n), CHECK ((cost_kind = 'unknown') = (cost_usd IS NULL)),
  CHECK (outcome = 'ok' OR cost_kind = 'unknown'), -- so a failed call is never $0
  CHECK (outcome = 'ok' OR (input_tokens IS NULL AND cached_tokens IS NULL AND cache_write_tokens IS NULL
    AND output_tokens IS NULL AND reasoning_tokens IS NULL)),
  CHECK (price_version IS NULL OR (input_tokens IS NOT NULL AND output_tokens IS NOT NULL)), -- a price needs known tokens
  CHECK (cost_kind != 'estimated' OR price_version IS NOT NULL OR cost_usd = 0),
  CHECK ((purpose = 'search' AND outcome = 'ok') = (searches IS NOT NULL))
) STRICT, WITHOUT ROWID;
INSERT INTO model_calls_new
  SELECT run_id, n, purpose, provider_id, model, outcome, error_code, input_tokens, cached_tokens, cache_write_tokens,
    output_tokens, reasoning_tokens, cost_usd, price_version, cost_kind, started_at, ended_at, NULL FROM model_calls;
DROP TABLE model_calls;
ALTER TABLE model_calls_new RENAME TO model_calls;

-- The pages an answer rests on, as links for the person: JSON, http(s) only.
ALTER TABLE tool_calls ADD COLUMN sources TEXT CHECK (sources IS NULL OR json_valid(sources));

-- The switch "Web search" on an agent's page. It counts only while a connection for searching is chosen.
ALTER TABLE agent_profiles ADD COLUMN web_search INTEGER NOT NULL DEFAULT 1 CHECK (web_search IN (0, 1));
