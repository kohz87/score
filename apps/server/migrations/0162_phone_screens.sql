-- Decision 237: the screens of the agents on a phone.
--
-- A phone can stop the one work it sees on a screen, and that stands beside the rest it did. A CHECK can't be changed,
-- so the table is built anew with every line as it was.
DROP TRIGGER phone_acts_stay;
ALTER TABLE phone_acts RENAME TO phone_acts_before;
CREATE TABLE phone_acts (
  n INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  phone_id TEXT NOT NULL CHECK (length(phone_id) = 36),
  phone_name TEXT NOT NULL,
  act TEXT NOT NULL CHECK (act IN ('pause', 'resume', 'pause_all', 'resume_all', 'model', 'stop')),
  agent_id TEXT, agent_name TEXT,
  detail TEXT, -- of a model: from which one to which one; of a stop: what was stopped, when it has a name
  CHECK ((agent_id IS NULL) = (act IN ('pause_all', 'resume_all'))),
  CHECK ((agent_id IS NULL) = (agent_name IS NULL)),
  CHECK (act = 'stop' OR (detail IS NOT NULL) = (act = 'model'))
) STRICT;
INSERT INTO phone_acts SELECT n, at, phone_id, phone_name, act, agent_id, agent_name, detail FROM phone_acts_before;
DROP TABLE phone_acts_before;
CREATE TRIGGER phone_acts_stay BEFORE UPDATE ON phone_acts
BEGIN SELECT RAISE(ABORT, 'what a phone did stays as it was written'); END;

-- Whose screen a step in a browser was on: the agent's own, or the one that all share. NULL: on none, as with a page that Score
-- fetched without a screen. Asked for with every look, so neither question may grow with what an agent has done.
ALTER TABLE watch_frames ADD COLUMN screen TEXT CHECK (screen IN ('own', 'shared'));
UPDATE watch_frames SET screen = CASE WHEN json_extract(payload, '$.shared') = 1 THEN 'shared' ELSE 'own' END
WHERE surface = 'browser' AND (call_key IS NULL OR call_key NOT IN (
  SELECT run_id || ':' || call_id FROM tool_calls WHERE tool = 'web_fetch' AND call_id IS NOT NULL));
CREATE INDEX watch_frames_screen ON watch_frames(agent_id, screen, seq) WHERE screen IS NOT NULL;
CREATE INDEX watch_frames_run_screen ON watch_frames(run_id, agent_id, seq) WHERE screen IS NOT NULL;
-- As before, and now also the newest step of a run without reading all of them.
DROP INDEX watch_frames_run;
CREATE INDEX watch_frames_run ON watch_frames(run_id, agent_id, seq) WHERE run_id IS NOT NULL;
