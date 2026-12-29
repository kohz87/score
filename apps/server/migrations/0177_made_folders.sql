-- The folders Score made for coding agents and rooms (decision 258): only in these Git is set up without a press. The inode and the
-- time it was made tell it from another folder that was made later under the same name. Those made for Score's own agents are in
-- `agent_folders`.
CREATE TABLE made_folders (
  folder TEXT PRIMARY KEY,
  inode TEXT NOT NULL,
  born_ns TEXT NOT NULL,
  made_at TEXT NOT NULL
) STRICT;
