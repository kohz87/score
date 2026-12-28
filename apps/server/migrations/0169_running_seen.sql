-- Decision 246: a command or own agent that failed stays in "Running now" until somebody opened its output, on any screen.
CREATE TABLE coding_work_seen (
  run_id TEXT NOT NULL REFERENCES coding_work(run_id) ON DELETE CASCADE,
  task_id TEXT NOT NULL CHECK (length(task_id) > 0),
  seen_at TEXT NOT NULL,
  PRIMARY KEY (run_id, task_id)
) STRICT;
