-- Decision 240: long work begins with a goal, on a card in a one-to-one chat.
CREATE TABLE goals (
  id TEXT PRIMARY KEY CHECK (length(id) > 0),
  room_id TEXT NOT NULL,
  job_id TEXT NOT NULL,
  -- The person's own message that shows the card. No other message can show it.
  message_id TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL CHECK (state IN ('filling', 'waiting', 'running', 'paused', 'ended')),
  -- Of the card: one more with every change of it, so that nobody saves or starts what they haven't read.
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  -- 0: no round has begun.
  round INTEGER NOT NULL DEFAULT 0 CHECK (round >= 0),
  -- The state of the files that the ticks of now belong to.
  commit_id TEXT,
  -- Where the goal's work comes together: a branch of its own, and the copy it is in (work_copies). NULL: none was made yet.
  branch TEXT,
  work_copy TEXT,
  -- One more with everything new: a change, a line that turned out otherwise, a finding, "Go on". The brake counts from it.
  news INTEGER NOT NULL DEFAULT 0 CHECK (news >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  started_at TEXT,
  paused_at TEXT,
  -- Which reasons there are is the contract's to say (GoalPauseReasonSchema): a new one needs no new table.
  pause_reason TEXT CHECK (length(pause_reason) > 0),
  pause_note TEXT,
  ended_at TEXT,
  outcome TEXT CHECK (outcome IN ('met', 'not_met', 'discarded')),
  end_note TEXT,
  CHECK ((state = 'paused') = (paused_at IS NOT NULL)),
  CHECK ((paused_at IS NULL) = (pause_reason IS NULL)),
  CHECK (pause_note IS NULL OR paused_at IS NOT NULL),
  CHECK ((state = 'ended') = (ended_at IS NOT NULL)),
  CHECK ((ended_at IS NULL) = (outcome IS NULL)),
  CHECK (end_note IS NULL OR ended_at IS NOT NULL),
  -- What was never started was discarded, and only that.
  CHECK (state != 'filling' OR started_at IS NULL),
  CHECK (state NOT IN ('waiting', 'running', 'paused') OR started_at IS NOT NULL),
  CHECK (outcome IS NULL OR (outcome = 'discarded') = (started_at IS NULL)),
  CHECK (round = 0 OR started_at IS NOT NULL)
) STRICT;
-- One open goal in a chat.
CREATE UNIQUE INDEX goals_open ON goals(job_id) WHERE state != 'ended';

-- The card as the person wrote it. A version that a round has worked by is never written again: a change is a new one.
CREATE TABLE goal_orders (
  goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  n INTEGER NOT NULL CHECK (n > 0),
  orders TEXT NOT NULL CHECK (json_valid(orders)),
  written_at TEXT NOT NULL,
  PRIMARY KEY (goal_id, n)
) STRICT;

CREATE TABLE goal_rounds (
  goal_id TEXT NOT NULL,
  round INTEGER NOT NULL CHECK (round > 0),
  orders_n INTEGER NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  PRIMARY KEY (goal_id, round),
  FOREIGN KEY (goal_id, orders_n) REFERENCES goal_orders(goal_id, n) ON DELETE CASCADE
) STRICT;
CREATE INDEX goal_rounds_orders ON goal_rounds(goal_id, orders_n);
CREATE TRIGGER goal_orders_stay BEFORE UPDATE ON goal_orders
WHEN EXISTS (SELECT 1 FROM goal_rounds r WHERE r.goal_id = OLD.goal_id AND r.orders_n = OLD.n)
BEGIN SELECT RAISE(ABORT, 'a round has worked by these orders'); END;

-- Who gave what to whom, as a tree: the parts of a round.
CREATE TABLE goal_parts (
  n INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE CHECK (length(id) > 0),
  goal_id TEXT NOT NULL,
  round INTEGER NOT NULL,
  -- NULL: the first part of the round, for the agent who starts.
  parent_id TEXT REFERENCES goal_parts(id) ON DELETE CASCADE,
  -- How deep it may go is the door's to say (MAX_DEPTH).
  depth INTEGER NOT NULL CHECK (depth >= 0),
  from_agent TEXT,
  agent_id TEXT NOT NULL,
  -- 1: a sub-agent of the agent's own, which works with its rights and in its name.
  own INTEGER NOT NULL DEFAULT 0 CHECK (own IN (0, 1)),
  words TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('waits', 'working', 'done', 'failed', 'stopped')),
  waits_for TEXT,
  session_id TEXT,
  work_copy TEXT,
  work_room_id TEXT,
  work_job_id TEXT,
  commit_id TEXT,
  -- 1: it changed files, so its agent can't tick a line of this goal any more, only say so.
  changed INTEGER NOT NULL DEFAULT 0 CHECK (changed IN (0, 1)),
  result TEXT,
  -- How often Score started it again after a restart, and how often its work clashed with what was joined before.
  restarts INTEGER NOT NULL DEFAULT 0 CHECK (restarts >= 0),
  clashes INTEGER NOT NULL DEFAULT 0 CHECK (clashes >= 0),
  -- What `goals.news` was when it was given.
  news INTEGER NOT NULL CHECK (news >= 0),
  given_at TEXT NOT NULL,
  ended_at TEXT,
  FOREIGN KEY (goal_id, round) REFERENCES goal_rounds(goal_id, round) ON DELETE CASCADE,
  CHECK ((parent_id IS NULL) = (depth = 0)),
  CHECK ((parent_id IS NULL) = (from_agent IS NULL)),
  -- Nobody gives a part to itself; a sub-agent of one's own is no other agent.
  CHECK (from_agent IS NULL OR (from_agent = agent_id) = (own = 1)),
  CHECK (own = 0 OR parent_id IS NOT NULL),
  CHECK ((state IN ('waits', 'working')) = (ended_at IS NULL)),
  CHECK (waits_for IS NULL OR state = 'waits'),
  CHECK (changed = 0 OR commit_id IS NOT NULL),
  CHECK (work_job_id IS NULL OR work_room_id IS NOT NULL)
) STRICT;
CREATE UNIQUE INDEX goal_parts_first ON goal_parts(goal_id, round) WHERE parent_id IS NULL;
CREATE INDEX goal_parts_round ON goal_parts(goal_id, round, n);
CREATE INDEX goal_parts_parent ON goal_parts(parent_id) WHERE parent_id IS NOT NULL;

-- What was found of a line, for one state of the files. Never changed: the newest one counts.
CREATE TABLE goal_ticks (
  n INTEGER PRIMARY KEY,
  goal_id TEXT NOT NULL,
  round INTEGER NOT NULL,
  line_id TEXT NOT NULL,
  -- The line as it was read: for other words it says nothing.
  kind TEXT NOT NULL CHECK (kind IN ('see', 'command')),
  words TEXT NOT NULL,
  commit_id TEXT NOT NULL,
  -- NULL: Score ran the command.
  agent_id TEXT,
  met INTEGER NOT NULL CHECK (met IN (0, 1)),
  note TEXT,
  at TEXT NOT NULL,
  FOREIGN KEY (goal_id, round) REFERENCES goal_rounds(goal_id, round) ON DELETE CASCADE,
  CHECK ((kind = 'command') = (agent_id IS NULL))
) STRICT;
CREATE INDEX goal_ticks_line ON goal_ticks(goal_id, line_id, n);
CREATE INDEX goal_ticks_round ON goal_ticks(goal_id, round);
CREATE TRIGGER goal_ticks_stay BEFORE UPDATE ON goal_ticks
BEGIN SELECT RAISE(ABORT, 'what was found stays as it was written'); END;
