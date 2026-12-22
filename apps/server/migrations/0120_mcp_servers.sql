-- RT.R3: outside MCP servers of Score's own agents, reached over http only.
CREATE TABLE mcp_servers (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 32 AND id NOT GLOB '*[^a-z0-9-]*'),
  label TEXT NOT NULL, url TEXT NOT NULL, origin TEXT NOT NULL, -- origin is part of the seal's context
  is_local INTEGER NOT NULL DEFAULT 0 CHECK (is_local IN (0, 1)),
  auth TEXT NOT NULL DEFAULT 'none' CHECK (auth IN ('none', 'bearer', 'header')),
  header_name TEXT, secret_sealed TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT,
  CHECK ((auth = 'none') = (secret_sealed IS NULL)), -- so deleting the secret sets auth back to 'none'
  CHECK ((auth = 'header') = (header_name IS NOT NULL)),
  CHECK (removed_at IS NULL OR secret_sealed IS NULL),
  CHECK (is_local = 1 OR url GLOB 'https://*')
) STRICT;
CREATE TABLE mcp_server_tools ( -- what the server listed last, and what the person said about each tool
  server_id TEXT NOT NULL REFERENCES mcp_servers(id), name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '', input_schema TEXT NOT NULL CHECK (json_valid(input_schema)),
  digest TEXT NOT NULL CHECK (length(digest) = 64), -- of name, description and schema: another one asks again
  level TEXT NOT NULL DEFAULT 'ask' CHECK (level IN ('run', 'ask', 'off')),
  changed_at TEXT, -- a new digest took back a person's 'run'; NULL again once the person chose
  read_only_hint INTEGER CHECK (read_only_hint IN (0, 1)), -- what the server says of itself: shown, never trusted
  seen_at TEXT NOT NULL, gone_at TEXT, PRIMARY KEY (server_id, name)
) STRICT;
CREATE TABLE mcp_server_agents ( -- the agents that may use the server
  server_id TEXT NOT NULL REFERENCES mcp_servers(id), agent_id TEXT NOT NULL, PRIMARY KEY (server_id, agent_id)
) STRICT, WITHOUT ROWID;
