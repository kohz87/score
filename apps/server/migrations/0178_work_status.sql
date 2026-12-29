-- Decision 260: the to-do list that a coding agent keeps itself, one for each turn that has one. What a turn that is over left open is
-- told from the end of its run and never written here: here stands only what the agent said.
CREATE TABLE work_lists (
  run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, -- the chat that the person sees, also for a turn of its goal
  -- What it belongs to: 'chain:<message of the person>' or 'goal:<id>:<round>'.
  work TEXT NOT NULL CHECK (length(work) > 0),
  goal_id TEXT, round INTEGER,
  list TEXT NOT NULL CHECK (json_valid(list)), -- {steps, leftDone, leftOpen, changedAt}
  started_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK ((goal_id IS NULL) = (round IS NULL))
) STRICT;
CREATE INDEX work_lists_chat ON work_lists(job_id, started_at);
CREATE INDEX work_lists_work ON work_lists(job_id, work, agent_id, started_at);

-- An agent's last turn in a chat ended with an error or with a restart of Score, and nobody opened the chat since: for Home. Kept by the
-- database, as a run is ended in many places. Whether it is still news is asked when it is read. Beginning anew with the history is none.
CREATE TABLE chat_failures (
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL,
  run_id TEXT NOT NULL UNIQUE REFERENCES runs(id) ON DELETE CASCADE,
  failed_at TEXT NOT NULL,
  PRIMARY KEY (job_id, agent_id)
) STRICT;
CREATE TRIGGER chat_failed AFTER UPDATE OF status ON runs
WHEN NEW.status IN ('failed', 'interrupted') AND OLD.status NOT IN ('failed', 'interrupted') AND NEW.error IS NOT 'history_reset' BEGIN
  INSERT INTO chat_failures (job_id, agent_id, run_id, failed_at)
  SELECT j.id, m.agent_id, NEW.id, coalesce(NEW.ended_at, NEW.updated_at)
  FROM message_runs m LEFT JOIN goal_rooms g ON g.job_id = m.job_id JOIN jobs j ON j.id = coalesce(g.chat_job_id, m.job_id)
  WHERE m.run_id = NEW.id AND m.purpose IS NULL AND m.orchestration_attempt_id IS NULL AND m.stop_requested_at IS NULL
  ON CONFLICT (job_id, agent_id) DO UPDATE SET run_id = excluded.run_id, failed_at = excluded.failed_at;
END;
-- The runtime's own word came late, and it didn't fail.
CREATE TRIGGER chat_failed_not AFTER UPDATE OF status ON runs
WHEN OLD.status IN ('failed', 'interrupted') AND NEW.status NOT IN ('failed', 'interrupted') BEGIN
  DELETE FROM chat_failures WHERE run_id = NEW.id;
END;
-- The agent is at work there again.
CREATE TRIGGER chat_failed_before AFTER UPDATE OF run_id ON message_runs
WHEN NEW.run_id IS NOT NULL AND NEW.run_id IS NOT OLD.run_id AND NEW.job_id IS NOT NULL AND NEW.purpose IS NULL BEGIN
  DELETE FROM chat_failures WHERE agent_id = NEW.agent_id AND run_id != NEW.run_id
    AND job_id = coalesce((SELECT chat_job_id FROM goal_rooms WHERE job_id = NEW.job_id), NEW.job_id);
END;
