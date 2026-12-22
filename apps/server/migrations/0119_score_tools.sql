-- RT.R3: each tool a Score agent started, and each sandbox that may still be there.
CREATE TABLE score_tool_runs ( -- one row per tool that was started; no row: it never ran
  request_id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id), step INTEGER NOT NULL, call INTEGER NOT NULL,
  tool TEXT NOT NULL, digest TEXT NOT NULL CHECK (length(digest) = 64),
  allowed_by TEXT NOT NULL CHECK (allowed_by IN ('table', 'off', 'go_ahead', 'profile', 'approval', 'grant')),
  approval_id TEXT REFERENCES approvals(id),
  state TEXT NOT NULL CHECK (state IN ('started', 'ok', 'error', 'unknown')),
  started_at TEXT NOT NULL, ended_at TEXT,
  UNIQUE (run_id, step, call),
  CHECK ((allowed_by IN ('approval', 'grant')) = (approval_id IS NOT NULL)),
  CHECK ((state = 'started') = (ended_at IS NULL))
) STRICT;
CREATE UNIQUE INDEX score_tool_runs_once ON score_tool_runs(approval_id) WHERE allowed_by = 'approval';
CREATE INDEX score_tool_runs_approval ON score_tool_runs(approval_id) WHERE approval_id IS NOT NULL; -- for deletes
CREATE TABLE score_sandboxes ( -- a container or a local process, until it is known to be gone
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id), agent_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('docker', 'local')),
  container_id TEXT, pid INTEGER, process_start TEXT, -- start time from /proc, so a reused pid isn't ours
  created_at TEXT NOT NULL, gone_at TEXT,
  CHECK ((kind = 'docker') = (container_id IS NOT NULL)), CHECK ((pid IS NULL) = (process_start IS NULL))
) STRICT;
CREATE INDEX score_sandboxes_open ON score_sandboxes(agent_id) WHERE gone_at IS NULL;
CREATE INDEX score_sandboxes_run ON score_sandboxes(run_id); -- for deletes
