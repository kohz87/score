-- migrate: foreign_keys=off
-- RT.R3-14: web search through a search service of the person's own. No model is asked, so such a call has neither a provider
-- nor a model nor tokens, and `service` instead. Its price is no list's: an estimate without a version is allowed for it alone.
-- SearXNG is free however a call to it ends, so its row says 0 from the start. A CHECK can't be changed, so the table is made
-- again.
CREATE TABLE model_calls_new (
  run_id TEXT NOT NULL, n INTEGER NOT NULL CHECK (n > 0), -- no foreign key: these rows outlive a pruned run
  purpose TEXT NOT NULL CHECK (purpose IN ('turn', 'compact', 'search')),
  provider_id TEXT, model TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('started', 'ok', 'rejected', 'failed', 'cancelled')), error_code TEXT,
  input_tokens INTEGER CHECK (input_tokens >= 0), cached_tokens INTEGER CHECK (cached_tokens >= 0),
  cache_write_tokens INTEGER CHECK (cache_write_tokens >= 0), output_tokens INTEGER CHECK (output_tokens >= 0),
  reasoning_tokens INTEGER CHECK (reasoning_tokens >= 0),
  cost_usd REAL CHECK (cost_usd >= 0), price_version INTEGER REFERENCES price_versions(id),
  cost_kind TEXT NOT NULL DEFAULT 'unknown' CHECK (cost_kind IN ('reported', 'estimated', 'unknown')),
  started_at TEXT NOT NULL, ended_at TEXT,
  searches INTEGER CHECK (searches >= 0),
  service TEXT CHECK (service IN ('tavily', 'searxng')),
  PRIMARY KEY (run_id, n), CHECK ((cost_kind = 'unknown') = (cost_usd IS NULL)),
  CHECK (outcome = 'ok' OR cost_kind = 'unknown' OR service IS 'searxng'), -- so a failed call that may cost is never $0
  CHECK (service IS NOT 'searxng' OR cost_usd IS 0),
  CHECK (outcome = 'ok' OR (input_tokens IS NULL AND cached_tokens IS NULL AND cache_write_tokens IS NULL
    AND output_tokens IS NULL AND reasoning_tokens IS NULL)),
  CHECK (price_version IS NULL OR (input_tokens IS NOT NULL AND output_tokens IS NOT NULL)), -- a price needs known tokens
  CHECK (cost_kind != 'estimated' OR price_version IS NOT NULL OR cost_usd = 0 OR service IS NOT NULL),
  CHECK ((purpose = 'search' AND outcome = 'ok') = (searches IS NOT NULL)),
  CHECK ((service IS NULL) = (provider_id IS NOT NULL) AND (service IS NULL) = (model IS NOT NULL)),
  CHECK (service IS NULL OR (purpose = 'search' AND input_tokens IS NULL AND cached_tokens IS NULL
    AND cache_write_tokens IS NULL AND output_tokens IS NULL AND reasoning_tokens IS NULL))
) STRICT, WITHOUT ROWID;
INSERT INTO model_calls_new
  SELECT run_id, n, purpose, provider_id, model, outcome, error_code, input_tokens, cached_tokens, cache_write_tokens,
    output_tokens, reasoning_tokens, cost_usd, price_version, cost_kind, started_at, ended_at, searches, NULL FROM model_calls;
DROP TABLE model_calls;
ALTER TABLE model_calls_new RENAME TO model_calls;

-- What a service needs: Tavily a key, sealed; SearXNG an address. A row is there only while the person gave it.
CREATE TABLE search_services (
  id TEXT PRIMARY KEY CHECK (id IN ('tavily', 'searxng')),
  key_sealed TEXT, address TEXT, is_local INTEGER NOT NULL DEFAULT 0 CHECK (is_local IN (0, 1)),
  updated_at TEXT NOT NULL,
  CHECK ((id = 'tavily') = (key_sealed IS NOT NULL)),
  CHECK ((id = 'searxng') = (address IS NOT NULL)),
  CHECK (id = 'searxng' OR is_local = 0)
) STRICT, WITHOUT ROWID;
