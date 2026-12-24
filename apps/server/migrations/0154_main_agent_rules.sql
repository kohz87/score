-- What the main agent may do by itself (RT.U5-1, step B). A kind without a row has its default (packages/contract/src/action-rules.ts).
-- Moving money and changing passwords have no rule: they are never the agent's.
CREATE TABLE main_agent_rules (
  agent_id TEXT NOT NULL CHECK (agent_id != ''), -- another main agent begins with the defaults, not with what this one was allowed
  kind TEXT NOT NULL CHECK (kind IN ('read', 'draft', 'give', 'meeting', 'send', 'publish', 'delete', 'buy')),
  rule TEXT NOT NULL CHECK (rule IN ('do', 'ask', 'never')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (agent_id, kind)
) STRICT, WITHOUT ROWID;

-- The person's rule, and not words from outside, made this work wait.
ALTER TABLE passed_tasks ADD COLUMN by_rule INTEGER NOT NULL DEFAULT 0 CHECK (by_rule IN (0, 1));

-- One place for words from outside. `strangers`: mail, events, whatever a connector answered (was `stranger_words`, 0145).
-- `web`: pages and searches. Until now a chat was known by its own web steps alone, so the words lost their mark on the way
-- through a note, a task, a board, a room or a summary.
CREATE TABLE outside_words (
  kind TEXT NOT NULL CHECK (kind IN ('job', 'task', 'note', 'text', 'board', 'app')), -- 'text': the hash of a note, which moves with it
  id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('strangers', 'web')),
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (kind, id, source)
) STRICT, WITHOUT ROWID;
INSERT INTO outside_words (kind, id, source, at) SELECT kind, id, 'strangers', at FROM stranger_words;

DROP TRIGGER stranger_words_of_job;
DROP TRIGGER stranger_words_shared;
DROP TRIGGER stranger_words_pinned;
DROP TRIGGER stranger_words_told;
DROP TRIGGER stranger_words_result;
DROP TRIGGER stranger_words_planned;
DROP TRIGGER stranger_words_note;
DROP TRIGGER stranger_words_note_changed;
DROP TABLE stranger_words;

-- The steps of every engine that bring words from outside, by the names Score, the coding programs and Hermes give them. What Score
-- can't place counts as an answer of strangers, as any connector's does (`mcp__gmail__get_thread`, Codex: `gmail.get_thread`).
-- `by_score`: a command of Score's own agents, which the gate reads word by word before it runs.
CREATE VIEW outside_steps AS
SELECT run_id, seq, by_score, CASE
    WHEN name IN ('web_fetch', 'web_search', 'browser', 'webfetch', 'websearch', 'web_extract') OR name GLOB 'browser_*' THEN 'web'
    WHEN name IN ('terminal', 'bash', 'powershell') THEN CASE
      WHEN said GLOB '*[^a-z0-9_.-]curl *' OR said GLOB '*[^a-z0-9_.-]wget *' OR said GLOB '*[^a-z0-9_.-]gh [a-z-]*'
        OR said GLOB '*[^a-z0-9_.-]git clone *' OR said GLOB '*[^a-z0-9_.-]git fetch*' OR said GLOB '*[^a-z0-9_.-]git pull*'
        OR said GLOB '*[^a-z0-9_.-]git -* clone *' OR said GLOB '*[^a-z0-9_.-]git -* fetch*' OR said GLOB '*[^a-z0-9_.-]git -* pull*'
      THEN 'web' END
    WHEN name = 'execute_code' THEN CASE WHEN said GLOB '*http://*' OR said GLOB '*https://*' THEN 'web' END
    -- Its connectors mark their chat themselves, when they are asked and not when they are thought of.
    WHEN runtime = 'score' THEN NULL
    WHEN name GLOB 'mcp__score__*' AND name NOT GLOB '*.*' THEN NULL
    WHEN name GLOB 'score.*' AND runtime NOT IN ('hermes') THEN NULL
    WHEN name GLOB 'kanban_*' THEN NULL
    WHEN name IN (
      'read', 'read_file', 'notebookread', 'ls', 'glob', 'grep', 'search_files', 'lsp',
      'write', 'write_file', 'edit', 'edit_file', 'multiedit', 'notebookedit', 'patch',
      'bashoutput', 'killshell', 'killbash', 'process', 'monitor',
      'agent', 'task', 'taskcreate', 'taskget', 'tasklist', 'taskoutput', 'taskstop', 'taskupdate', 'delegate_task', 'advisor',
      'todo', 'todowrite', 'memory', 'session_search', 'askuserquestion', 'clarify', 'enterplanmode', 'exitplanmode',
      'enterworktree', 'exitworktree', 'structuredoutput', 'toolsearch', 'slashcommand', 'cronjob', 'vault_unlock',
      'skill', 'skill_view', 'skills_list', 'skill_manage', 'image_generate', 'text_to_speech', 'vision_analyze'
    ) THEN NULL
    ELSE 'strangers' END AS source
