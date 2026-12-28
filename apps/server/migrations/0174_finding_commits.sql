-- Decision 251: something found is repaired only in other files than it was found in, so each look names the commit it saw.
ALTER TABLE goal_findings ADD COLUMN found_commit TEXT;
UPDATE goal_findings SET fixed = 0;
ALTER TABLE goal_findings ADD COLUMN seen_commit TEXT
  CHECK (fixed = 0 OR (seen_commit IS NOT NULL AND found_commit IS NOT NULL AND seen_commit != found_commit));
ALTER TABLE goal_findings DROP COLUMN news;
