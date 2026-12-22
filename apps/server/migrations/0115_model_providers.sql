-- RT.R2: model providers. A key is stored sealed only; its origin is part of the seal.
CREATE TABLE model_providers (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 32 AND id NOT GLOB '*[^a-z0-9-]*' AND id NOT GLOB '*-origin'),
  kind TEXT NOT NULL CHECK (kind IN ('openai-compatible', 'anthropic', 'openai', 'google')),
  label TEXT NOT NULL, base_url TEXT NOT NULL, origin TEXT NOT NULL, -- origin is part of the seal's context
  is_local INTEGER NOT NULL DEFAULT 0 CHECK (is_local IN (0, 1)),
  pricing TEXT NOT NULL CHECK (pricing IN ('list', 'person', 'free', 'none')),
  key_sealed TEXT, key_last4 TEXT CHECK (length(key_last4) = 4),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT,
  CHECK ((key_sealed IS NULL) = (key_last4 IS NULL)), CHECK (removed_at IS NULL OR key_sealed IS NULL),
  CHECK (is_local = 1 OR base_url GLOB 'https://*')
) STRICT;
