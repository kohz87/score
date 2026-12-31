-- A reply that goes on below a message which its agent read while it worked. Each part is a message of its own; `message_runs` points to
-- the newest. A turn has rows here only once its reply was parted, so nothing is written for the chats that are there already.
CREATE TABLE reply_parts (
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  turn_id TEXT NOT NULL REFERENCES message_runs(turn_id) ON DELETE CASCADE,
  n INTEGER NOT NULL CHECK (n >= 1),
  -- The steps of the run up to this one stand in the parts before.
  after_seq INTEGER NOT NULL DEFAULT 0 CHECK (after_seq >= 0),
  UNIQUE (turn_id, n)
) STRICT;

-- 1: what the agent wrote afterwards stands in a message further down.
ALTER TABLE messages ADD COLUMN goes_on INTEGER;
-- 1: a later part of a reply. What the turn did before stands further up.
ALTER TABLE messages ADD COLUMN began_above INTEGER;
-- 1: read while the turn was at work already, so its first input doesn't say it.
ALTER TABLE turn_messages ADD COLUMN read_late INTEGER;
