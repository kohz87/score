-- When the end of a run was stored. Until now that was read from `noted_at`, which had to differ from the message's time.
ALTER TABLE score_fires ADD COLUMN settled_at TEXT;
UPDATE score_fires SET settled_at = noted_at WHERE outcome = 'started'
  AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.id = score_fires.message_id AND m.created_at = score_fires.noted_at);
CREATE INDEX score_fires_open ON score_fires(repeating_id) WHERE settled_at IS NULL AND outcome IN ('started', 'waiting');
