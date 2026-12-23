-- migrate: foreign_keys=off
-- RT.U4: Code. `folder` is what everything hangs on: the hash of the folder's real path, so that an agent's folder and a
-- project that are one folder on the disk are one here too. `ref` is how the person reached it, `agent:<id>` or
-- `project:<id>`. Chats, messages and agents are named without a link: what a person wrote stays when they go.

-- What a person is asked before a push, a pull or a risky command. Not in `approvals`: those belong to the calls of agents,
-- and know rules and "for this session". This answer is for once, and for what `card` says.
CREATE TABLE code_asks (
  id TEXT NOT NULL PRIMARY KEY CHECK (id != ''),
  folder TEXT NOT NULL CHECK (length(folder) = 64 AND folder NOT GLOB '*[^0-9a-f]*'),
  ref TEXT NOT NULL CHECK (ref GLOB 'agent:?*' OR ref GLOB 'project:?*'),
  kind TEXT NOT NULL CHECK (kind IN ('push', 'pull', 'command')),
  card TEXT NOT NULL CHECK (json_valid(card) AND json_type(card) = 'object'), -- all that the person decides on
  digest TEXT NOT NULL CHECK (length(digest) = 64 AND digest NOT GLOB '*[^0-9a-f]*'), -- of the kind, the folder and the card
  state TEXT NOT NULL CHECK (state IN ('open', 'allowed', 'refused', 'expired', 'used')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  decided_by TEXT CHECK (decided_by != ''),
  result TEXT CHECK (json_valid(result)), -- how the push or pull ended
  CHECK (created_at < expires_at),
  CHECK ((decided_at IS NULL) = (decided_by IS NULL)),
  CHECK (state != 'open' OR decided_at IS NULL),
  CHECK (state NOT IN ('allowed', 'refused', 'used') OR decided_at IS NOT NULL),
  CHECK (state NOT IN ('allowed', 'used') OR decided_at < expires_at),
  CHECK (result IS NULL OR state = 'used')
) STRICT, WITHOUT ROWID; -- so no hidden row number is a second way to replace a row
CREATE INDEX code_asks_open ON code_asks(expires_at) WHERE state = 'open';
-- INSERT OR REPLACE takes the old row away without asking the trigger for deleting.
CREATE TRIGGER code_asks_begin BEFORE INSERT ON code_asks
BEGIN
  SELECT RAISE(ABORT, 'an ask cannot be replaced') WHERE EXISTS (SELECT 1 FROM code_asks WHERE id = NEW.id);
  SELECT RAISE(ABORT, 'an ask begins as open') WHERE NEW.state != 'open';
END;
CREATE TRIGGER code_asks_stay BEFORE UPDATE ON code_asks
WHEN NEW.id IS NOT OLD.id OR NEW.folder IS NOT OLD.folder OR NEW.ref IS NOT OLD.ref OR NEW.kind IS NOT OLD.kind
  OR NEW.card IS NOT OLD.card OR NEW.digest IS NOT OLD.digest
  OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
  OR ((NEW.decided_at IS NOT OLD.decided_at OR NEW.decided_by IS NOT OLD.decided_by) AND OLD.state != 'open')
  OR (NEW.result IS NOT OLD.result AND OLD.result IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'what an ask says cannot change, nor its answer');
END;
-- Also when the state is set to what it is: whoever uses an ask a second time is told so.
CREATE TRIGGER code_asks_once BEFORE UPDATE OF state ON code_asks
WHEN NOT (OLD.state = 'open' AND NEW.state IN ('allowed', 'refused', 'expired'))
  AND NOT (OLD.state = 'allowed' AND NEW.state IN ('used', 'expired'))
BEGIN
  SELECT RAISE(ABORT, 'an ask is answered once and used once');
END;
CREATE TRIGGER code_asks_kept BEFORE DELETE ON code_asks WHEN OLD.state IN ('open', 'allowed')
BEGIN
  SELECT RAISE(ABORT, 'an ask is closed first');
END;

-- A line of the terminal, or what Git was asked to do in the box. Its sandboxes go first (`score_sandboxes`), then it may.
CREATE TABLE code_commands (
  id TEXT NOT NULL PRIMARY KEY CHECK (id != ''),
  folder TEXT NOT NULL CHECK (length(folder) = 64 AND folder NOT GLOB '*[^0-9a-f]*'),
  ref TEXT NOT NULL CHECK (ref GLOB 'agent:?*' OR ref GLOB 'project:?*'),
  kind TEXT NOT NULL CHECK (kind IN ('terminal', 'git')),
  command TEXT NOT NULL CHECK (command != ''),
  ask_id TEXT UNIQUE REFERENCES code_asks(id), -- one answer starts one command
  state TEXT NOT NULL CHECK (state IN ('asking', 'running', 'ended', 'refused', 'lost')),
  exit_code INTEGER, -- null on an ended one: it was stopped, or reached its time limit
  note TEXT CHECK (note != ''), -- a sentence: why it didn't run, or didn't end by itself
  created_at TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT,
  cut INTEGER NOT NULL DEFAULT 0 CHECK (cut IN (0, 1)), -- there was more output than was kept
  output TEXT NOT NULL DEFAULT '' CHECK (octet_length(output) <= 262144), -- redacted; last, so that a list needn't read it
  CHECK (state != 'asking' OR ask_id IS NOT NULL),
  CHECK ((state IN ('asking', 'refused')) = (started_at IS NULL)),
  CHECK ((state IN ('asking', 'running')) = (ended_at IS NULL)),
  CHECK (exit_code IS NULL OR state = 'ended')
) STRICT;
CREATE INDEX code_commands_folder ON code_commands(folder, created_at);
CREATE TRIGGER code_commands_begin BEFORE INSERT ON code_commands
BEGIN
  SELECT RAISE(ABORT, 'a command cannot be replaced')
  WHERE EXISTS (SELECT 1 FROM code_commands WHERE id = NEW.id OR ask_id = NEW.ask_id OR rowid = NEW.rowid);
  SELECT RAISE(ABORT, 'a command is running, refused, or asks first')
  WHERE NOT (NEW.ask_id IS NULL AND NEW.state IN ('running', 'refused'))
    AND NOT (NEW.state = 'asking' AND EXISTS (
      SELECT 1 FROM code_asks WHERE id = NEW.ask_id AND kind = 'command' AND state = 'open' AND folder = NEW.folder
    ));
END;
CREATE TRIGGER code_commands_stay BEFORE UPDATE ON code_commands
WHEN NEW.id IS NOT OLD.id OR NEW.rowid IS NOT OLD.rowid OR NEW.folder IS NOT OLD.folder OR NEW.ref IS NOT OLD.ref
  OR NEW.kind IS NOT OLD.kind OR NEW.command IS NOT OLD.command OR NEW.ask_id IS NOT OLD.ask_id
  OR NEW.created_at IS NOT OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'a stored command cannot become another one');
