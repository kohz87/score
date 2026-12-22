-- RT.R5: Score's own repeating jobs and tasks. job_id, message_id, run_id and score_tasks.room_id have no foreign key on
-- purpose: deleting a chat must not delete the record that work was done. `origin` takes 'hermes' for the import of R7.
CREATE TABLE score_repeating (
  id TEXT PRIMARY KEY CHECK (id GLOB 'rj_*'), agent_id TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200), prompt TEXT NOT NULL CHECK (length(prompt) BETWEEN 1 AND 32000),
  schedule TEXT NOT NULL, timezone TEXT NOT NULL,        -- five-field cron, 'every N…', or 'at <UTC time>'
  room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL,  -- NULL: the agent's Direct chat
  model TEXT CHECK (model IS NULL OR json_valid(model)), -- NULL: the agent's own model
  spend_cap_usd REAL CHECK (spend_cap_usd > 0),         -- NULL: no cap; only a person sets one
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)), paused_reason TEXT, -- why Score turned it off itself
  anchor_at TEXT NOT NULL,
  next_run_at TEXT CHECK (next_run_at GLOB '????-??-??T??:??:??.???Z'), -- compared as text, so one form only
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT,
  CHECK (enabled = 0 OR (next_run_at IS NOT NULL AND removed_at IS NULL))
) STRICT;
CREATE INDEX score_repeating_due ON score_repeating(next_run_at) WHERE enabled = 1;
CREATE INDEX score_repeating_agent ON score_repeating(agent_id) WHERE removed_at IS NULL;
CREATE INDEX score_repeating_room ON score_repeating(room_id) WHERE room_id IS NOT NULL;
CREATE TABLE score_fires ( -- one row per time a job was due or run by hand
  repeating_id TEXT NOT NULL REFERENCES score_repeating(id),
  due_at TEXT NOT NULL CHECK (due_at GLOB '????-??-??T??:??:??.???Z'), -- one form, so one time has one key
  outcome TEXT NOT NULL CHECK (outcome IN ('started', 'waiting', 'missed', 'skipped', 'failed')),
  missed INTEGER NOT NULL DEFAULT 0 CHECK (missed >= 0), job_id TEXT, message_id TEXT, reason TEXT,
  by_hand INTEGER NOT NULL DEFAULT 0 CHECK (by_hand IN (0, 1)), noted_at TEXT NOT NULL, -- by_hand: "Run now"
  PRIMARY KEY (repeating_id, due_at)
) STRICT, WITHOUT ROWID;
CREATE TABLE score_tasks (
  id TEXT PRIMARY KEY CHECK (id GLOB 'st_*'), n INTEGER NOT NULL UNIQUE CHECK (n > 0), -- the key people see: T-12
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 1000), body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('todo', 'ready', 'scheduled', 'running', 'review', 'blocked', 'done', 'archived')),
  assignee TEXT, room_id TEXT, created_by TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('person', 'agent', 'plan', 'hermes')), origin_key TEXT UNIQUE, -- a create sent twice
  wanted INTEGER NOT NULL DEFAULT 0 CHECK (wanted IN (0, 1)), -- somebody started it; it may still wait for others
  job_id TEXT, message_id TEXT, run_id TEXT, tries INTEGER NOT NULL DEFAULT 0, note TEXT, revision INTEGER NOT NULL DEFAULT 1,
  answer TEXT CHECK (answer IS NULL OR json_valid(answer)), -- what tasks.finish or tasks.block said, until the work is quiet
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, started_at TEXT, completed_at TEXT,
  CHECK ((status = 'done') = (completed_at IS NOT NULL) OR status = 'archived'),
  CHECK (status != 'running' OR (assignee IS NOT NULL AND job_id IS NOT NULL AND message_id IS NOT NULL)),
  CHECK (status NOT IN ('ready', 'running') OR wanted = 1)
) STRICT;
CREATE INDEX score_tasks_ready ON score_tasks(created_at) WHERE status = 'ready';
CREATE INDEX score_tasks_job ON score_tasks(job_id) WHERE job_id IS NOT NULL;
CREATE TABLE score_task_links (
  task_id TEXT NOT NULL REFERENCES score_tasks(id), depends_on TEXT NOT NULL REFERENCES score_tasks(id),
  PRIMARY KEY (task_id, depends_on), CHECK (task_id != depends_on)
) STRICT, WITHOUT ROWID;
CREATE INDEX score_task_links_back ON score_task_links(depends_on);
CREATE TABLE score_task_activity (
  task_id TEXT NOT NULL REFERENCES score_tasks(id), n INTEGER NOT NULL, at TEXT NOT NULL,
  author TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY (task_id, n)
) STRICT, WITHOUT ROWID;
