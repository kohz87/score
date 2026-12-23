-- migrate: foreign_keys=off
-- RT.R6: the screens of Score's own agents. `screen`: its page's switch "Screen and browser".
ALTER TABLE agent_profiles ADD COLUMN screen INTEGER NOT NULL DEFAULT 0 CHECK (screen IN (0, 1));
CREATE TABLE score_desks ( -- one row per started box, until it is known to be gone; `desk`: an agent's id, or 'shared'
  id TEXT PRIMARY KEY, desk TEXT NOT NULL, pid INTEGER, process_start TEXT, unit TEXT,
  started_at TEXT NOT NULL, gone_at TEXT, CHECK ((pid IS NULL) = (process_start IS NULL))
) STRICT;
CREATE UNIQUE INDEX score_desks_open ON score_desks(desk) WHERE gone_at IS NULL;
-- An approval can say that its call runs in a browser. The table is rebuilt as in 0118, with its trigger, for that one CHECK.
CREATE TABLE approvals_new (
  id TEXT PRIMARY KEY,
  origin TEXT NOT NULL CHECK (origin IN ('score-run','gateway','kanban','score-agent')),
  stage TEXT NOT NULL CHECK (stage IN ('guardian','human')),
  target_kind TEXT NOT NULL CHECK (target_kind IN ('run_request','gateway_request','transport','kanban_grant','none','score_tool')),
  visible INTEGER NOT NULL DEFAULT 1,
  profile TEXT NOT NULL, session_key TEXT NOT NULL, run_id TEXT, request_id TEXT, transport_request_id TEXT,
  producer_id TEXT, producer_incarnation TEXT, gate_id TEXT, tool_call_id TEXT, turn_id TEXT, hook_session_id TEXT,
  surface TEXT NOT NULL, coalesced INTEGER NOT NULL DEFAULT 0, linked_to TEXT REFERENCES approvals(id),
  kanban_task_id TEXT, kanban_run_id INTEGER,
  command TEXT NOT NULL, command_digest TEXT, description TEXT NOT NULL, pattern_keys TEXT NOT NULL, choices TEXT NOT NULL,
  guardian_verdict TEXT CHECK (guardian_verdict IN ('approve','deny','escalate')),
  decision_choice TEXT CHECK (decision_choice IN ('once','session','always','deny')),
  decision_by TEXT CHECK (decision_by IN ('you','guardian','elsewhere','timeout','rule')),
  decided_at TEXT, closed_reason TEXT, closed_at TEXT, tool_outcome TEXT CHECK (tool_outcome IN ('ok','blocked','error')),
  phase TEXT NOT NULL CHECK (phase IN ('guardian_evaluating','escalated','human_pending','decided','executed','blocked','withdrawn','expired')),
  status TEXT NOT NULL CHECK (status IN ('pending','approved','denied','expired','withdrawn','unknown')),
  blocking TEXT, created_at TEXT NOT NULL, expires_at TEXT, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0,
  kanban_history_id TEXT,
  place TEXT, grant_text TEXT, -- score-agent: where the call runs ({kind, network, folder}), and what "session" covers, in words
  CHECK (place IS NULL OR (json_valid(place) AND json_extract(place, '$.kind') IS NOT NULL
    AND json_extract(place, '$.kind') IN ('docker','local','desk','shared-desk')
    AND json_type(place, '$.network') IS NOT NULL AND json_type(place, '$.network') IN ('true','false')
    AND json_type(place, '$.folder') IS 'text')),
  CHECK ((origin = 'score-agent') = (target_kind = 'score_tool')),
  CHECK (origin != 'score-agent' OR (run_id IS NOT NULL AND request_id IS NOT NULL AND command_digest IS NOT NULL
    AND expires_at IS NOT NULL AND place IS NOT NULL AND grant_text IS NOT NULL AND (decision_choice IS NULL OR decision_choice != 'always')))
) STRICT;
INSERT INTO approvals_new (
  id, origin, stage, target_kind, visible, profile, session_key, run_id, request_id, transport_request_id,
  producer_id, producer_incarnation, gate_id, tool_call_id, turn_id, hook_session_id, surface, coalesced, linked_to,
  kanban_task_id, kanban_run_id, command, command_digest, description, pattern_keys, choices, guardian_verdict,
  decision_choice, decision_by, decided_at, closed_reason, closed_at, tool_outcome, phase, status, blocking,
  created_at, expires_at, updated_at, version, kanban_history_id, place, grant_text
) SELECT
  id, origin, stage, target_kind, visible, profile, session_key, run_id, request_id, transport_request_id,
  producer_id, producer_incarnation, gate_id, tool_call_id, turn_id, hook_session_id, surface, coalesced, linked_to,
  kanban_task_id, kanban_run_id, command, command_digest, description, pattern_keys, choices, guardian_verdict,
  decision_choice, decision_by, decided_at, closed_reason, closed_at, tool_outcome, phase, status, blocking,
  created_at, expires_at, updated_at, version, kanban_history_id, place, grant_text
FROM approvals;
DROP TABLE approvals;
ALTER TABLE approvals_new RENAME TO approvals;
CREATE UNIQUE INDEX approvals_request ON approvals(profile, session_key, request_id) WHERE request_id IS NOT NULL;
CREATE UNIQUE INDEX approvals_gate ON approvals(producer_incarnation, gate_id) WHERE gate_id IS NOT NULL;
CREATE INDEX approvals_transport ON approvals(producer_incarnation, transport_request_id) WHERE transport_request_id IS NOT NULL;
CREATE INDEX approvals_open ON approvals(phase, expires_at);
CREATE INDEX approvals_created ON approvals(visible, created_at, id);
CREATE INDEX approvals_links ON approvals(linked_to) WHERE linked_to IS NOT NULL;
CREATE UNIQUE INDEX approvals_kanban_denial ON approvals(
  kanban_task_id, COALESCE(kanban_history_id, ''), kanban_run_id, command_digest
) WHERE origin = 'kanban';
CREATE UNIQUE INDEX approvals_kanban_denial_no_run ON approvals(
  kanban_task_id, COALESCE(kanban_history_id, ''), command_digest
) WHERE origin = 'kanban' AND kanban_run_id IS NULL;
CREATE TRIGGER approvals_score_decided_once BEFORE UPDATE OF
  decision_choice, decision_by, closed_reason, origin, profile, session_key, run_id, request_id, command, command_digest,
  place, grant_text ON approvals
WHEN OLD.origin = 'score-agent' AND (OLD.decision_choice IS NOT NULL OR OLD.closed_reason IS NOT NULL)
  AND (NEW.decision_choice IS NOT OLD.decision_choice OR NEW.decision_by IS NOT OLD.decision_by
    OR (OLD.closed_reason IS NOT NULL AND NEW.closed_reason IS NOT OLD.closed_reason)
    OR NEW.origin IS NOT OLD.origin OR NEW.profile IS NOT OLD.profile OR NEW.session_key IS NOT OLD.session_key
    OR NEW.run_id IS NOT OLD.run_id OR NEW.request_id IS NOT OLD.request_id
    OR NEW.command IS NOT OLD.command OR NEW.command_digest IS NOT OLD.command_digest
    OR NEW.place IS NOT OLD.place OR NEW.grant_text IS NOT OLD.grant_text)
BEGIN
  SELECT RAISE(ABORT, 'a decided approval cannot change, nor a closed one');
END;