END;
CREATE TRIGGER code_commands_once BEFORE UPDATE OF state ON code_commands
BEGIN
  SELECT RAISE(ABORT, 'a command starts once and ends once')
  WHERE NOT (OLD.state = 'asking' AND NEW.state IN ('running', 'refused'))
    AND NOT (OLD.state = 'running' AND NEW.state IN ('ended', 'lost'));
  SELECT RAISE(ABORT, 'a command that asks starts on a used answer')
  WHERE OLD.state = 'asking' AND NEW.state = 'running'
    AND NOT EXISTS (SELECT 1 FROM code_asks WHERE id = OLD.ask_id AND state = 'used');
END;

-- Where a folder was last pushed to or pulled from, with a person's yes. Another address is new, and the card says so.
CREATE TABLE code_remotes (
  folder TEXT NOT NULL PRIMARY KEY CHECK (length(folder) = 64 AND folder NOT GLOB '*[^0-9a-f]*'),
  address TEXT NOT NULL CHECK (address != ''),
  confirmed_at TEXT NOT NULL
) STRICT;

CREATE TABLE code_reviews (
  id TEXT NOT NULL PRIMARY KEY CHECK (id != ''),
  folder TEXT NOT NULL CHECK (length(folder) = 64 AND folder NOT GLOB '*[^0-9a-f]*'),
  ref TEXT NOT NULL CHECK (ref GLOB 'agent:?*' OR ref GLOB 'project:?*'),
  branch TEXT NOT NULL CHECK (branch != ''),
  base TEXT NOT NULL CHECK (base != ''),
  commit_id TEXT NOT NULL CHECK (length(commit_id) IN (40, 64) AND commit_id NOT GLOB '*[^0-9a-f]*'),
  reviewer TEXT NOT NULL CHECK (reviewer != ''), -- an agent
  room_id TEXT,
  message_id TEXT UNIQUE, -- null until it was sent
  state TEXT NOT NULL CHECK (state IN ('asked', 'reading', 'answered', 'failed')),
  at TEXT NOT NULL,
  CHECK ((room_id IS NULL) = (message_id IS NULL))
) STRICT;
CREATE INDEX code_reviews_folder ON code_reviews(folder, at);

