-- RT.U3-17: what a person writes while an agent works is read together in one turn. The messages a turn answers, in the order
-- of their rows; the first is its `parent_message_id`. Only turns made for a person's own message have rows here: a turn without
-- any answers its parent alone, and takes no other message in.
CREATE TABLE turn_messages (
  turn_id TEXT NOT NULL REFERENCES message_runs(turn_id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  input TEXT NOT NULL,
  PRIMARY KEY (turn_id, message_id)
) STRICT;
CREATE INDEX turn_messages_message ON turn_messages (message_id);

-- One turn may ask several agents. Their questions are those with the same `opened_by_turn_id`; an answer waits here until every
-- other one has come or failed. `told`: the asker has been given how this one ended.
ALTER TABLE exchanges ADD COLUMN answer TEXT;
ALTER TABLE exchanges ADD COLUMN told INTEGER NOT NULL DEFAULT 0 CHECK (told IN (0, 1));
CREATE INDEX exchanges_opened_by ON exchanges (opened_by_turn_id);
