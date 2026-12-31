-- Decision 275: which steps of Claude Code and Codex bring words from outside. Until now a tool of theirs that Score didn't know by name
-- counted as an answer of strangers: one SendMessage or one look at Score's own screen ended the notes of a chat, and of every chat in
-- the same folder.
DROP VIEW outside_steps;
CREATE VIEW outside_steps AS
SELECT run_id, seq, by_score, CASE
    WHEN name IN ('web_fetch', 'web_search', 'browser', 'webfetch', 'websearch', 'web_extract') OR name GLOB 'browser_*' THEN 'web'
    WHEN name IN ('terminal', 'bash', 'powershell') THEN CASE
      WHEN said GLOB '*[^a-z0-9_.-]curl *' OR said GLOB '*[^a-z0-9_.-]wget *' OR said GLOB '*[^a-z0-9_.-]gh [a-z-]*'
        OR said GLOB '*[^a-z0-9_.-]git clone *' OR said GLOB '*[^a-z0-9_.-]git fetch*' OR said GLOB '*[^a-z0-9_.-]git pull*'
        OR said GLOB '*[^a-z0-9_.-]git -* clone *' OR said GLOB '*[^a-z0-9_.-]git -* fetch*' OR said GLOB '*[^a-z0-9_.-]git -* pull*'
      THEN 'web'
      -- What a registry says about a package is written by whoever made it. An install shows no such text.
      WHEN said GLOB '*[^a-z0-9_.-]npm view *' OR said GLOB '*[^a-z0-9_.-]npm info *' OR said GLOB '*[^a-z0-9_.-]npm show *'
        OR said GLOB '*[^a-z0-9_.-]npm search *' OR said GLOB '*[^a-z0-9_.-]pnpm view *' OR said GLOB '*[^a-z0-9_.-]pnpm info *'
        OR said GLOB '*[^a-z0-9_.-]pnpm show *' OR said GLOB '*[^a-z0-9_.-]pnpm search *' OR said GLOB '*[^a-z0-9_.-]yarn info *'
        OR said GLOB '*[^a-z0-9_.-]yarn npm info *' OR said GLOB '*[^a-z0-9_.-]yarn search *'
      THEN 'web'
      -- A word that was taken out, or an end that isn't stored, may have been such a command. Of a coding program the whole command was
      -- judged before it was stored (translate-events.ts).
      WHEN runtime NOT IN ('claude-code', 'codex') AND (said GLOB '*[[]redacted]*' OR length(CAST(said AS BLOB)) > 2000) THEN 'web' END
    WHEN name = 'execute_code' THEN CASE WHEN said GLOB '*http://*' OR said GLOB '*https://*' OR said GLOB '*[[]redacted]*' THEN 'web' END
    -- Its connectors mark their chat themselves, when they are asked and not when they are thought of.
    WHEN runtime = 'score' THEN NULL
    WHEN name GLOB 'mcp__score__*' AND name NOT GLOB '*.*' THEN NULL
    WHEN name GLOB 'score.*' AND runtime NOT IN ('hermes') THEN NULL
    WHEN name GLOB 'kanban_*' THEN NULL
    -- The screen that Score lends shows pages.
    WHEN runtime IN ('claude-code', 'codex') AND (name GLOB 'mcp__score_screen__*' OR name GLOB 'score_screen.*') THEN 'web'
    -- What agents of the program did isn't told: then a note waits for the person (coding/memory/unseen.ts).
    WHEN runtime = 'codex' AND name GLOB 'subagents.*' THEN NULL
    -- Of Claude Code 2.1.358, as its recordings list them. `McpTaskCheck` isn't here: it gives the answer of a server.
    WHEN runtime = 'claude-code' AND name = 'remotetrigger' THEN 'web'
    WHEN runtime = 'claude-code' AND name IN (
      'croncreate', 'crondelete', 'cronlist', 'listagents', 'pushnotification', 'reportfindings', 'saveplugin', 'schedulewakeup',
      'sendmessage', 'sendtoproject', 'sendtoprojectcontext', 'workflow'
    ) THEN NULL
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

-- Which marks only such a name explains. A mark doesn't say where it came from, so a chat is freed only when nothing else could have
-- made it: programs alone worked there, nothing of others was shared, pinned, given or attached, and no tool of Score read for them.
CREATE TABLE freed_jobs (id TEXT PRIMARY KEY, step INTEGER NOT NULL) STRICT;
INSERT INTO freed_jobs
SELECT w.id, EXISTS (
    SELECT 1 FROM message_runs m JOIN runs r ON r.id = m.run_id JOIN tool_calls t ON t.run_id = r.id
    WHERE m.job_id = w.id AND t.started_at <= w.at AND (
      lower(t.tool) GLOB 'mcp__score_screen__*' OR lower(t.tool) GLOB 'score_screen.*'
      OR r.runtime = 'codex' AND lower(t.tool) GLOB 'subagents.*'
      OR r.runtime = 'claude-code' AND lower(t.tool) IN (
        'croncreate', 'crondelete', 'cronlist', 'listagents', 'pushnotification', 'reportfindings', 'saveplugin', 'schedulewakeup',
        'sendmessage', 'sendtoproject', 'sendtoprojectcontext', 'workflow', 'remotetrigger')))
