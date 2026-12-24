-- RT.CC-10: since when the coding program behind a reply has sent nothing. NULL: a step of it is open, or it does not run.
ALTER TABLE messages ADD COLUMN quiet_since TEXT;
