-- The main agent (RT.U5-1). Who it is stands in `meta` (`mainAgent`); its chat is the first thread of its Direct chat.

-- Work that an agent gave to somebody from its chat with the person. The result comes back there.
CREATE TABLE passed_tasks (
  task_id TEXT PRIMARY KEY REFERENCES score_tasks(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL CHECK (agent_id != ''), -- who gave it
  room_id TEXT NOT NULL,
  job_id TEXT NOT NULL,
  chain_id TEXT NOT NULL,   -- the person's message that it goes back to
  message_id TEXT NOT NULL, -- the reply that gave it
  -- The line of the task's activity up to which its endings were told. Written with the turn that tells it, so none is told twice.
  told INTEGER NOT NULL DEFAULT 0 CHECK (told >= 0),
  -- Given out after words of the web or of strangers had reached the chat: only the person starts it.
  held INTEGER NOT NULL DEFAULT 0 CHECK (held IN (0, 1)),
  -- Its result was told and came from a chat that had read the web: from then on the web has reached this chat too.
  web INTEGER NOT NULL DEFAULT 0 CHECK (web IN (0, 1))
) STRICT;
CREATE INDEX passed_tasks_chat ON passed_tasks(room_id, job_id);
CREATE INDEX passed_tasks_chain ON passed_tasks(chain_id);

-- What the person wrote from Home to another agent. The message itself is in that agent's Direct chat.
CREATE TABLE home_sent (
  message_id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL CHECK (agent_id != ''),
  at TEXT NOT NULL
) STRICT;
CREATE INDEX home_sent_at ON home_sent(at);
