-- RT.U3-16: a trigger goes to one agent or to a team, and a call never goes quietly to another team than the chosen one.
ALTER TABLE triggers ADD COLUMN agent_id TEXT;
-- Until now the calls of a trigger whose team is archived or gone went to the first team. Old triggers keep that.
UPDATE triggers SET team_room_id = NULL
WHERE team_room_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM rooms r WHERE r.id = team_room_id AND r.role = 'team' AND r.archived = 0);

-- A call that had to wait was answered with the id of its place in the queue. The app may ask for that id long after the call
-- started or was skipped (`GET /hooks/:triggerId/work/:id`), when nothing else knows it any more.
CREATE TABLE trigger_waits (
  queue_id TEXT PRIMARY KEY,
  trigger_id TEXT NOT NULL,
  webhook_id TEXT NOT NULL,
  waiting INTEGER NOT NULL DEFAULT 1 CHECK (waiting IN (0, 1)),
  job_id TEXT, -- the job it became; null while it waits, and for one that was skipped
  CHECK (waiting = 0 OR job_id IS NULL)
) STRICT;
CREATE UNIQUE INDEX trigger_waits_open ON trigger_waits (trigger_id, webhook_id) WHERE waiting = 1;
INSERT INTO trigger_waits (queue_id, trigger_id, webhook_id)
SELECT q.id, q.trigger_id, q.webhook_id FROM room_queue q JOIN triggers t ON t.id = q.trigger_id;

-- What confirms a report-back of one of Score's own agents, as `session_tool_calls` does for Hermes: the tool by the name the
-- model calls it and by its server's own name, and the digest of its arguments alone.
ALTER TABLE score_tool_runs ADD COLUMN model_name TEXT;
ALTER TABLE score_tool_runs ADD COLUMN own_name TEXT;
ALTER TABLE score_tool_runs ADD COLUMN args_digest TEXT;
