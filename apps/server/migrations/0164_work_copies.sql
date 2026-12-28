-- Decision 239: a full copy of its own for each piece of long work.
--
-- One for each chat and agent. The row is written before the folder is made and goes after the folder is gone, so no folder is
-- ever without its row; what a server that died left half done is told by `state` and `going_branch`. It has no rule about the
-- chat: a chat can be deleted while its copy still holds work that nobody merged.
CREATE TABLE work_copies (
  id TEXT PRIMARY KEY CHECK (length(id) = 36 AND id NOT GLOB '*[^0-9a-f-]*'),
  job_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  root TEXT NOT NULL UNIQUE CHECK (root GLOB '/*/' || id), -- the copy's real path
  source TEXT NOT NULL CHECK (source GLOB '/*'), -- the real path of the folder it was made from
  chosen TEXT NOT NULL, -- the same folder as the agent's or the project's own settings write it
  source_ref TEXT NOT NULL CHECK (source_ref GLOB 'agent:?*' OR source_ref GLOB 'project:?*'),
  main TEXT NOT NULL, -- the project's main branch
  state TEXT NOT NULL CHECK (state IN ('making', 'ready', 'removing')),
  jobs INTEGER NOT NULL DEFAULT 0 CHECK (jobs >= 0),
  -- Of the job it is on: its branch, and the commit of the main branch that it began from.
  branch TEXT, base TEXT,
  -- Of the job that is just being begun.
  going_branch TEXT, going_base TEXT,
  install_state TEXT CHECK (install_state IN ('running', 'passed', 'failed', 'timed_out', 'stopped', 'refused')),
  install_code INTEGER, install_output TEXT,
  made_at TEXT NOT NULL,
  used_at TEXT NOT NULL,
  -- "Start clean" (decision 247): the chat's next job gets a new copy, and this one stays for the person.
  set_aside_at TEXT,
  CHECK ((branch IS NULL) = (base IS NULL)),
  CHECK ((going_branch IS NULL) = (going_base IS NULL)),
  CHECK (state != 'ready' OR branch IS NOT NULL),
  CHECK (state = 'ready' OR going_branch IS NULL)
) STRICT;
CREATE UNIQUE INDEX work_copies_chat ON work_copies(job_id, agent_id) WHERE set_aside_at IS NULL;

-- What the person ever brought along into any copy of a project (decision 241): its name in the copy ('' for a file above it) and what
-- Git would call its text ('' when there is too little of it), never the text. It outlives goals and copies: an agent can take
-- another goal's commit into its own.
CREATE TABLE work_brought (
  source TEXT NOT NULL CHECK (source GLOB '/*'),
  name TEXT NOT NULL,
  id TEXT NOT NULL,
  PRIMARY KEY (source, name, id)
) STRICT, WITHOUT ROWID;

-- Names of these that a file may have again: the person said that it is another one. As small letters. Its text is never let go.
CREATE TABLE work_freed (
  source TEXT NOT NULL CHECK (source GLOB '/*'),
  name TEXT NOT NULL CHECK (name != ''),
  PRIMARY KEY (source, name)
) STRICT, WITHOUT ROWID;

-- What the person said installs a project's packages in a copy. Never guessed.
CREATE TABLE work_installs (
  source TEXT PRIMARY KEY CHECK (source GLOB '/*'),
  command TEXT NOT NULL CHECK (length(command) BETWEEN 1 AND 4096),
  set_at TEXT NOT NULL
) STRICT, WITHOUT ROWID;

-- The copy a run worked in, kept with the run: its chat can get, change or lose one later. NULL: in none.
ALTER TABLE message_runs ADD COLUMN work_copy TEXT;
