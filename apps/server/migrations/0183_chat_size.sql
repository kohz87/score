-- How full the chat of a Claude Code agent is, and where it was shortened. Tables of their own, not a new kind of message part: an older
-- Score reads messages strictly and would fail on a chat with a part that it doesn't know.
CREATE TABLE coding_context (
  job_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  -- The program's own session. Another one now: this says nothing any more.
  session_id TEXT NOT NULL,
  -- The last turn it holds for. A later one that didn't tell (an older Score): not known.
  run_id TEXT NOT NULL,
  model TEXT,
  -- Null: its chat was shortened since, and it hasn't told what that came to.
  used INTEGER CHECK (used >= 0),
  -- What the model can hold. Null: not told yet.
  window INTEGER CHECK (window > 0),
  at TEXT NOT NULL,
  PRIMARY KEY (job_id, agent_id)
) STRICT;

CREATE TABLE coding_shortenings (
  id TEXT PRIMARY KEY CHECK (length(id) > 0),
  job_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  -- The reply in which it happened and how much of it stood there. Null: between two replies.
  message_id TEXT,
  text_place INTEGER CHECK (text_place >= 0),
  by_you INTEGER NOT NULL CHECK (by_you IN (0, 1)),
  before INTEGER CHECK (before >= 0),
  -- Known with the next message of the agent.
  after INTEGER CHECK (after >= 0),
  window INTEGER CHECK (window > 0),
  summary TEXT,
  at TEXT NOT NULL
) STRICT;
CREATE INDEX coding_shortenings_job ON coding_shortenings (job_id, at);

-- The runs that only shorten a chat: no message shows them.
CREATE TABLE coding_compactions (
  run_id TEXT PRIMARY KEY CHECK (length(run_id) > 0),
  job_id TEXT NOT NULL,
  agent_id TEXT NOT NULL
) STRICT;
CREATE INDEX coding_compactions_job ON coding_compactions (job_id, agent_id);
