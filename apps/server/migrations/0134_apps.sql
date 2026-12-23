-- RT.U3: apps, HTML pages of agents that run as small programs. A version's text never changes; the data is renewed beside
-- it. The first version is stored before its app, in one transaction: the app names it, and its link waits for the commit.
CREATE TABLE apps (
  id TEXT NOT NULL PRIMARY KEY CHECK (id != ''),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  room_id TEXT, -- no link: the app stays when its chat is deleted
  from_file TEXT CHECK (json_valid(from_file)),
  made_by TEXT,
  current_version INTEGER NOT NULL,
  refresh TEXT NOT NULL DEFAULT '"never"' CHECK (json_valid(refresh)),
  refresh_started_at TEXT,
  refresh_run_id TEXT,
  asks_model INTEGER NOT NULL DEFAULT 0 CHECK (asks_model IN (0, 1)),
  model_provider TEXT,
  model TEXT,
  tokens_per_day INTEGER NOT NULL DEFAULT 100000 CHECK (tokens_per_day BETWEEN 1 AND 100000000),
  money_per_day REAL CHECK (money_per_day > 0 AND money_per_day <= 10000), -- US dollars
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  data_at TEXT,
  data_by TEXT,
  -- The long ones last: a list of apps then never reads them.
  state TEXT CHECK (json_valid(state) AND octet_length(state) <= 65536),
  data TEXT CHECK (json_valid(data) AND octet_length(data) <= 1048576),
  CHECK ((model IS NULL) = (model_provider IS NULL)),
  CHECK ((data IS NULL) = (data_at IS NULL) AND (data IS NULL) = (data_by IS NULL))
) STRICT;
CREATE TABLE app_versions (
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  n INTEGER NOT NULL CHECK (n > 0),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  by_kind TEXT NOT NULL CHECK (by_kind IN ('person', 'agent')),
  by_id TEXT NOT NULL CHECK (by_id != ''),
  run_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  made_at TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('waiting', 'accepted', 'declined')),
  html TEXT NOT NULL CHECK (octet_length(html) <= 2097152),
  PRIMARY KEY (app_id, n)
) STRICT;
-- A question of an app to a model, stored before it is sent. `model_calls` belongs to runs. No link: what a deleted app
-- cost stays known.
CREATE TABLE app_calls (
  id TEXT NOT NULL PRIMARY KEY CHECK (id != ''),
  app_id TEXT NOT NULL CHECK (app_id != ''),
  day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'), -- the person's
  status TEXT NOT NULL CHECK (status IN ('reserved', 'done', 'failed', 'unknown')),
  reserved_tokens INTEGER NOT NULL CHECK (reserved_tokens > 0),
  reserved_usd REAL CHECK (reserved_usd >= 0), -- null: the price isn't known; the same for cost_usd
  tokens INTEGER CHECK (tokens >= 0),
  cost_usd REAL CHECK (cost_usd >= 0),
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  at TEXT NOT NULL,
  ended_at TEXT,
  CHECK ((status = 'reserved') = (ended_at IS NULL)),
  CHECK (status != 'reserved' OR (tokens IS NULL AND cost_usd IS NULL)),
  CHECK (status != 'done' OR tokens IS NOT NULL)
) STRICT;
CREATE INDEX app_calls_day ON app_calls(app_id, day);

-- `rowid` in these rules: INSERT OR REPLACE and UPDATE OR REPLACE take the old row away without asking a trigger for
-- deleting, by the hidden row number too.
CREATE TRIGGER apps_begin BEFORE INSERT ON apps
BEGIN
  SELECT RAISE(ABORT, 'an app cannot be replaced')
  WHERE EXISTS (SELECT 1 FROM apps WHERE id = NEW.id OR rowid = NEW.rowid);
  SELECT RAISE(ABORT, 'a new app does not ask a model') WHERE NEW.asks_model != 0;
  SELECT RAISE(ABORT, 'the version of an app must be an accepted one')
  WHERE NOT EXISTS (
    SELECT 1 FROM app_versions WHERE app_id = NEW.id AND n = NEW.current_version AND state = 'accepted'
  );
END;
CREATE TRIGGER apps_change BEFORE UPDATE ON apps
WHEN NEW.id IS NOT OLD.id OR NEW.rowid IS NOT OLD.rowid OR NEW.current_version IS NOT OLD.current_version
BEGIN
  SELECT RAISE(ABORT, 'an app keeps its id') WHERE NEW.id IS NOT OLD.id OR NEW.rowid IS NOT OLD.rowid;
  SELECT RAISE(ABORT, 'the version of an app must be an accepted one')
  WHERE NOT EXISTS (
    SELECT 1 FROM app_versions WHERE app_id = NEW.id AND n = NEW.current_version AND state = 'accepted'
  );
END;
CREATE TRIGGER apps_kept BEFORE DELETE ON apps WHEN OLD.deleted_at IS NULL
BEGIN
  SELECT RAISE(ABORT, 'an app is marked as deleted first');
END;

CREATE TRIGGER app_versions_begin BEFORE INSERT ON app_versions
BEGIN
  SELECT RAISE(ABORT, 'the versions of an app are counted up by one')
  WHERE NEW.n IS NOT (SELECT coalesce(max(n), 0) + 1 FROM app_versions WHERE app_id = NEW.app_id)
    OR EXISTS (SELECT 1 FROM app_versions WHERE rowid = NEW.rowid);
  SELECT RAISE(ABORT, 'a version of an agent waits for a person')
  WHERE NEW.by_kind = 'agent' AND NEW.state != 'waiting';
END;
CREATE TRIGGER app_versions_stay BEFORE UPDATE ON app_versions
WHEN OLD.state != 'waiting' OR NEW.rowid IS NOT OLD.rowid
  OR NEW.app_id IS NOT OLD.app_id OR NEW.n IS NOT OLD.n OR NEW.html IS NOT OLD.html
  OR NEW.sha256 IS NOT OLD.sha256 OR NEW.by_kind IS NOT OLD.by_kind OR NEW.by_id IS NOT OLD.by_id
  OR NEW.run_id IS NOT OLD.run_id OR NEW.note IS NOT OLD.note OR NEW.made_at IS NOT OLD.made_at
BEGIN
  SELECT RAISE(ABORT, 'a version of an app cannot change, but for being accepted or declined once');
END;
-- The newest stays too, so no number is given twice. With the app itself all its versions go.
CREATE TRIGGER app_versions_kept BEFORE DELETE ON app_versions
WHEN EXISTS (SELECT 1 FROM apps WHERE id = OLD.app_id AND current_version = OLD.n)
  OR (EXISTS (SELECT 1 FROM apps WHERE id = OLD.app_id)
    AND OLD.n = (SELECT max(n) FROM app_versions WHERE app_id = OLD.app_id))
BEGIN
  SELECT RAISE(ABORT, 'the running and the newest version of an app stay');
END;
