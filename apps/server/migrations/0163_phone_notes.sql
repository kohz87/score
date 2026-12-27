-- Decision 238: Knowledge on a phone.
--
-- What a phone does to a note, and to what an agent remembers, stands beside the rest it did. A CHECK can't be changed, so the
-- table is built anew with every line as it was.
DROP TRIGGER phone_acts_stay;
ALTER TABLE phone_acts RENAME TO phone_acts_before;
CREATE TABLE phone_acts (
  n INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  phone_id TEXT NOT NULL CHECK (length(phone_id) = 36),
  phone_name TEXT NOT NULL,
  act TEXT NOT NULL CHECK (act IN (
    'pause', 'resume', 'pause_all', 'resume_all', 'model', 'stop',
    'note_save', 'note_new', 'note_tag', 'note_move', 'note_delete', 'note_back', 'note_restore',
    'fact_correct', 'fact_forget')),
  agent_id TEXT, agent_name TEXT,
  -- Of a model: from which one to which one; of a stop: what was stopped, when it has a name; of a note: its path. What was
  -- corrected or forgotten is never written here.
  detail TEXT,
  CHECK ((agent_id IS NULL) = (act IN ('pause_all', 'resume_all') OR act GLOB 'note_*')),
  CHECK ((agent_id IS NULL) = (agent_name IS NULL)),
  CHECK (act = 'stop' OR (detail IS NOT NULL) = (act = 'model' OR act GLOB 'note_*'))
) STRICT;
INSERT INTO phone_acts SELECT n, at, phone_id, phone_name, act, agent_id, agent_name, detail FROM phone_acts_before;
DROP TABLE phone_acts_before;
CREATE TRIGGER phone_acts_stay BEFORE UPDATE ON phone_acts
BEGIN SELECT RAISE(ABORT, 'what a phone did stays as it was written'); END;

-- A right belongs to a place, and a text can come back to it later: from Git, or as an older version. So what a place was is kept
-- when it is opened again, each time with the moment that it ended. Only by the database itself, so no way past it is forgotten.
CREATE TABLE knowledge_rights_before (
  fold TEXT NOT NULL, -- of the path, as in knowledge_rights; '' is every place
  access TEXT NOT NULL CHECK (access IN ('read', 'none')),
  until TEXT NOT NULL,
  PRIMARY KEY (fold, access)
) STRICT, WITHOUT ROWID;
-- What was before this table nobody knows, and what isn't known counts as hidden. The second of now is known.
INSERT INTO knowledge_rights_before VALUES ('', 'none', strftime('%Y-%m-%dT%H:%M:%S.999Z', 'now', '-1 second'));
CREATE TRIGGER knowledge_right_cleared AFTER DELETE ON knowledge_rights WHEN old.access != 'edit'
BEGIN
  INSERT INTO knowledge_rights_before VALUES (old.fold, old.access, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (fold, access) DO UPDATE SET until = excluded.until;
END;
CREATE TRIGGER knowledge_right_changed AFTER UPDATE OF access ON knowledge_rights
WHEN old.access != 'edit' AND old.access != new.access
BEGIN
  INSERT INTO knowledge_rights_before VALUES (old.fold, old.access, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ON CONFLICT (fold, access) DO UPDATE SET until = excluded.until;
END;

-- What a phone began to write: the file and the database aren't one write. Written down before the file, it says after a stop in
-- between where to look, so the same key never makes a second note.
CREATE TABLE phone_begun (
  phone_id TEXT NOT NULL REFERENCES phones(id) ON DELETE CASCADE,
  key TEXT NOT NULL CHECK (length(key) BETWEEN 16 AND 64),
  body_hash TEXT NOT NULL CHECK (length(body_hash) = 64),
  place TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (phone_id, key)
) STRICT, WITHOUT ROWID;
