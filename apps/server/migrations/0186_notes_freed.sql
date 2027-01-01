-- Decision 279: chats and files that 0182 left closed to notes, though only a tool of the program itself had marked them. 0182 kept every
-- chat that files had brought words to (`outside_folders`), but such a row is there for words of the web too, and for the chat's own files:
-- after the mark it marked what it wrote, and met that again in its next turn.
-- A mark is set once, by whatever comes first. So when one of these tools was called at that moment, nothing before it can have brought
-- words of strangers, and what is left to ask is whether anything since may have. In doubt a chat stays closed, and so do its files.
CREATE TABLE freed_chats (id TEXT PRIMARY KEY, since TEXT NOT NULL, until TEXT NOT NULL) STRICT; -- until: its last turn ended
INSERT INTO freed_chats
SELECT w.id, strftime('%Y-%m-%dT%H:%M:%fZ', w.at, '-1 seconds'),
  (SELECT max(COALESCE(r.ended_at, '9999')) FROM message_runs m JOIN runs r ON r.id = m.run_id WHERE m.job_id = w.id)
FROM outside_words w JOIN jobs j ON j.id = w.id
WHERE w.kind = 'job' AND w.source = 'strangers' AND j.source IS NULL
  AND EXISTS (SELECT 1 FROM message_runs m JOIN runs r ON r.id = m.run_id JOIN tool_calls t ON t.run_id = r.id
    WHERE m.job_id = w.id AND t.started_at <= w.at AND t.started_at >= strftime('%Y-%m-%dT%H:%M:%fZ', w.at, '-1 seconds') AND (
      lower(t.tool) GLOB 'mcp__score_screen__*' OR lower(t.tool) GLOB 'score_screen.*'
      OR r.runtime = 'codex' AND lower(t.tool) GLOB 'subagents.*'
      OR r.runtime = 'claude-code' AND lower(t.tool) IN (
        'croncreate', 'crondelete', 'cronlist', 'listagents', 'pushnotification', 'reportfindings', 'saveplugin', 'schedulewakeup',
        'sendmessage', 'sendtoproject', 'sendtoprojectcontext', 'workflow', 'remotetrigger')))
  -- As in 0182: another engine, a tool of others or of Score, something given, shared, pinned or sent by Telegram, a marked memory.
  AND NOT EXISTS (SELECT 1 FROM message_runs m LEFT JOIN runs r ON r.id = m.run_id
    WHERE m.job_id = w.id AND m.run_id IS NOT NULL AND COALESCE(r.runtime, '') NOT IN ('claude-code', 'codex'))
  AND NOT EXISTS (SELECT 1 FROM message_runs m JOIN tool_calls t ON t.run_id = m.run_id JOIN outside_steps s ON s.run_id = t.run_id AND s.seq = t.seq
    WHERE m.job_id = w.id AND lower(t.tool) NOT IN ('bash', 'monitor')
      AND (s.source = 'strangers' OR lower(t.tool) GLOB 'mcp__score__*' OR lower(t.tool) GLOB 'score.*'))
  AND NOT EXISTS (SELECT 1 FROM score_sessions s WHERE s.job_id = w.id)
  AND NOT EXISTS (SELECT 1 FROM score_tasks t WHERE t.job_id = w.id)
  AND NOT EXISTS (SELECT 1 FROM passed_tasks p WHERE p.job_id = w.id)
  AND NOT EXISTS (SELECT 1 FROM room_pins p WHERE p.room_id = j.room_id)
  AND NOT EXISTS (SELECT 1 FROM telegram_asked a WHERE a.job_id = w.id OR a.job_id IS NULL AND a.room_id = j.room_id)
  AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.job_id = w.id AND (m.parts LIKE '%"kind":"ref"%'
    OR m.parts LIKE '%"kind":"shared"%' OR m.parts LIKE '%"strangers":true%' OR m.parts LIKE '%"via":"telegram"%'
    OR m.parts LIKE '%"code":"work_back"%'))
  AND NOT EXISTS (SELECT 1 FROM outside_words n WHERE n.kind = 'note' AND n.source = 'strangers' AND n.id GLOB 'Memory/*')
  -- What was unpinned since, and a task that was deleted since, still stand in what a turn was given.
  AND NOT EXISTS (SELECT 1 FROM message_runs m WHERE m.job_id = w.id AND (m.orchestration_attempt_id IS NOT NULL
    OR instr(char(10) || COALESCE(m.admission_input, ''), char(10) || 'Decisions pinned in this room:' || char(10)) > 0
    OR instr(char(10) || m.input || char(10) || COALESCE(m.admission_input, ''), char(10) || 'This is what came of the work you gave out') > 0))
  -- An agent wrote into the chat from elsewhere (`rooms.post`): no turn here made that message.
  AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.job_id = w.id AND m.author_kind = 'agent'
    AND m.created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', w.at, '-1 seconds') AND m.parts LIKE '%"kind":"text"%'
    AND NOT EXISTS (SELECT 1 FROM message_runs r WHERE r.message_id = m.id)
    AND NOT EXISTS (SELECT 1 FROM reply_parts p WHERE p.message_id = m.id));