FROM outside_words w JOIN jobs j ON j.id = w.id
WHERE w.kind = 'job' AND w.source = 'strangers' AND j.source IS NULL
  AND NOT EXISTS (SELECT 1 FROM message_runs m LEFT JOIN runs r ON r.id = m.run_id
    WHERE m.job_id = w.id AND m.run_id IS NOT NULL AND COALESCE(r.runtime, '') NOT IN ('claude-code', 'codex'))
  AND NOT EXISTS (SELECT 1 FROM message_runs m JOIN outside_steps s ON s.run_id = m.run_id WHERE m.job_id = w.id AND s.source = 'strangers')
  AND NOT EXISTS (SELECT 1 FROM message_runs m JOIN tool_calls t ON t.run_id = m.run_id
    WHERE m.job_id = w.id AND (lower(t.tool) GLOB 'mcp__score__*' OR lower(t.tool) GLOB 'score.*'))
  AND NOT EXISTS (SELECT 1 FROM score_sessions s WHERE s.job_id = w.id)
  AND NOT EXISTS (SELECT 1 FROM score_tasks t WHERE t.job_id = w.id)
  AND NOT EXISTS (SELECT 1 FROM room_pins p WHERE p.room_id = j.room_id)
  AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.job_id = w.id
    AND (m.parts LIKE '%"kind":"ref"%' OR m.parts LIKE '%"kind":"shared"%' OR m.parts LIKE '%"strangers":true%'))
  AND NOT EXISTS (SELECT 1 FROM outside_words n WHERE n.kind = 'note' AND n.source = 'strangers' AND n.id GLOB 'Memory/*');
-- A folder is freed when no chat that stays marked worked in it, above it or below it, and no agent of Score could have written there.
CREATE TABLE freed_folders (folder TEXT PRIMARY KEY) STRICT;
INSERT INTO freed_folders
SELECT DISTINCT p.folder FROM program_folders p JOIN freed_jobs f ON f.id = p.job_id
WHERE NOT EXISTS (SELECT 1 FROM outside_files o WHERE o.source = 'strangers' AND o.how = 'written'
    AND (o.folder = p.folder OR substr(o.folder, 1, length(p.folder) + 1) = p.folder || '/' OR substr(p.folder, 1, length(o.folder) + 1) = o.folder || '/'))
  AND NOT EXISTS (
    SELECT 1 FROM (SELECT job_id, folder FROM program_folders UNION SELECT job_id, folder FROM outside_windows WHERE source = 'strangers'
      UNION SELECT job_id, folder FROM outside_folders) o
    WHERE EXISTS (SELECT 1 FROM outside_words w WHERE w.kind = 'job' AND w.id = o.job_id AND w.source = 'strangers')
      AND o.job_id NOT IN (SELECT id FROM freed_jobs)
      AND (o.folder = p.folder OR substr(o.folder, 1, length(p.folder) + 1) = p.folder || '/' OR substr(p.folder, 1, length(o.folder) + 1) = o.folder || '/'))
  AND NOT EXISTS (
    SELECT 1 FROM outside_words w JOIN score_sessions s ON s.job_id = w.id JOIN runs r ON r.profile = s.agent_id AND r.session_id = s.session_id
      JOIN score_tool_runs t ON t.run_id = r.id
    WHERE w.kind = 'job' AND w.source = 'strangers' AND t.tool IN ('shell', 'write_file', 'edit_file'));
-- Freed by its own step, or because a folder that is free now is all that marked it.
DELETE FROM freed_jobs WHERE EXISTS (
    SELECT 1 FROM outside_folders o WHERE o.job_id = freed_jobs.id AND o.folder NOT IN (SELECT folder FROM freed_folders))
  OR step = 0 AND NOT EXISTS (SELECT 1 FROM outside_folders o WHERE o.job_id = freed_jobs.id);
-- One of them that stays marked keeps its folder.
DELETE FROM freed_folders WHERE EXISTS (
  SELECT 1 FROM program_folders p JOIN outside_words w ON w.kind = 'job' AND w.id = p.job_id AND w.source = 'strangers'
  WHERE p.job_id NOT IN (SELECT id FROM freed_jobs) AND (p.folder = freed_folders.folder
    OR substr(p.folder, 1, length(freed_folders.folder) + 1) = freed_folders.folder || '/'
    OR substr(freed_folders.folder, 1, length(p.folder) + 1) = p.folder || '/'));
DELETE FROM freed_jobs WHERE EXISTS (
  SELECT 1 FROM outside_folders o WHERE o.job_id = freed_jobs.id AND o.folder NOT IN (SELECT folder FROM freed_folders));

DELETE FROM outside_words WHERE kind = 'job' AND source = 'strangers' AND id IN (SELECT id FROM freed_jobs);
DELETE FROM outside_windows WHERE source = 'strangers' AND job_id IN (SELECT id FROM freed_jobs);
DELETE FROM outside_files WHERE source = 'strangers' AND folder IN (SELECT folder FROM freed_folders);
DELETE FROM outside_folders WHERE job_id IN (SELECT id FROM freed_jobs)
  AND NOT EXISTS (SELECT 1 FROM outside_words w WHERE w.kind = 'job' AND w.id = outside_folders.job_id);
DROP TABLE freed_jobs;
DROP TABLE freed_folders;

-- What these programs read of the web until now, by the new list: the screen, and what a registry said.
INSERT INTO outside_words (kind, id, source)
  SELECT DISTINCT 'job', m.job_id, 'web' FROM message_runs m JOIN runs r ON r.id = m.run_id JOIN outside_steps s ON s.run_id = r.id
    WHERE r.runtime IN ('claude-code', 'codex') AND s.source = 'web' AND m.job_id IS NOT NULL
  ON CONFLICT DO NOTHING;