-- `review_comments` needs a job and an agent; these have neither. The place in today's file is worked out when it is read.
CREATE TABLE line_comments (
  id TEXT NOT NULL PRIMARY KEY CHECK (id != ''),
  folder TEXT NOT NULL CHECK (length(folder) = 64 AND folder NOT GLOB '*[^0-9a-f]*'),
  ref TEXT NOT NULL CHECK (ref GLOB 'agent:?*' OR ref GLOB 'project:?*'),
  path TEXT NOT NULL CHECK (path != ''),
  line INTEGER NOT NULL CHECK (line > 0), -- as it was when the comment was written, like the three texts
  line_text TEXT NOT NULL,
  lines_before TEXT NOT NULL DEFAULT '',
  lines_after TEXT NOT NULL DEFAULT '',
  by_kind TEXT NOT NULL CHECK (by_kind IN ('person', 'agent')),
  by_id TEXT NOT NULL CHECK (by_id != ''),
  text TEXT NOT NULL CHECK (octet_length(text) BETWEEN 1 AND 16384),
  at TEXT NOT NULL,
  answer_to TEXT REFERENCES line_comments(id) CHECK (answer_to != id),
  review_id TEXT REFERENCES code_reviews(id), -- a finding of that review
  resolved_at TEXT,
  to_agent TEXT CHECK (to_agent != ''), -- null: a note, only for the person
  room_id TEXT,
  message_id TEXT UNIQUE, -- null until it was sent
  CHECK ((room_id IS NULL) = (message_id IS NULL)),
  CHECK (message_id IS NULL OR to_agent IS NOT NULL)
) STRICT;
CREATE INDEX line_comments_file ON line_comments(folder, path);
CREATE INDEX line_comments_answers ON line_comments(answer_to) WHERE answer_to IS NOT NULL;
CREATE INDEX line_comments_review ON line_comments(review_id) WHERE review_id IS NOT NULL;

-- A sandbox now belongs to a run or to a person's command. SQLite can't take a NOT NULL away, so the table is rebuilt with
-- every row and both indexes it had. It had no trigger.
CREATE TABLE score_sandboxes_new ( -- a container or a local process, until it is known to be gone
  id TEXT PRIMARY KEY, run_id TEXT REFERENCES runs(id), agent_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('docker', 'local')),
  container_id TEXT, pid INTEGER, process_start TEXT, -- start time from /proc, so a reused pid isn't ours
  created_at TEXT NOT NULL, gone_at TEXT,
  code_command_id TEXT REFERENCES code_commands(id),
  CHECK ((kind = 'docker') = (container_id IS NOT NULL)), CHECK ((pid IS NULL) = (process_start IS NULL)),
  CHECK ((run_id IS NULL) = (code_command_id IS NOT NULL)),
  -- A person's command never holds an agent back, and never runs without Docker.
  CHECK ((agent_id IS NULL) = (code_command_id IS NOT NULL)), CHECK (code_command_id IS NULL OR kind = 'docker')
) STRICT;
INSERT INTO score_sandboxes_new (id, run_id, agent_id, kind, container_id, pid, process_start, created_at, gone_at)
SELECT id, run_id, agent_id, kind, container_id, pid, process_start, created_at, gone_at FROM score_sandboxes;
DROP TABLE score_sandboxes;
ALTER TABLE score_sandboxes_new RENAME TO score_sandboxes;
CREATE INDEX score_sandboxes_open ON score_sandboxes(agent_id) WHERE gone_at IS NULL;
CREATE INDEX score_sandboxes_run ON score_sandboxes(run_id); -- for deletes
CREATE INDEX score_sandboxes_code ON score_sandboxes(code_command_id) WHERE code_command_id IS NOT NULL; -- for deletes
