-- RT.U2-13: what agents remember is a folder of notes in Knowledge. The files are the truth; here is only what a file can't say.

-- Whose folder `Memory/<name>` is. A name is given out once: a later agent with the same id gets another folder.
CREATE TABLE memory_folders (
  fold TEXT PRIMARY KEY CHECK (fold != ''), -- the name in one spelling (foldPath)
  name TEXT NOT NULL CHECK (name != '' AND instr(name, '/') = 0),
  agent_id TEXT NOT NULL CHECK (agent_id != ''),
  left_at TEXT -- the agent was removed: only the person has the folder now
) STRICT;
CREATE UNIQUE INDEX memory_folders_live ON memory_folders(agent_id) WHERE left_at IS NULL;

-- The versions of a memory note, outside Knowledge's Git, so that they can be taken out again.
CREATE TABLE memory_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL,
  at TEXT NOT NULL,
  author TEXT NOT NULL, -- as knowledge_notes.last_author
  run_id TEXT, -- the run that wrote it, for "From chat"
  hash TEXT NOT NULL,
  text TEXT NOT NULL, -- the whole file, without keys
  git_path TEXT, -- where Knowledge's Git has it, for a version from before the note was memory
  thinned INTEGER NOT NULL DEFAULT 0 CHECK (thinned IN (0, 1)) -- older ones before it were let go
) STRICT;
CREATE INDEX memory_versions_path ON memory_versions(path, at, id);

-- Forgetting that has begun: a stop in between only delays it. It names what it was made for, so it can take nothing newer. No text.
CREATE TABLE memory_forgets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL,
  line_hash TEXT, -- NULL: the whole note
  file_hash TEXT NOT NULL, -- the file as it was then
  up_to INTEGER NOT NULL, -- the newest version then
  file_done INTEGER NOT NULL DEFAULT 0 CHECK (file_done IN (0, 1))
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

-- The agents there were until now. Knowledge looks once whether `Memory/<id>` is what Score wrote for them; the row goes then.
CREATE TABLE memory_old_agents (
  agent_id TEXT PRIMARY KEY,
  gone INTEGER NOT NULL CHECK (gone IN (0, 1))
) STRICT;
INSERT INTO memory_old_agents (agent_id, gone)
SELECT id, MIN(gone) FROM (
  SELECT id, removed_at IS NOT NULL AS gone FROM agent_profiles
  UNION ALL SELECT id, removed_at IS NOT NULL FROM coding_agents
  UNION ALL SELECT id, COALESCE(json_extract(detail, '$.lifecycle.state'), 'ready') = 'removed' FROM agents_proj
) WHERE id != '' GROUP BY id;

-- What is deleted from the search index leaves nothing behind in it.
INSERT INTO knowledge_fts(knowledge_fts, rank) VALUES ('secure-delete', 1);
