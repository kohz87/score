-- Decision 275: which steps of Claude Code and Codex bring words from outside. Until now a tool of theirs that Score didn't know by name
-- counted as an answer of strangers: one SendMessage or one look at Score's own screen ended the notes of a chat, and of every chat in
-- the same folder.
DROP VIEW outside_steps;
CREATE VIEW outside_steps AS
SELECT run_id, seq, by_score, CASE
    WHEN name IN ('web_fetch', 'web_search', 'browser', 'webfetch', 'websearch', 'web_extract') OR name GLOB 'browser_*' THEN 'web'
    WHEN name IN ('terminal', 'bash', 'powershell', 'monitor') THEN CASE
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
      'bashoutput', 'killshell', 'killbash', 'process',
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

-- The chats that such a tool may have marked: they become chats that read the web, so a note there waits for the person. A mark doesn't
-- say where it came from, so none is taken away, and a chat stays as it is when anything else could be the reason: another engine, a
-- tool of others or of Score, something shared, pinned, given or sent by Telegram, or a file with such words where it worked. The marks
-- on files stay. No command is read again.
CREATE TABLE only_own_tools (id TEXT PRIMARY KEY) STRICT;
INSERT INTO only_own_tools
SELECT w.id FROM outside_words w JOIN jobs j ON j.id = w.id
WHERE w.kind = 'job' AND w.source = 'strangers' AND j.source IS NULL
  AND EXISTS (SELECT 1 FROM message_runs m JOIN runs r ON r.id = m.run_id JOIN tool_calls t ON t.run_id = r.id
    WHERE m.job_id = w.id AND t.started_at <= w.at AND (
      lower(t.tool) GLOB 'mcp__score_screen__*' OR lower(t.tool) GLOB 'score_screen.*'
      OR r.runtime = 'codex' AND lower(t.tool) GLOB 'subagents.*'
      OR r.runtime = 'claude-code' AND lower(t.tool) IN (
        'croncreate', 'crondelete', 'cronlist', 'listagents', 'pushnotification', 'reportfindings', 'saveplugin', 'schedulewakeup',
        'sendmessage', 'sendtoproject', 'sendtoprojectcontext', 'workflow', 'remotetrigger')))
  AND NOT EXISTS (SELECT 1 FROM message_runs m LEFT JOIN runs r ON r.id = m.run_id
    WHERE m.job_id = w.id AND m.run_id IS NOT NULL AND COALESCE(r.runtime, '') NOT IN ('claude-code', 'codex'))
  AND NOT EXISTS (SELECT 1 FROM message_runs m JOIN tool_calls t ON t.run_id = m.run_id JOIN outside_steps s ON s.run_id = t.run_id AND s.seq = t.seq
    WHERE m.job_id = w.id AND lower(t.tool) NOT IN ('bash', 'monitor')
      AND (s.source = 'strangers' OR lower(t.tool) GLOB 'mcp__score__*' OR lower(t.tool) GLOB 'score.*'))
  AND NOT EXISTS (SELECT 1 FROM score_sessions s WHERE s.job_id = w.id)
  AND NOT EXISTS (SELECT 1 FROM score_tasks t WHERE t.job_id = w.id)
  AND NOT EXISTS (SELECT 1 FROM room_pins p WHERE p.room_id = j.room_id)
  AND NOT EXISTS (SELECT 1 FROM telegram_asked a WHERE a.job_id = w.id OR a.job_id IS NULL AND a.room_id = j.room_id)
  AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.job_id = w.id AND (m.parts LIKE '%"kind":"ref"%'
    OR m.parts LIKE '%"kind":"shared"%' OR m.parts LIKE '%"strangers":true%' OR m.parts LIKE '%"via":"telegram"%'))
  AND NOT EXISTS (SELECT 1 FROM outside_words n WHERE n.kind = 'note' AND n.source = 'strangers' AND n.id GLOB 'Memory/*')
  AND NOT EXISTS (SELECT 1 FROM outside_folders o WHERE o.job_id = w.id)
  AND NOT EXISTS (
    SELECT 1 FROM program_folders p JOIN (
      SELECT folder FROM outside_files WHERE source = 'strangers' UNION SELECT folder FROM outside_windows WHERE source = 'strangers'
    ) o ON o.folder = p.folder OR substr(o.folder, 1, length(p.folder) + 1) = p.folder || '/'
      OR substr(p.folder, 1, length(o.folder) + 1) = o.folder || '/'
    WHERE p.job_id = w.id);
INSERT INTO outside_words (kind, id, source) SELECT 'job', id, 'web' FROM only_own_tools WHERE true ON CONFLICT DO NOTHING;
DELETE FROM outside_words WHERE kind = 'job' AND source = 'strangers' AND id IN (SELECT id FROM only_own_tools);
DROP TABLE only_own_tools;
