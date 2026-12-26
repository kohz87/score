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
-- For the look at what waits and what is done.
DROP INDEX score_tasks_told;
CREATE INDEX score_tasks_standing ON score_tasks(status, updated_at);
CREATE INDEX score_tasks_to_start ON score_tasks(updated_at) WHERE asks_start IS NOT NULL;

-- What waited for a Start until now asks for it from now on, paused or not. What a person started, or put away, since it was given
-- out doesn't ask again, also when it was stopped then: every such press has its line. What has no line that says so asks.
UPDATE score_tasks SET asks_start = (SELECT CASE by_rule WHEN 1 THEN 'rule' ELSE 'outside' END FROM passed_tasks WHERE task_id = score_tasks.id)
  WHERE status IN ('todo', 'scheduled') AND wanted = 0 AND tries = 0 AND id IN (SELECT task_id FROM passed_tasks WHERE held = 1)
    AND NOT EXISTS (SELECT 1 FROM score_task_activity a WHERE a.task_id = score_tasks.id AND (a.kind = 'begin'
      OR (a.author = 'you' AND a.kind IN ('start', 'when', 'skipped', 'unblock', 'reopen', 'restart', 'request_changes'))));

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

-- Work of one message that couldn't be given to who was named, and how often.
CREATE TABLE refused_gives (
  chain_id TEXT NOT NULL, giver TEXT NOT NULL,
  title TEXT NOT NULL, body TEXT NOT NULL, -- the same work is known by either
  tries INTEGER NOT NULL CHECK (tries > 0),
  task_id TEXT REFERENCES score_tasks(id) ON DELETE SET NULL, -- the one card the person has for it
  PRIMARY KEY (chain_id, giver, title)
) STRICT;

-- Files that hold words from outside. `path`: from the folder; a directory stands for all in it, '' for the whole folder where that
-- is too much to look through. `how`: written by a tool of Score's, or changed while such work ran there. `mark`: which file it is
-- (inode and birth), so that it is known again after it was moved.
CREATE TABLE outside_files (
  folder TEXT NOT NULL,
  path TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('strangers', 'web')),
  at TEXT NOT NULL,
  how TEXT NOT NULL CHECK (how IN ('written', 'changed')),
  mark TEXT,
  PRIMARY KEY (folder, path, source)
) STRICT, WITHOUT ROWID;
-- Work with words from outside that may write there since `at`: until it ends all of `path` counts as marked, and then the files that
-- changed are looked up (`outside-scan.ts`).
CREATE TABLE outside_windows (
  folder TEXT NOT NULL,
  path TEXT NOT NULL,
  job_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('strangers', 'web')),
  at TEXT NOT NULL,
  PRIMARY KEY (folder, path, job_id, source)
) STRICT, WITHOUT ROWID;
-- The folders whose files brought words from outside to a job: its card names them.
CREATE TABLE outside_folders (
  job_id TEXT NOT NULL, folder TEXT NOT NULL, PRIMARY KEY (job_id, folder)
) STRICT, WITHOUT ROWID;
-- Where a coding program works for a job. Score sees none of its reads and writes, so what reaches one reaches the other.
CREATE TABLE program_folders (
  job_id TEXT NOT NULL, folder TEXT NOT NULL, PRIMARY KEY (job_id, folder)
) STRICT, WITHOUT ROWID;
CREATE TRIGGER outside_files_of_job AFTER DELETE ON jobs
BEGIN
  DELETE FROM program_folders WHERE job_id = OLD.id;
  DELETE FROM outside_folders WHERE job_id = OLD.id;
END;
-- The jobs that something works on now, or is about to.
CREATE VIEW working_jobs AS
  SELECT job_id AS id FROM message_runs WHERE state IN ('pending', 'active') AND job_id IS NOT NULL
  UNION SELECT s.job_id FROM runs r JOIN score_sessions s ON s.agent_id = r.profile AND s.session_id = r.session_id
    WHERE r.runtime = 'score' AND r.status IN ('queued', 'running', 'waiting_for_approval');
-- A program at work is reached by the web or a connector: from a little before, as its steps are heard of a moment late.
CREATE TRIGGER outside_words_at_work AFTER INSERT ON outside_words WHEN NEW.kind = 'job'
BEGIN
  INSERT INTO outside_windows (folder, path, job_id, source, at)
    SELECT folder, '', job_id, NEW.source, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 seconds') FROM program_folders
    WHERE job_id = NEW.id AND job_id IN (SELECT id FROM working_jobs)
  ON CONFLICT DO NOTHING;
END;
-- Such work begins to write where another program is at work already: that one may read it at any moment.
CREATE TRIGGER outside_windows_beside AFTER INSERT ON outside_windows
BEGIN
  INSERT INTO outside_words (kind, id, source)
    SELECT DISTINCT 'job', p.job_id, NEW.source
    FROM (SELECT iif(NEW.path = '', NEW.folder, NEW.folder || '/' || NEW.path) AS place) n
      JOIN program_folders p ON p.folder = n.place OR substr(p.folder, 1, length(n.place) + 1) = n.place || '/'
        OR substr(n.place, 1, length(p.folder) + 1) = p.folder || '/'
    WHERE p.job_id != NEW.job_id AND p.job_id IN (SELECT id FROM working_jobs)
  ON CONFLICT DO NOTHING;
  INSERT INTO outside_folders (job_id, folder)
    SELECT DISTINCT p.job_id, NEW.folder
    FROM (SELECT iif(NEW.path = '', NEW.folder, NEW.folder || '/' || NEW.path) AS place) n
      JOIN program_folders p ON p.folder = n.place OR substr(p.folder, 1, length(n.place) + 1) = n.place || '/'
        OR substr(n.place, 1, length(p.folder) + 1) = p.folder || '/'
    WHERE p.job_id != NEW.job_id AND p.job_id IN (SELECT id FROM working_jobs)
  ON CONFLICT DO NOTHING;
END;
