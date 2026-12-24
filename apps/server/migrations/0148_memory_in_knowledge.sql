-- RT.U2-13: what agents remember is a folder of notes in Knowledge. The files are the truth; here is only what a file can't say.

-- Whose folder `Memory/<name>` is. A name is given out once: a later agent with the same id gets another folder.
CREATE TABLE memory_folders (
  fold TEXT PRIMARY KEY CHECK (fold != ''), -- the name in one spelling (foldPath)
  name TEXT NOT NULL CHECK (name != '' AND instr(name, '/') = 0),
  agent_id TEXT NOT NULL CHECK (agent_id != ''),
  left_at TEXT -- the agent was removed: only the person has the folder now
) STRICT;
CREATE UNIQUE INDEX memory_folders_live ON memory_folders(agent_id) WHERE left_at IS NULL;

-- The versions of a memory note. Knowledge's Git history never holds them, because nothing can be taken out of that.
CREATE TABLE memory_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL,
  at TEXT NOT NULL,
  author TEXT NOT NULL, -- as knowledge_notes.last_author
  run_id TEXT, -- the run that wrote it, for "From chat"
  hash TEXT NOT NULL,
  text TEXT NOT NULL, -- the whole file, without keys
  git_blob TEXT, git_path TEXT, -- where Knowledge's Git history has it, for a note that was in it before
  CHECK ((git_blob IS NULL) = (git_path IS NULL))
) STRICT;
CREATE INDEX memory_versions_path ON memory_versions(path, at, id);

-- Forgetting that isn't finished: the database has let go of the text, the file or Git may still have it. No text in here.
CREATE TABLE memory_forgets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL,
  line_hash TEXT, -- NULL: the whole note
  in_git TEXT NOT NULL CHECK (json_valid(in_git)) -- [blob, path or null][]
) STRICT;

-- What an agent wanted to remember after it read the web. In no prompt; the person takes it or drops it.
CREATE TABLE memory_suggestions (
  id TEXT PRIMARY KEY CHECK (length(id) = 16 AND id NOT GLOB '*[^0-9a-f]*'),
  agent_id TEXT NOT NULL CHECK (agent_id != ''),
  kind TEXT NOT NULL CHECK (kind IN ('add', 'forget', 'summary')),
  note TEXT NOT NULL, -- the note it is for, inside the agent's folder, without `.md`
  text TEXT NOT NULL,
  frontmatter TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(frontmatter)),
  run_id TEXT,
  at TEXT NOT NULL
) STRICT;
CREATE INDEX memory_suggestions_agent ON memory_suggestions(agent_id, at);

-- The agents of now keep the folder that has their id. One that was removed doesn't: a later one with its id reads none of it.
INSERT OR IGNORE INTO memory_folders (fold, name, agent_id)
SELECT lower(id), id, id FROM (
  SELECT id FROM agent_profiles WHERE removed_at IS NULL
  UNION SELECT id FROM coding_agents WHERE removed_at IS NULL
  UNION SELECT id FROM agents_proj WHERE COALESCE(json_extract(detail, '$.lifecycle.state'), 'ready') != 'removed'
) WHERE id != '' AND instr(id, '/') = 0 AND substr(id, 1, 1) != '.' ORDER BY id;

-- What is deleted from the search index leaves nothing behind in it.
INSERT INTO knowledge_fts(knowledge_fts, rank) VALUES ('secure-delete', 1);
