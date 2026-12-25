-- Looking around and the morning brief of the main agent (RT.U5-1, step C). Both are off until the person switches them on.
CREATE TABLE home_looking (
  agent_id TEXT PRIMARY KEY CHECK (agent_id != ''),
  look_on INTEGER NOT NULL DEFAULT 0 CHECK (look_on IN (0, 1)),
  every_hours INTEGER NOT NULL CHECK (every_hours IN (1, 3, 6)),
  from_at TEXT NOT NULL, to_at TEXT NOT NULL CHECK (from_at < to_at),  -- HH:MM where the person is
  timezone TEXT NOT NULL,
  usd_per_day REAL NOT NULL CHECK (usd_per_day > 0),
  provider_id TEXT, model TEXT,
  sources TEXT NOT NULL CHECK (json_valid(sources)),
  next_look_at TEXT CHECK (next_look_at GLOB '????-??-??T??:??:??.???Z'),
  brief_on INTEGER NOT NULL DEFAULT 0 CHECK (brief_on IN (0, 1)),
  brief_at TEXT NOT NULL CHECK (brief_at < '12:00'),
  brief_days TEXT NOT NULL CHECK (brief_days IN ('every', 'weekdays')),
  brief_timezone TEXT NOT NULL,
  brief_telegram INTEGER NOT NULL DEFAULT 0 CHECK (brief_telegram IN (0, 1)),
  brief_since TEXT,                                                    -- a time before this one had no brief to give
  updated_at TEXT NOT NULL,
  CHECK ((provider_id IS NULL) = (model IS NULL)),
  CHECK (look_on = 0 OR (model IS NOT NULL AND next_look_at IS NOT NULL)),
  CHECK (brief_on = 0 OR brief_since IS NOT NULL)
) STRICT, WITHOUT ROWID;
-- One at a time, whoever asks.
CREATE UNIQUE INDEX home_looking_one ON home_looking(look_on) WHERE look_on = 1;
CREATE UNIQUE INDEX home_brief_one ON home_looking(brief_on) WHERE brief_on = 1;

-- The turns nobody watches. `look`: reads and suggests. `opening`: two sentences for a brief, without tools.
-- `calendar`: today's meetings, without a model.
CREATE TABLE home_looks (
  run_id TEXT PRIMARY KEY,                       -- no foreign key: it outlives a pruned run, as model_calls do
  agent_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('look', 'opening', 'calendar')),
  sources TEXT NOT NULL CHECK (json_valid(sources)),
  day TEXT NOT NULL,
  usd_per_day REAL NOT NULL,                     -- the limit it began with: a higher one lets it go on the same day
  started_at TEXT NOT NULL, ended_at TEXT,
  outcome TEXT CHECK (outcome IN ('done', 'limit', 'failed', 'stopped')),
  CHECK ((ended_at IS NULL) = (outcome IS NULL))
) STRICT, WITHOUT ROWID;
CREATE UNIQUE INDEX home_looks_open ON home_looks(kind) WHERE ended_at IS NULL;
CREATE INDEX home_looks_of ON home_looks(agent_id, kind, started_at);

-- Such a turn never leaves a card behind and starts nothing but tools that read, whatever the code before it believed.
CREATE TRIGGER home_looks_no_approval BEFORE INSERT ON approvals
WHEN EXISTS (SELECT 1 FROM home_looks WHERE run_id = NEW.run_id)
BEGIN SELECT RAISE(ABORT, 'a turn that looks around asks nobody'); END;
CREATE TRIGGER home_looks_no_question BEFORE INSERT ON agent_questions
WHEN EXISTS (SELECT 1 FROM home_looks WHERE run_id = NEW.run_id)
BEGIN SELECT RAISE(ABORT, 'a turn that looks around asks nobody'); END;
CREATE TRIGGER home_looks_only_reads BEFORE INSERT ON score_tool_runs
WHEN EXISTS (SELECT 1 FROM home_looks WHERE run_id = NEW.run_id) AND NOT (
  NEW.tool IN ('read_file', 'search_files', 'mcp') OR (NEW.tool = 'own' AND NEW.own_name IN (
    'rooms.list', 'tasks.list', 'boards.list', 'boards.read', 'apps.list', 'apps.read', 'knowledge.search', 'knowledge.read')))
BEGIN SELECT RAISE(ABORT, 'a turn that looks around only reads'); END;

-- What came out. A row stays when it is over: the same source isn't suggested again until it changes.
CREATE TABLE home_suggestions (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  at TEXT NOT NULL,
  title TEXT NOT NULL, why TEXT NOT NULL,
  source TEXT NOT NULL CHECK (json_valid(source)),
  source_key TEXT NOT NULL,
  pieces TEXT NOT NULL CHECK (json_valid(pieces)),    -- hashes of what was read of the source, by how it was read
  action TEXT CHECK (json_valid(action)),
  outside INTEGER NOT NULL CHECK (outside IN (0, 1)),
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'done', 'not_now', 'over')),
  ended_at TEXT, link TEXT,
  CHECK ((state = 'open') = (ended_at IS NULL))
) STRICT;
CREATE UNIQUE INDEX home_suggestions_open ON home_suggestions(source_key) WHERE state = 'open';
CREATE INDEX home_suggestions_source ON home_suggestions(source_key, at);

CREATE TABLE home_briefs (
  agent_id TEXT NOT NULL,
  day TEXT NOT NULL,                                  -- where the person is; one a day
  at TEXT NOT NULL,
  timezone TEXT NOT NULL,
  facts TEXT NOT NULL CHECK (json_valid(facts)),
  opening TEXT,
  PRIMARY KEY (day)
) STRICT, WITHOUT ROWID;

-- The limit of a day is kept in the calls themselves: what one may cost at most, written before it is sent.
ALTER TABLE model_calls ADD COLUMN most_usd REAL CHECK (most_usd >= 0);
ALTER TABLE model_calls ADD COLUMN limit_day TEXT CHECK ((limit_day IS NULL) = (most_usd IS NULL));
CREATE INDEX model_calls_limit_day ON model_calls(limit_day) WHERE limit_day IS NOT NULL;
