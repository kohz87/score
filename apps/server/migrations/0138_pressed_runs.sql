-- RT.CC-2: a run that a person started with "Run now". `by_hand` isn't enough: an app's refresh sets it too.
-- Runs from before count as the schedule's.
ALTER TABLE score_fires ADD COLUMN pressed INTEGER NOT NULL DEFAULT 0 CHECK (pressed IN (0, 1));
