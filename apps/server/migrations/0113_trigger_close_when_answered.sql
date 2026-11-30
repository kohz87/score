-- 3.39.0 (DECISIONS 187): a trigger may close its job when the lead has answered, so the team's next call starts.
ALTER TABLE triggers ADD COLUMN close_when_answered INTEGER NOT NULL DEFAULT 0;
