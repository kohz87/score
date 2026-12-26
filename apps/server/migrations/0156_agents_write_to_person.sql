-- RT.U5-2 (decision 231): an agent writes to the linked person in Telegram because the person asked for it. Nothing here names a
-- recipient: what goes out goes to the one linked account, as everything in `telegram_outbox` does.
ALTER TABLE telegram_bot ADD COLUMN agents_write INTEGER NOT NULL DEFAULT 1 CHECK (agents_write IN (0, 1));

CREATE TABLE telegram_writers ( -- what the person chose for an agent; without a row only the main agent may
  agent_id TEXT PRIMARY KEY CHECK (agent_id != ''), may INTEGER NOT NULL CHECK (may IN (0, 1))
) STRICT;

CREATE TABLE telegram_tells ( -- no words: those stand in the chat in Score. The limits count these rows, also after an unlink
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL CHECK (agent_id != ''), room_id TEXT NOT NULL, job_id TEXT,
  turn_id TEXT NOT NULL,           -- the turn that wrote it
  message_id TEXT NOT NULL UNIQUE, -- the same in Score
  digest TEXT NOT NULL,            -- of its words and files: one turn says the same thing once
  -- unknown: Telegram never said whether it took it, and it isn't sent again.
  state TEXT NOT NULL DEFAULT 'waits' CHECK (state IN ('waits', 'sent', 'ended', 'unknown')),
  shown TEXT NOT NULL DEFAULT 'waits', -- the state that its message in Score says
  at TEXT NOT NULL,
  UNIQUE (turn_id, digest)
) STRICT;
CREATE INDEX telegram_tells_at ON telegram_tells(at);
CREATE INDEX telegram_tells_unshown ON telegram_tells(id) WHERE shown != state;

ALTER TABLE telegram_outbox ADD COLUMN tell_id TEXT;
-- Written down before Telegram is asked. After a crash such a row may have arrived, so it is never asked for again.
ALTER TABLE telegram_outbox ADD COLUMN begun_at TEXT;
CREATE INDEX telegram_outbox_tell ON telegram_outbox(tell_id) WHERE tell_id IS NOT NULL;
CREATE TRIGGER telegram_outbox_begun_once BEFORE UPDATE OF begun_at ON telegram_outbox
WHEN OLD.begun_at IS NOT NULL AND NEW.begun_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'this was begun before'); END;

-- How the words of a tell went is how the tell went. Its files go after them and change nothing.
CREATE TRIGGER telegram_tells_went AFTER UPDATE OF state ON telegram_outbox
WHEN NEW.state != 'waiting' AND NEW.origin = 'tell:' || NEW.tell_id
BEGIN
  UPDATE telegram_tells SET state = CASE NEW.state WHEN 'sent' THEN 'sent' ELSE 'ended' END
    WHERE id = NEW.tell_id AND state = 'waits';
END;
CREATE TRIGGER telegram_tells_gone AFTER DELETE ON telegram_outbox
WHEN OLD.state = 'waiting' AND OLD.origin = 'tell:' || OLD.tell_id
BEGIN
  UPDATE telegram_tells SET state = CASE WHEN OLD.begun_at IS NULL THEN 'ended' ELSE 'unknown' END
    WHERE id = OLD.tell_id AND state = 'waits';
END;

-- Pause, Stop, a removed agent and a deleted message end what waits, whoever writes them. What was begun is with Telegram already.
CREATE TRIGGER telegram_tells_agent_paused AFTER INSERT ON agent_pauses
BEGIN
  UPDATE telegram_outbox SET state = 'dropped', body = '{}' WHERE state = 'waiting' AND begun_at IS NULL
    AND tell_id IN (SELECT id FROM telegram_tells WHERE agent_id = NEW.agent_id);
END;
CREATE TRIGGER telegram_tells_all_paused AFTER UPDATE OF paused_at ON team_state WHEN NEW.paused_at IS NOT NULL
BEGIN
  UPDATE telegram_outbox SET state = 'dropped', body = '{}'
    WHERE state = 'waiting' AND begun_at IS NULL AND tell_id IS NOT NULL;
END;
CREATE TRIGGER telegram_tells_stopped AFTER UPDATE OF stop_requested_at ON message_runs
WHEN NEW.stop_requested_at IS NOT NULL
BEGIN
  UPDATE telegram_outbox SET state = 'dropped', body = '{}' WHERE state = 'waiting' AND begun_at IS NULL
    AND tell_id IN (SELECT t.id FROM message_runs m JOIN telegram_tells t ON t.turn_id = m.turn_id
      WHERE m.chain_id = NEW.chain_id);
END;
CREATE TRIGGER telegram_tells_deleted AFTER UPDATE OF deleted_at ON messages WHEN NEW.deleted_at IS NOT NULL
BEGIN
  UPDATE telegram_outbox SET state = 'dropped', body = '{}' WHERE state = 'waiting' AND begun_at IS NULL
    AND tell_id IN (SELECT id FROM telegram_tells WHERE message_id = NEW.id);
END;
-- A deleted chat takes its rows with it.
CREATE TRIGGER telegram_tells_message_gone AFTER DELETE ON messages
BEGIN
  UPDATE telegram_outbox SET state = 'dropped', body = '{}' WHERE state = 'waiting' AND begun_at IS NULL
    AND tell_id IN (SELECT id FROM telegram_tells WHERE message_id = OLD.id);
END;
-- Nobody who gets its id later may have what it was allowed.
CREATE TRIGGER telegram_writers_removed AFTER UPDATE OF removed_at ON agent_profiles WHEN NEW.removed_at IS NOT NULL
BEGIN
  DELETE FROM telegram_writers WHERE agent_id = NEW.id;
  UPDATE telegram_outbox SET state = 'dropped', body = '{}' WHERE state = 'waiting' AND begun_at IS NULL
    AND tell_id IN (SELECT id FROM telegram_tells WHERE agent_id = NEW.id);
END;
CREATE TRIGGER telegram_writers_disconnected AFTER DELETE ON telegram_bot
BEGIN DELETE FROM telegram_writers; END;

-- What the person typed about Telegram, noted where they typed it: many rows stand under their name that others wrote. Only the
-- sentences that name it. What was there before this has no note, so it doesn't count as asked.
CREATE TABLE typed_words (
  kind TEXT NOT NULL CHECK (kind IN ('message', 'task', 'change', 'job')),
  id TEXT NOT NULL,
  text TEXT NOT NULL, says TEXT NOT NULL CHECK (says IN ('yes', 'no')), at TEXT NOT NULL,
  PRIMARY KEY (kind, id)
) STRICT;
CREATE TRIGGER typed_words_message_gone AFTER DELETE ON messages
BEGIN DELETE FROM typed_words WHERE kind = 'message' AND id = OLD.id; END;
CREATE TRIGGER typed_words_task_gone AFTER DELETE ON score_tasks
BEGIN DELETE FROM typed_words WHERE kind IN ('task', 'change') AND id = OLD.id; END;
CREATE TRIGGER typed_words_job_gone AFTER DELETE ON score_repeating
BEGIN DELETE FROM typed_words WHERE kind = 'job' AND id = OLD.id; END;