-- Files. Whatever else may have marked some where such a chat worked, while it still had turns, keeps it closed: it may have read them,
-- also when the mark is gone or the chat's own has replaced it.
CREATE TABLE freed_places (id TEXT NOT NULL, folder TEXT NOT NULL, PRIMARY KEY (id, folder)) STRICT, WITHOUT ROWID;
INSERT INTO freed_places
  SELECT f.id, p.folder FROM freed_chats f JOIN program_folders p ON p.job_id = f.id
  UNION SELECT f.id, m.work_copy FROM freed_chats f JOIN message_runs m ON m.job_id = f.id WHERE m.work_copy IS NOT NULL;
-- Other work that may have had words of strangers. `folder` NULL: nobody can say where it was.
CREATE TABLE freed_others (folder TEXT, since TEXT NOT NULL, until TEXT NOT NULL) STRICT;
INSERT INTO freed_others
  SELECT p.folder, min(r.started_at), max(COALESCE(r.ended_at, '9999'))
  FROM outside_words w JOIN message_runs m ON m.job_id = w.id JOIN runs r ON r.id = m.run_id
    JOIN program_folders p ON p.job_id = w.id
  WHERE w.kind = 'job' AND w.source = 'strangers' AND w.id NOT IN (SELECT id FROM freed_chats) GROUP BY w.id, p.folder
  UNION ALL
  -- Of a chat that was deleted with its room only the runs are left.
  SELECT NULL, r.started_at, COALESCE(r.ended_at, '9999') FROM runs r
  WHERE r.runtime IN ('claude-code', 'codex') AND r.origin = 'score' AND r.score_turn_id IS NOT NULL
    AND r.started_at <= (SELECT max(until) FROM freed_chats) AND COALESCE(r.ended_at, '9999') >= (SELECT min(since) FROM freed_chats)
    AND NOT EXISTS (SELECT 1 FROM message_runs m WHERE m.run_id = r.id)
  UNION ALL
  -- Score's own agents write in the folder of their own, which may have been another one before their page was changed.
  SELECT iif(a.updated_at < (SELECT min(since) FROM freed_chats), a.workspace, NULL), r.started_at, COALESCE(r.ended_at, '9999')
  FROM runs r LEFT JOIN agent_profiles a ON a.id = r.profile
  WHERE r.runtime = 'score'
    AND r.started_at <= (SELECT max(until) FROM freed_chats) AND COALESCE(r.ended_at, '9999') >= (SELECT min(since) FROM freed_chats)
    AND EXISTS (SELECT 1 FROM tool_calls t WHERE t.run_id = r.id AND t.tool IN ('write_file', 'edit_file', 'terminal'))
    AND COALESCE((SELECT max(EXISTS (SELECT 1 FROM outside_words w WHERE w.kind = 'job' AND w.id = j.job_id AND w.source = 'strangers')) FROM (
        SELECT m.job_id FROM message_runs m WHERE m.run_id = r.id AND m.job_id IS NOT NULL
        UNION SELECT s.job_id FROM score_sessions s WHERE s.agent_id = r.profile AND s.session_id = r.session_id) j), 1);
