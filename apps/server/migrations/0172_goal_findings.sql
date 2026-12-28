-- Decision 250: what an agent saw to be wrong in the app of a goal, each with a picture that Score took.
CREATE TABLE goal_findings (
  goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  n INTEGER NOT NULL CHECK (n > 0),
  round INTEGER NOT NULL,
  agent_id TEXT NOT NULL,
  title TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('high', 'medium', 'low')),
  steps TEXT NOT NULL,
  should_be TEXT NOT NULL,
  page TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  media_id TEXT NOT NULL,
  news INTEGER NOT NULL, -- goals.news when it was last looked at: with a higher one its files have changed since
  fixed INTEGER NOT NULL DEFAULT 0 CHECK (fixed IN (0, 1)), -- only by a second look, which has a picture too
  seen_media_id TEXT,
  seen_round INTEGER,
  seen_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (goal_id, n),
  CHECK (fixed = 0 OR seen_media_id IS NOT NULL),
  CHECK ((seen_media_id IS NULL) = (seen_by IS NULL) AND (seen_media_id IS NULL) = (seen_round IS NULL))
) STRICT;
-- Each picture is held once by its row. However the row goes, also with its goal, the hold goes with it.
CREATE TRIGGER goal_finding_gone AFTER DELETE ON goal_findings BEGIN
  UPDATE media SET refs = MAX(refs - 1, 0) WHERE id = OLD.media_id;
  UPDATE media SET refs = MAX(refs - 1, 0) WHERE id = OLD.seen_media_id;
END;
CREATE TRIGGER goal_finding_seen_again AFTER UPDATE OF seen_media_id ON goal_findings
WHEN OLD.seen_media_id IS NOT NULL AND OLD.seen_media_id IS NOT NEW.seen_media_id BEGIN
  UPDATE media SET refs = MAX(refs - 1, 0) WHERE id = OLD.seen_media_id;
END;
