-- Decision 249: how the app of a project is started. A person says it, with the password; once for each project.
CREATE TABLE work_apps (
  folder TEXT PRIMARY KEY CHECK (length(folder) > 0), -- the project's real folder
  command TEXT NOT NULL CHECK (length(command) > 0), -- one line, run without a shell
  address TEXT NOT NULL, -- where the app believes to be: http://localhost:3000
  vals TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(vals)), -- [{name, sealed}]
  changed_at TEXT NOT NULL
) STRICT;
CREATE TABLE work_app_runs ( -- one row for each started box, until it is known to be gone
  id TEXT PRIMARY KEY, app_id TEXT NOT NULL UNIQUE,
  pid INTEGER NOT NULL, process_start TEXT NOT NULL, unit TEXT NOT NULL, started_at TEXT NOT NULL
) STRICT;
-- How often in a row the app of a goal didn't start: the second time the goal waits for the person.
CREATE TABLE goal_app_failures (
  goal_id TEXT PRIMARY KEY REFERENCES goals(id) ON DELETE CASCADE,
  times INTEGER NOT NULL CHECK (times > 0),
  note TEXT NOT NULL
) STRICT;