-- The marked files that such a chat marked itself: in the folder of one of its turns since then, with the moment in which that turn began to
-- write (`markFiles`), or with that of the mark (`outside_words_at_work`: 2 seconds before).
CREATE TABLE freed_files (folder TEXT NOT NULL, path TEXT NOT NULL, PRIMARY KEY (folder, path)) STRICT, WITHOUT ROWID;
INSERT INTO freed_files
SELECT o.folder, o.path FROM outside_files o WHERE o.source = 'strangers' AND o.how = 'changed' AND EXISTS (
  SELECT 1 FROM freed_chats f JOIN message_runs m ON m.job_id = f.id AND m.work_copy = o.folder JOIN runs r ON r.id = m.run_id
  WHERE o.at >= strftime('%Y-%m-%dT%H:%M:%fZ', f.since, '-2 seconds')
    AND o.at >= strftime('%Y-%m-%dT%H:%M:%fZ', r.started_at, '-3 seconds') AND o.at <= COALESCE(r.ended_at, '9999'));
CREATE TABLE freed_not (id TEXT PRIMARY KEY) STRICT;
INSERT INTO freed_not
  SELECT DISTINCT f.id FROM freed_chats f JOIN freed_places p ON p.id = f.id JOIN freed_others o ON o.since <= f.until AND o.until >= f.since
    AND (o.folder IS NULL OR o.folder = p.folder OR substr(o.folder, 1, length(p.folder) + 1) = p.folder || '/'
      OR substr(p.folder, 1, length(o.folder) + 1) = o.folder || '/')
  UNION SELECT p.id FROM freed_places p JOIN (
      SELECT folder FROM outside_files o WHERE source = 'strangers'
        AND NOT EXISTS (SELECT 1 FROM freed_files x WHERE x.folder = o.folder AND x.path = o.path)
      UNION SELECT folder FROM outside_windows WHERE source = 'strangers' AND job_id NOT IN (SELECT id FROM freed_chats)
    ) o ON o.folder = p.folder OR substr(o.folder, 1, length(p.folder) + 1) = p.folder || '/'
      OR substr(p.folder, 1, length(o.folder) + 1) = o.folder || '/';
-- What keeps one closed keeps all closed that worked in the same place, and so on from there.
WITH RECURSIVE closed(id) AS (
  SELECT id FROM freed_not
  UNION SELECT b.id FROM closed c JOIN freed_places a ON a.id = c.id JOIN freed_places b ON b.folder = a.folder
    OR substr(b.folder, 1, length(a.folder) + 1) = a.folder || '/' OR substr(a.folder, 1, length(b.folder) + 1) = b.folder || '/'
)
DELETE FROM freed_chats WHERE id IN (SELECT id FROM closed);
-- Freed are the files in a place of a chat that is: all of its marked files are in the list, or it would be closed.
DELETE FROM freed_files WHERE NOT EXISTS (
  SELECT 1 FROM freed_places p JOIN freed_chats f ON f.id = p.id WHERE p.folder = freed_files.folder);

-- All of it becomes the web: a note there waits for the person. Changed in place, so that no trigger marks anything beside it.
INSERT INTO outside_files (folder, path, source, at, how, mark)
  SELECT o.folder, o.path, 'web', o.at, o.how, o.mark FROM outside_files o JOIN freed_files x ON x.folder = o.folder AND x.path = o.path
  WHERE o.source = 'strangers' ON CONFLICT DO NOTHING;
DELETE FROM outside_files WHERE source = 'strangers' AND (folder, path) IN (SELECT folder, path FROM freed_files);
UPDATE OR IGNORE outside_windows SET source = 'web' WHERE source = 'strangers' AND job_id IN (SELECT id FROM freed_chats);
DELETE FROM outside_windows WHERE source = 'strangers' AND job_id IN (SELECT id FROM freed_chats);
UPDATE OR IGNORE outside_words SET source = 'web' WHERE kind = 'job' AND source = 'strangers' AND id IN (SELECT id FROM freed_chats);
DELETE FROM outside_words WHERE kind = 'job' AND source = 'strangers' AND id IN (SELECT id FROM freed_chats);
DROP TABLE freed_not;
DROP TABLE freed_files;
DROP TABLE freed_others;
DROP TABLE freed_places;
DROP TABLE freed_chats;
