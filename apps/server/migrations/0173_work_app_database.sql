-- Decision 252: a database beside the app of a project, and the commands that run before it starts.
ALTER TABLE work_apps ADD COLUMN database TEXT CHECK (length(database) > 0); -- the variable with its address; NULL: none
ALTER TABLE work_apps ADD COLUMN prepare TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(prepare)); -- [{command, onlyNew}]
