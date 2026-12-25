-- When a task starts (decision 229): not before a time, after other tasks, or both.
-- A task with a time still to come is never ready and never runs: the database holds that by itself.
ALTER TABLE score_tasks ADD COLUMN start_at TEXT CHECK (start_at IS NULL OR
  (start_at GLOB '????-??-??T??:??:??.???Z' AND status IN ('todo', 'scheduled', 'blocked'))); -- compared as text, so one form only
ALTER TABLE score_tasks ADD COLUMN start_zone TEXT; -- the zone the time was chosen in; only for the words about it
ALTER TABLE score_tasks ADD COLUMN start_by TEXT;   -- who set the time or the tasks to wait for: 'you', or an agent
ALTER TABLE score_tasks ADD COLUMN start_rule TEXT NOT NULL DEFAULT 'done' CHECK (start_rule IN ('done', 'ended'));
-- Its time, once it came, until its agent begins or somebody chooses something else: 12 hours later it is late.
ALTER TABLE score_tasks ADD COLUMN due_at TEXT CHECK (due_at IS NULL OR
  (start_at IS NULL AND status IN ('todo', 'ready', 'scheduled', 'running')));
-- Its time passed while Score couldn't start it, and the person is asked.
ALTER TABLE score_tasks ADD COLUMN late_at TEXT CHECK (late_at IS NULL OR (status = 'blocked' AND start_at IS NULL));
-- Its work came to an end, whatever came out; kept when it is archived afterwards. A person's Stop is no end.
ALTER TABLE score_tasks ADD COLUMN ended_at TEXT;
UPDATE score_tasks SET ended_at = coalesce(completed_at, updated_at)
  WHERE completed_at IS NOT NULL OR status = 'review' OR (status = 'blocked' AND EXISTS (
    SELECT 1 FROM score_task_activity a WHERE a.task_id = score_tasks.id AND a.kind = 'fail' AND a.author != 'you'
      AND a.n = (SELECT max(n) FROM score_task_activity WHERE task_id = a.task_id AND kind IN ('fail', 'block'))));
CREATE INDEX score_tasks_start ON score_tasks(start_at) WHERE start_at IS NOT NULL;
CREATE INDEX score_tasks_due ON score_tasks(due_at) WHERE due_at IS NOT NULL;
