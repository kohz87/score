-- Decision 235: what a linked phone changed about the agents, with the phone's name as it was. It stays when the phone is removed.
CREATE TABLE phone_acts (
  n INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  phone_id TEXT NOT NULL CHECK (length(phone_id) = 36),
  phone_name TEXT NOT NULL,
  act TEXT NOT NULL CHECK (act IN ('pause', 'resume', 'pause_all', 'resume_all', 'model')),
  agent_id TEXT, agent_name TEXT,
  detail TEXT, -- of a model: from which one to which one
  CHECK ((agent_id IS NULL) = (act IN ('pause_all', 'resume_all'))),
  CHECK ((agent_id IS NULL) = (agent_name IS NULL)),
  CHECK ((detail IS NOT NULL) = (act = 'model'))
) STRICT;
CREATE TRIGGER phone_acts_stay BEFORE UPDATE ON phone_acts
BEGIN SELECT RAISE(ABORT, 'what a phone did stays as it was written'); END;
