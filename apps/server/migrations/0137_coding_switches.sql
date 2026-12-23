-- RT.CC-1: Claude Code as an optional worker. Its switch is a row of `meta`; these two need a place of their own.
-- "May work on schedules": off for every agent there is and every new one.
ALTER TABLE coding_agents ADD COLUMN may_schedule INTEGER NOT NULL DEFAULT 0 CHECK (may_schedule IN (0, 1));
-- What stood behind the work in which an agent made this task and let it start by itself; null: a person.
ALTER TABLE score_tasks ADD COLUMN began TEXT CHECK (began IN ('schedule', 'outside'));
