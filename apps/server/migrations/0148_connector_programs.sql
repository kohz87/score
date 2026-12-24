-- RT.R3-11: connectors that are programs on this computer. Each is a row of `mcp_servers` too, at `program://<id>/<digest>`:
-- whatever changes about a program makes it another address, so its tools ask again and nothing allowed before fits.
CREATE TABLE connector_programs (
  server_id TEXT PRIMARY KEY REFERENCES mcp_servers(id),
  base TEXT NOT NULL, -- the folder of all desks, when it was added: its own folder is in there and stays
  command TEXT NOT NULL, args TEXT NOT NULL CHECK (json_valid(args)),
  env TEXT NOT NULL CHECK (json_valid(env)), -- [{name, sealed}]
  network TEXT NOT NULL CHECK (network IN ('none', 'internet')),
  folders TEXT NOT NULL CHECK (json_valid(folders)), -- [{path, write}]
  source TEXT,
  code TEXT CHECK (code IS NULL OR json_valid(code)), -- what was copied or fetched, its hash, and how it starts
  digest TEXT NOT NULL CHECK (length(digest) = 64), -- of all the columns above but `base`
  approved_digest TEXT, approved_at TEXT,
  own_of TEXT, -- which command, arguments and code its own folder belongs to; for any other it is emptied at the start
  changed_at TEXT NOT NULL,
  CHECK ((approved_digest IS NULL) = (approved_at IS NULL)),
  CHECK (approved_digest IS NULL OR (approved_digest = digest AND code IS NOT NULL))
) STRICT;
-- A yes is for exactly what the person saw, whoever writes the change.
CREATE TRIGGER connector_program_changed BEFORE UPDATE ON connector_programs
WHEN NEW.approved_digest IS NOT NULL AND (NEW.command <> OLD.command OR NEW.args <> OLD.args OR NEW.env <> OLD.env
  OR NEW.network <> OLD.network OR NEW.folders <> OLD.folders OR NEW.source IS NOT OLD.source
  OR NEW.code IS NOT OLD.code OR NEW.digest <> OLD.digest)
BEGIN
  SELECT RAISE(ABORT, 'a changed program waits for a person');
END;
-- Removed: its secrets go now. The row stays until its folder is gone too.
CREATE TRIGGER connector_program_removed AFTER UPDATE OF removed_at ON mcp_servers WHEN NEW.removed_at IS NOT NULL
BEGIN
  UPDATE connector_programs SET env = '[]', approved_digest = NULL, approved_at = NULL WHERE server_id = NEW.id;
END;
CREATE TABLE connector_program_runs ( -- one row per started box, until it is known to be gone
  id TEXT PRIMARY KEY, server_id TEXT NOT NULL UNIQUE,
  pid INTEGER NOT NULL, process_start TEXT NOT NULL, unit TEXT NOT NULL, started_at TEXT NOT NULL
) STRICT;
