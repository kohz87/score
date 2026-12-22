-- RT.R3-13: where in a chat its agent was changed to another engine, the last time. What was written up to that message is in
-- no session of the new engine: the first turn after it gets a recap, and nothing before it can be rewound.
CREATE TABLE engine_changes (
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE, -- the primary key is its index
  agent_id TEXT NOT NULL,
  after_message_id TEXT NOT NULL, -- the newest message of the chat at that moment; messages are hidden, never deleted alone
  from_engine TEXT NOT NULL, to_engine TEXT NOT NULL CHECK (to_engine != from_engine),
  changed_at TEXT NOT NULL,
  PRIMARY KEY (room_id, agent_id)
) STRICT, WITHOUT ROWID;
