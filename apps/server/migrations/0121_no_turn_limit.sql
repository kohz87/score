-- DECISIONS 197: agents in a room talk without a turn limit. NULL = no limit; a number is a limit a person chose. The old
-- columns (exchange_budget, job_turn_limit, exchanges.budget) can't hold NULL: they stay as they were and nothing reads
-- them. The old defaults 8 and 40 become no limit.
ALTER TABLE jobs ADD COLUMN turns_max INTEGER CHECK (turns_max IS NULL OR turns_max >= 1);
-- Only turns queued after this moment count toward turns_max ('' = all): a limit set on a running job counts from then.
ALTER TABLE jobs ADD COLUMN turns_from TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN exchange_turns_max INTEGER CHECK (exchange_turns_max IS NULL OR exchange_turns_max >= 1);
ALTER TABLE exchanges ADD COLUMN turns_max INTEGER CHECK (turns_max IS NULL OR turns_max >= 1);
UPDATE jobs SET turns_max = NULLIF(job_turn_limit, 40), exchange_turns_max = NULLIF(exchange_budget, 8);
UPDATE exchanges SET turns_max = budget
  WHERE (SELECT j.exchange_turns_max FROM jobs j WHERE j.id = exchanges.job_id) IS NOT NULL;

-- A conversation may now go on for thousands of turns, so what each turn reads must not grow with it.
CREATE INDEX message_runs_job_state ON message_runs (job_id, state);
CREATE INDEX message_runs_job_created ON message_runs (job_id, created_at);
CREATE INDEX messages_job_author ON messages (job_id, author_kind, created_at, id) WHERE deleted_at IS NULL;
CREATE INDEX messages_room_deleted ON messages (room_id, deleted_at) WHERE deleted_at IS NOT NULL;
-- instr, as an index allows no LIKE; `message-reads.ts` asks with these exact words.
CREATE INDEX messages_summaries ON messages (room_id, created_at, id) WHERE instr(parts, '"kind":"summary"') > 0;
CREATE INDEX exchanges_parent ON exchanges (parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX exchanges_decider ON exchanges (decider_turn_id) WHERE decider_turn_id IS NOT NULL;

-- How many messages a job shows, kept by the database. A later rebuild of messages must recreate these triggers.
ALTER TABLE jobs ADD COLUMN message_count INTEGER NOT NULL DEFAULT 0;
UPDATE jobs SET message_count = (SELECT count(*) FROM messages m WHERE m.job_id = jobs.id AND m.deleted_at IS NULL);
CREATE TRIGGER messages_count_insert AFTER INSERT ON messages WHEN NEW.job_id IS NOT NULL AND NEW.deleted_at IS NULL
BEGIN
  UPDATE jobs SET message_count = message_count + 1 WHERE id = NEW.job_id;
END;
CREATE TRIGGER messages_count_update AFTER UPDATE OF job_id, deleted_at ON messages
BEGIN
  UPDATE jobs SET message_count = message_count - 1 WHERE id = OLD.job_id AND OLD.deleted_at IS NULL;
  UPDATE jobs SET message_count = message_count + 1 WHERE id = NEW.job_id AND NEW.deleted_at IS NULL;
END;
CREATE TRIGGER messages_count_delete AFTER DELETE ON messages WHEN OLD.job_id IS NOT NULL AND OLD.deleted_at IS NULL
BEGIN
  UPDATE jobs SET message_count = message_count - 1 WHERE id = OLD.job_id;
END;