FROM (
  SELECT t.run_id, t.seq, lower(t.tool) AS name, ' ' || lower(COALESCE(t.preview, '')) || ' ' AS said,
    COALESCE(r.runtime, '') AS runtime, COALESCE(r.runtime, '') = 'score' AND t.tool = 'terminal' AS by_score
  FROM tool_calls t LEFT JOIN runs r ON r.id = t.run_id
);
-- What was read until now. A connector without a sign-in counts from now on, also for what it answered before.
INSERT INTO outside_words (kind, id, source)
  SELECT DISTINCT 'job', m.job_id, w.source FROM outside_steps w JOIN message_runs m ON m.run_id = w.run_id
    WHERE w.source IS NOT NULL AND m.job_id IS NOT NULL
  UNION SELECT 'job', s.job_id, w.source FROM outside_steps w JOIN runs r ON r.id = w.run_id
    JOIN score_sessions s ON s.agent_id = r.profile AND s.session_id = r.session_id WHERE w.source IS NOT NULL
  UNION SELECT 'job', job_id, 'web' FROM passed_tasks WHERE web = 1
  UNION SELECT 'job', s.job_id, 'strangers' FROM score_tool_runs t JOIN runs r ON r.id = t.run_id
    JOIN score_sessions s ON s.agent_id = r.profile AND s.session_id = r.session_id WHERE t.tool = 'mcp'
  ON CONFLICT DO NOTHING;
-- What a task left in such a chat until now, for the tasks after it and for whoever is told of it.
INSERT INTO outside_words (kind, id, source)
  SELECT 'task', t.id, w.source FROM score_tasks t JOIN outside_words w ON w.kind = 'job' AND w.id = t.job_id WHERE t.note IS NOT NULL
  ON CONFLICT DO NOTHING;
ALTER TABLE passed_tasks DROP COLUMN web;

-- A step is stored before its tool runs, so a chat is marked before any word can arrive. A helper's steps stand in the run it works for.
CREATE TRIGGER outside_words_step AFTER INSERT ON tool_calls
BEGIN
  INSERT INTO outside_words (kind, id, source)
  SELECT 'job', j.job_id, w.source FROM outside_steps w JOIN (
    SELECT m.job_id FROM message_runs m WHERE m.run_id = NEW.run_id AND m.job_id IS NOT NULL
    UNION SELECT s.job_id FROM runs r JOIN score_sessions s ON s.agent_id = r.profile AND s.session_id = r.session_id
      WHERE r.id = NEW.run_id
  ) j WHERE w.run_id = NEW.run_id AND w.seq = NEW.seq AND w.source IS NOT NULL AND w.by_score = 0
  ON CONFLICT DO NOTHING;
END;
-- A program's run may be tied to its turn after its first step.
CREATE TRIGGER outside_words_step_turn AFTER UPDATE OF run_id, job_id ON message_runs
WHEN NEW.run_id IS NOT NULL AND NEW.job_id IS NOT NULL
BEGIN
  INSERT INTO outside_words (kind, id, source)
  SELECT DISTINCT 'job', NEW.job_id, w.source FROM outside_steps w
  WHERE w.run_id = NEW.run_id AND w.source IS NOT NULL AND w.by_score = 0
  ON CONFLICT DO NOTHING;
END;

-- A mark goes with what it is on. A note's stays with its path: a note that comes back there may hold the same words.
CREATE TRIGGER outside_words_of_job AFTER DELETE ON jobs
BEGIN DELETE FROM outside_words WHERE kind = 'job' AND id = OLD.id; END;
CREATE TRIGGER outside_words_of_task AFTER DELETE ON score_tasks
BEGIN DELETE FROM outside_words WHERE kind = 'task' AND id = OLD.id; END;
CREATE TRIGGER outside_words_of_board AFTER DELETE ON boards
BEGIN DELETE FROM outside_words WHERE kind = 'board' AND id = OLD.id; END;
CREATE TRIGGER outside_words_of_app AFTER DELETE ON apps
BEGIN DELETE FROM outside_words WHERE kind = 'app' AND id = OLD.id; END;

