-- Work that is given out runs, and a task ends as what it is (RT.U5-6, decision 230; it changes 223 and 225).

-- Why a task that an agent made waits for the person's Start: it stands in Needs you with a card. NULL: it doesn't ask.
ALTER TABLE score_tasks ADD COLUMN asks_start TEXT
  CHECK (asks_start IN ('outside', 'rule', 'chain', 'origin'));
-- What the agent said of its last try; NULL: nothing clear.
ALTER TABLE score_tasks ADD COLUMN outcome TEXT CHECK (outcome IN ('done', 'partly', 'couldnt'));
-- Why a blocked task, or one up for review, needs the person. NULL on rows from before: read as 'problem' and 'check'.
ALTER TABLE score_tasks ADD COLUMN need TEXT
  CHECK (need IN ('question', 'partly', 'couldnt', 'failed', 'unclear', 'check', 'problem'));
ALTER TABLE score_tasks ADD COLUMN choices TEXT CHECK (choices IS NULL OR json_valid(choices)); -- the answers a question offers
ALTER TABLE score_tasks ADD COLUMN check_result INTEGER NOT NULL DEFAULT 0 CHECK (check_result IN (0, 1)); -- the person looks before it is done
ALTER TABLE score_tasks ADD COLUMN result_new INTEGER NOT NULL DEFAULT 0 CHECK (result_new IN (0, 1)); -- done, and not opened yet
-- Its question is with the agent that gave it, and not with the person as well.
ALTER TABLE score_tasks ADD COLUMN asks_giver INTEGER NOT NULL DEFAULT 0 CHECK (asks_giver IN (0, 1));
-- Its turns are over and it waits for work it gave out: meanwhile its agent is free.
ALTER TABLE score_tasks ADD COLUMN waits INTEGER NOT NULL DEFAULT 0 CHECK (waits IN (0, 1));
-- A chain of agents that give each other work: how deep, and what it goes back to (a task or a message). A person's Start begins anew.
ALTER TABLE score_tasks ADD COLUMN depth INTEGER NOT NULL DEFAULT 0 CHECK (depth >= 0);
ALTER TABLE score_tasks ADD COLUMN root TEXT;
CREATE INDEX score_tasks_root ON score_tasks(root) WHERE root IS NOT NULL;
-- For the look at what waits, beside score_tasks_told.
CREATE INDEX score_tasks_to_check ON score_tasks(updated_at) WHERE status = 'review' AND need IS NOT NULL;
CREATE INDEX score_tasks_to_start ON score_tasks(updated_at) WHERE asks_start IS NOT NULL;

-- What waited for a Start until now asks for it from now on.
UPDATE score_tasks SET asks_start = (SELECT CASE by_rule WHEN 1 THEN 'rule' ELSE 'outside' END FROM passed_tasks WHERE task_id = score_tasks.id)
  WHERE status = 'todo' AND wanted = 0 AND id IN (SELECT task_id FROM passed_tasks WHERE held = 1);

-- Every opening of a task, so that a turn of an earlier try is never taken for something the person wrote.
CREATE TABLE task_openings (
  message_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES score_tasks(id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
INSERT INTO task_openings (message_id, task_id) SELECT message_id, max(id) FROM score_tasks WHERE message_id IS NOT NULL GROUP BY message_id;
CREATE TRIGGER task_openings_noted AFTER UPDATE OF message_id ON score_tasks WHEN NEW.message_id IS NOT NULL
BEGIN INSERT INTO task_openings (message_id, task_id) VALUES (NEW.message_id, NEW.id) ON CONFLICT DO NOTHING; END;

-- Work of `giver` for these agents starts also after words from outside. `rights`: what the agent may do, when the person said so;
-- the choice counts only as long as that is the same.
CREATE TABLE start_anyway (
  giver TEXT NOT NULL CHECK (giver != ''),
  agent_id TEXT NOT NULL CHECK (agent_id != ''),
  rights TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (giver, agent_id)
) STRICT, WITHOUT ROWID;

-- How often work of one message couldn't be given to who was named.
CREATE TABLE refused_gives (
  chain_id TEXT NOT NULL, giver TEXT NOT NULL, tries INTEGER NOT NULL CHECK (tries > 0), PRIMARY KEY (chain_id, giver)
) STRICT, WITHOUT ROWID;

-- Words from outside in the files of a folder. `path`: from the folder, '' for all of it (a command may write anywhere).
CREATE TABLE outside_files (
  folder TEXT NOT NULL,
  path TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('strangers', 'web')),
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (folder, path, source)
) STRICT, WITHOUT ROWID;
-- AGENTS.md as it was before the folder was marked as a whole: with the same content it is still clean. NULL: there was none.
CREATE TABLE outside_rules (folder TEXT PRIMARY KEY, hash TEXT) STRICT, WITHOUT ROWID;
-- Where a coding program works for a job. It writes files Score doesn't see, so what reaches the job reaches the folder.
CREATE TABLE program_folders (
  job_id TEXT NOT NULL, folder TEXT NOT NULL, PRIMARY KEY (job_id, folder)
) STRICT, WITHOUT ROWID;
CREATE TRIGGER program_folders_of_job AFTER DELETE ON jobs BEGIN DELETE FROM program_folders WHERE job_id = OLD.id; END;
CREATE TRIGGER outside_files_of_program AFTER INSERT ON outside_words WHEN NEW.kind = 'job'
BEGIN
  INSERT INTO outside_files (folder, path, source) SELECT folder, '', NEW.source FROM program_folders WHERE job_id = NEW.id
  ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER outside_files_of_new_program AFTER INSERT ON program_folders
BEGIN
  INSERT INTO outside_files (folder, path, source)
    SELECT NEW.folder, '', source FROM outside_words WHERE kind = 'job' AND id = NEW.job_id
  ON CONFLICT DO NOTHING;
  INSERT INTO outside_words (kind, id, source)
    SELECT DISTINCT 'job', NEW.job_id, source FROM outside_files WHERE folder = NEW.folder
  ON CONFLICT DO NOTHING;
END;
