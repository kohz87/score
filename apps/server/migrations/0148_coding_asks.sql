-- RT.CC-11: what a coding program asks the person before it does it. The card itself is a row of `approvals`; here is what
-- only such a card has, what "always for this job" covers, and each "allow" that went out.
CREATE TABLE coding_asks (
  approval_id TEXT PRIMARY KEY REFERENCES approvals(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL, agent_id TEXT NOT NULL, job_id TEXT NOT NULL,
  program TEXT NOT NULL, -- its name, as the card says it
  shown TEXT NOT NULL, -- the whole of it as the card shows it, keys taken out (`approvals.command` holds only its beginning)
  words TEXT, -- how the agent described it, keys taken out
  hides INTEGER NOT NULL CHECK (hides IN (0, 1)), -- whether a key was taken out of `shown`
  grant_key TEXT NOT NULL
) STRICT;
CREATE INDEX coding_asks_run ON coding_asks(run_id);

CREATE TABLE coding_grants ( -- "always for this job", for 12 hours at most: the own job of a chat never closes
  approval_id TEXT PRIMARY KEY REFERENCES approvals(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL, job_id TEXT NOT NULL, grant_key TEXT NOT NULL, created_at TEXT NOT NULL,
  ends_at TEXT NOT NULL CHECK (ends_at > created_at), ended_at TEXT
) STRICT;
CREATE UNIQUE INDEX coding_grants_live ON coding_grants(agent_id, job_id, grant_key) WHERE ended_at IS NULL;

CREATE TABLE coding_allows ( -- on disk before the program is told; no row: it never was
  run_id TEXT NOT NULL, tool_use_id TEXT NOT NULL,
  digest TEXT NOT NULL, grant_key TEXT NOT NULL,
  allowed_by TEXT NOT NULL CHECK (allowed_by IN ('approval', 'grant')),
  approval_id TEXT NOT NULL REFERENCES approvals(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  PRIMARY KEY (run_id, tool_use_id)
) STRICT;
CREATE UNIQUE INDEX coding_allows_once ON coding_allows(approval_id) WHERE allowed_by = 'approval';

CREATE TRIGGER coding_allows_after_yes BEFORE INSERT ON coding_allows
WHEN NOT EXISTS (SELECT 1 FROM runs WHERE id = NEW.run_id AND status IN ('running', 'waiting_for_approval'))
  OR NOT CASE NEW.allowed_by
    WHEN 'approval' THEN EXISTS (
      SELECT 1 FROM approvals a JOIN coding_asks c ON c.approval_id = a.id
      WHERE a.id = NEW.approval_id AND a.run_id = NEW.run_id AND a.request_id = NEW.run_id || ':' || NEW.tool_use_id
        AND a.command_digest = NEW.digest AND c.grant_key = NEW.grant_key
        AND a.status = 'approved' AND a.decision_by = 'you' AND a.decision_choice IN ('once', 'session')
        AND a.closed_reason IS NULL)
    ELSE EXISTS (
      SELECT 1 FROM coding_grants g JOIN runs r ON r.id = NEW.run_id AND r.profile = g.agent_id
      WHERE g.approval_id = NEW.approval_id AND g.grant_key = NEW.grant_key AND g.ended_at IS NULL
        AND g.created_at <= NEW.at AND g.ends_at > NEW.at)
  END
BEGIN
  SELECT RAISE(ABORT, 'nobody allowed this');
END;
CREATE TRIGGER coding_allows_stay BEFORE UPDATE ON coding_allows BEGIN
  SELECT RAISE(ABORT, 'an allow that went out cannot change');
END;

-- Another level, another folder, or gone from the team: what was allowed before counts no more.
CREATE TRIGGER coding_grants_end AFTER UPDATE OF permission, workspace, removed_at ON coding_agents
WHEN NEW.permission IS NOT OLD.permission OR NEW.workspace IS NOT OLD.workspace OR NEW.removed_at IS NOT OLD.removed_at
BEGIN
  UPDATE coding_grants SET ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE agent_id = NEW.id AND ended_at IS NULL;
END;
