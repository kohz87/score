-- Decision 252: a database beside the app of a project. What runs before the app stands in `goal_commands`.
ALTER TABLE work_apps ADD COLUMN database TEXT CHECK (length(database) > 0); -- the variable with its address; NULL: none
