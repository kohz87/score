-- RT.R2: what models cost, USD per million tokens. A list is kept as a version, so a run's cost can be explained later.
CREATE TABLE price_versions (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('models.dev', 'bundled', 'person')),
  sha256 TEXT NOT NULL, fetched_at TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('accepted', 'rejected')), reason TEXT,
  CHECK ((state = 'rejected') = (reason IS NOT NULL))
) STRICT;
CREATE TABLE model_prices (
  version_id INTEGER NOT NULL REFERENCES price_versions(id),
  provider TEXT NOT NULL, model TEXT NOT NULL, -- provider: the price list's name, or a provider id for a person's prices
  input_usd REAL NOT NULL CHECK (input_usd >= 0), output_usd REAL NOT NULL CHECK (output_usd >= 0),
  cache_read_usd REAL CHECK (cache_read_usd >= 0), cache_write_usd REAL CHECK (cache_write_usd >= 0), -- NULL: not known
  tier_above_tokens INTEGER CHECK (tier_above_tokens > 0), context_tokens INTEGER CHECK (context_tokens > 0),
  held INTEGER NOT NULL DEFAULT 0 CHECK (held IN (0, 1)), -- 1: the new price was odd, this is the old one
  PRIMARY KEY (version_id, provider, model)
) STRICT, WITHOUT ROWID;
