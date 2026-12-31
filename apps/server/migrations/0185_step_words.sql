-- What a program itself calls a step: Claude Code's description of a command, or what it searches for. "Work status" shows it as what the
-- agent does now. Plain text of one line, without keys. Null: it gave none, and the arguments (`preview`) are all there is.
ALTER TABLE tool_calls ADD COLUMN says TEXT;