-- A summary of another job, or a message shared from one, is written into this job.
CREATE TRIGGER outside_words_shared AFTER INSERT ON messages
WHEN NEW.parts LIKE '%"kind":"ref"%' OR NEW.parts LIKE '%"kind":"shared"%'
BEGIN
  INSERT INTO outside_words (kind, id, source)
  SELECT DISTINCT 'job', j.id, w.source FROM jobs j, json_each(NEW.parts) p JOIN outside_words w ON w.kind = 'job'
    AND w.id = COALESCE(json_extract(p.value, '$.target.jobId'), json_extract(p.value, '$.from.jobId'))
  WHERE j.id = COALESCE(NEW.job_id, (SELECT id FROM jobs WHERE room_id = NEW.room_id AND is_default = 1))
  ON CONFLICT DO NOTHING;
END;
-- A turn is given the messages pinned in its chat, whichever job they are of.
CREATE TRIGGER outside_words_pinned AFTER UPDATE OF admission_input ON message_runs
WHEN NEW.admission_input IS NOT NULL AND EXISTS (SELECT 1 FROM room_pins WHERE room_id = NEW.room_id)
BEGIN
  INSERT INTO outside_words (kind, id, source)
  SELECT DISTINCT 'job', j.id, w.source FROM jobs j, room_pins p JOIN messages m ON m.id = p.message_id
    JOIN outside_words w ON w.kind = 'job' AND w.id = m.job_id
  WHERE p.room_id = NEW.room_id
    AND j.id = COALESCE(NEW.job_id, (SELECT id FROM jobs WHERE room_id = NEW.room_id AND is_default = 1))
  ON CONFLICT DO NOTHING;
END;
-- A task that starts is told what the tasks before it left; its own words may be of such a job too.
CREATE TRIGGER outside_words_told AFTER UPDATE OF job_id ON score_tasks WHEN NEW.job_id IS NOT NULL
BEGIN
  INSERT INTO outside_words (kind, id, source)
  SELECT DISTINCT 'job', NEW.job_id, w.source FROM outside_words w WHERE w.kind = 'task'
    AND (w.id = NEW.id OR w.id IN (SELECT depends_on FROM score_task_links WHERE task_id = NEW.id))
  ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER outside_words_result AFTER UPDATE OF note ON score_tasks WHEN NEW.note IS NOT NULL AND NEW.note IS NOT OLD.note
BEGIN
  INSERT INTO outside_words (kind, id, source)
  SELECT 'task', NEW.id, source FROM outside_words WHERE kind = 'job' AND id = NEW.job_id
  ON CONFLICT DO NOTHING;
END;
-- A step of a plan (`plan:<message>:<n>`) has the words of the message that planned it.
CREATE TRIGGER outside_words_planned AFTER INSERT ON score_tasks WHEN NEW.origin_key LIKE 'plan:%'
BEGIN
  INSERT INTO outside_words (kind, id, source)
  SELECT 'task', NEW.id, w.source FROM messages m JOIN outside_words w ON w.kind = 'job' AND w.id = m.job_id
  WHERE m.id = substr(rtrim(NEW.origin_key, '0123456789'), 6, length(rtrim(NEW.origin_key, '0123456789')) - 6)
  ON CONFLICT DO NOTHING;
END;
-- A marked note stays one when it is edited (its path) and when it is moved (its hash), whoever does it, outside Score too.
CREATE TRIGGER outside_words_note AFTER INSERT ON knowledge_notes
WHEN EXISTS (SELECT 1 FROM outside_words WHERE (kind = 'note' AND id = NEW.path) OR (kind = 'text' AND id = NEW.hash))
BEGIN
  INSERT INTO outside_words (kind, id, source)
  SELECT 'note', NEW.path, source FROM outside_words WHERE kind = 'text' AND id = NEW.hash
  ON CONFLICT DO NOTHING;
  INSERT INTO outside_words (kind, id, source) -- all empty notes are alike
  SELECT 'text', NEW.hash, source FROM outside_words WHERE kind = 'note' AND id = NEW.path AND NEW.size > 0
  ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER outside_words_note_changed AFTER UPDATE OF path, hash ON knowledge_notes
WHEN EXISTS (SELECT 1 FROM outside_words WHERE (kind = 'note' AND id IN (OLD.path, NEW.path)) OR (kind = 'text' AND id = NEW.hash))
BEGIN
  INSERT INTO outside_words (kind, id, source)
  SELECT 'note', NEW.path, source FROM outside_words WHERE (kind = 'note' AND id = OLD.path) OR (kind = 'text' AND id = NEW.hash)
  ON CONFLICT DO NOTHING;
  INSERT INTO outside_words (kind, id, source) -- all empty notes are alike
  SELECT 'text', NEW.hash, source FROM outside_words WHERE kind = 'note' AND id = NEW.path AND NEW.size > 0
  ON CONFLICT DO NOTHING;
END;
