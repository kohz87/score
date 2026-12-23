-- What a step of a reply gave back, when `tool_calls.result_preview` holds only its beginning. Keys are taken out and the
-- middle is cut (domain/step-results.ts). Read when a person opens the step, so it is in no event and no list of messages.
CREATE TABLE tool_results (
  run_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  text TEXT NOT NULL CHECK (length(CAST(text AS BLOB)) <= 16384),
  PRIMARY KEY (run_id, seq),
  FOREIGN KEY (run_id, seq) REFERENCES tool_calls(run_id, seq) ON DELETE CASCADE
) STRICT;
