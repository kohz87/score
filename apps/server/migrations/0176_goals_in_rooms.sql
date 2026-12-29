-- Decision 257: goals in rooms. Who was on the card and has left the room or the team, as [{"agentId", "name", "from", "round"}]. Nobody comes back
-- by joining again: only the person puts an agent on the card.
ALTER TABLE goals ADD COLUMN gone TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(gone));
-- What was still open when a round had used up its turns: {"round": the one it goes to, "text": [...], "names": [...]}.
ALTER TABLE goal_work ADD COLUMN open TEXT CHECK (open IS NULL OR json_valid(open));
-- The step after which the turns that came to nothing are counted: "Go on" begins anew.
ALTER TABLE goal_work ADD COLUMN repeats_after INTEGER NOT NULL DEFAULT 0;
-- The newest commit when its turn began, and what the turn is worth to that count: it changed something, or only met the plan's limit.
ALTER TABLE goal_steps ADD COLUMN head TEXT;
ALTER TABLE goal_steps ADD COLUMN worth TEXT CHECK (worth IN ('moved', 'waited'));
