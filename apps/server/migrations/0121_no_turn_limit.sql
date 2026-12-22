-- DECISIONS 197: agents in a room talk without a turn limit. NULL = no limit; a number is a limit a person chose. The old
-- columns (exchange_budget, job_turn_limit, exchanges.budget) can't hold NULL: they stay as they were and nothing reads
-- them. The old defaults 8 and 40 become no limit. A job's old limit stays only below 40: "more turns", a step in and the
-- lead's extension all raised that column, so 48 is nearly always a default that was raised. A limit above 40 that a person
-- did choose is lost with them, as is a chosen 8 or 40: neither can be told apart, and a talk that goes on is the default.
ALTER TABLE jobs ADD COLUMN turns_max INTEGER CHECK (turns_max IS NULL OR turns_max >= 1);
-- Only turns queued after this moment count toward turns_max ('' = all): a limit set on a running job counts from then.
ALTER TABLE jobs ADD COLUMN turns_from TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN exchange_turns_max INTEGER CHECK (exchange_turns_max IS NULL OR exchange_turns_max >= 1);
ALTER TABLE exchanges ADD COLUMN turns_max INTEGER CHECK (turns_max IS NULL OR turns_max >= 1);
UPDATE jobs SET turns_max = CASE WHEN job_turn_limit < 40 THEN job_turn_limit END, exchange_turns_max = NULLIF(exchange_budget, 8);
UPDATE exchanges SET turns_max = budget
  WHERE (SELECT j.exchange_turns_max FROM jobs j WHERE j.id = exchanges.job_id) IS NOT NULL;

-- Subagents pause a talk only at a total a person chose; at the default no more are started and the talk goes on. By the
-- same reasoning as above only a total below the old default 20 was surely chosen.
ALTER TABLE jobs ADD COLUMN subagents_total_chosen INTEGER NOT NULL DEFAULT 0 CHECK (subagents_total_chosen IN (0, 1));
UPDATE jobs SET subagents_total_chosen = 1 WHERE subagents_max_total < 20;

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

-- The messages a job's results are read from (`exchanges/results.ts` asks with these exact words).
CREATE INDEX messages_results ON messages (job_id, created_at, id)
  WHERE author_kind = 'agent' AND deleted_at IS NULL
    AND (instr(parts, '"kind":"file"') > 0 OR instr(parts, '"kind":"document"') > 0 OR instr(parts, '"kind":"workspace"') > 0);

-- What a job has cost, kept by the database, so that a spend cap doesn't add up every run before each turn. In whole
-- billionths of a dollar: adding and taking off fractions would drift. `cost_unknown_at` is when a run that is over ended
-- without a known cost. A turn's run exists before the turn names it and can't be deleted while it does (the foreign key),
-- so only changes of `runs` count. A later rebuild of runs or message_runs must recreate these triggers.
ALTER TABLE jobs ADD COLUMN spent_nanos INTEGER NOT NULL DEFAULT 0;
ALTER TABLE message_runs ADD COLUMN spent_nanos INTEGER NOT NULL DEFAULT 0;
ALTER TABLE message_runs ADD COLUMN cost_unknown_at TEXT;
CREATE VIEW run_costs AS
  SELECT id, CAST(ROUND(MIN(COALESCE(cost_usd, 0), 1e6) * 1e9) AS INTEGER) AS nanos,
    CASE WHEN status != 'running' AND (cost_usd IS NULL OR cost_kind = 'unknown') THEN COALESCE(ended_at, started_at) END
      AS unknown_at
  FROM runs;
UPDATE message_runs SET (spent_nanos, cost_unknown_at) = (SELECT nanos, unknown_at FROM run_costs WHERE id = run_id)
  WHERE run_id IS NOT NULL;
UPDATE jobs SET spent_nanos = (SELECT COALESCE(SUM(m.spent_nanos), 0) FROM message_runs m WHERE m.job_id = jobs.id);
CREATE INDEX message_runs_cost_unknown ON message_runs (job_id, cost_unknown_at) WHERE cost_unknown_at IS NOT NULL;
CREATE TRIGGER runs_cost_update AFTER UPDATE OF status, cost_usd, cost_kind, started_at, ended_at ON runs
BEGIN
  UPDATE message_runs SET (spent_nanos, cost_unknown_at) = (SELECT nanos, unknown_at FROM run_costs WHERE id = NEW.id)
    WHERE run_id = NEW.id;
END;
CREATE TRIGGER message_runs_cost_insert AFTER INSERT ON message_runs WHEN NEW.run_id IS NOT NULL
BEGIN
  UPDATE message_runs SET (spent_nanos, cost_unknown_at) = (SELECT nanos, unknown_at FROM run_costs WHERE id = NEW.run_id)
    WHERE message_id = NEW.message_id;
END;
CREATE TRIGGER message_runs_cost_run AFTER UPDATE OF run_id ON message_runs WHEN NEW.run_id IS NOT OLD.run_id
BEGIN
  UPDATE message_runs SET
    spent_nanos = COALESCE((SELECT nanos FROM run_costs WHERE id = NEW.run_id), 0),
    cost_unknown_at = (SELECT unknown_at FROM run_costs WHERE id = NEW.run_id)
    WHERE message_id = NEW.message_id;
END;
CREATE TRIGGER message_runs_spent_update AFTER UPDATE OF job_id, spent_nanos ON message_runs
  WHEN NEW.job_id IS NOT OLD.job_id OR NEW.spent_nanos != OLD.spent_nanos
BEGIN
  UPDATE jobs SET spent_nanos = spent_nanos - OLD.spent_nanos WHERE id = OLD.job_id;
  UPDATE jobs SET spent_nanos = spent_nanos + NEW.spent_nanos WHERE id = NEW.job_id;
END;
CREATE TRIGGER message_runs_spent_delete AFTER DELETE ON message_runs WHEN OLD.spent_nanos != 0
BEGIN
  UPDATE jobs SET spent_nanos = spent_nanos - OLD.spent_nanos WHERE id = OLD.job_id;
END;
