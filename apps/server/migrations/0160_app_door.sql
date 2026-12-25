-- A0 of the Android app (decision 232): the door for linked phones. It is shut until a person opens it with the security
-- password, and only a phone whose key stands in `phones` gets past the TLS handshake.
CREATE TABLE phone_door (
  one INTEGER PRIMARY KEY CHECK (one = 1),
  is_on INTEGER NOT NULL DEFAULT 0 CHECK (is_on IN (0, 1)),
  port INTEGER NOT NULL DEFAULT 8797 CHECK (port BETWEEN 1024 AND 65535),
  -- What the person typed for phones that are away from home. Nobody is asked whether it is right.
  outside_host TEXT CHECK (length(outside_host) BETWEEN 1 AND 253),
  outside_port INTEGER CHECK (outside_port BETWEEN 1 AND 65535),
  certificate TEXT, key_sealed TEXT, -- Score's own, made when the door is opened for the first time
  -- Changes with each phone and each opening or shutting. The same stands outside the home, so a backup that is put back is noticed.
  mark TEXT CHECK (length(mark) = 36),
  put_back INTEGER NOT NULL DEFAULT 0 CHECK (put_back IN (0, 1)), -- shut for that reason, and nobody has opened it since
  CHECK (is_on = 0 OR put_back = 0),
  CHECK ((certificate IS NULL) = (key_sealed IS NULL)),
  CHECK (is_on = 0 OR certificate IS NOT NULL),
  CHECK (outside_host IS NOT NULL OR outside_port IS NULL)
) STRICT;
INSERT INTO phone_door (one) VALUES (1);

CREATE TABLE phones (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  key_hash TEXT NOT NULL UNIQUE CHECK (length(key_hash) = 43), -- SHA-256 of `public_key`
  public_key BLOB NOT NULL,
  approval_key BLOB, -- the one that needs the fingerprint; none: this phone can't approve
  linked_at TEXT NOT NULL,
  -- No address is kept: only which side it came from.
  last_seen_at TEXT, last_place TEXT CHECK (last_place IN ('home', 'outside')),
  settings TEXT NOT NULL CHECK (json_valid(settings)),
  CHECK (approval_key IS NULL OR approval_key IS NOT public_key),
  CHECK ((last_seen_at IS NULL) = (last_place IS NULL))
) STRICT;

CREATE TABLE phone_sends ( -- what a phone sent under a key of its own, so that sending it again does nothing
  phone_id TEXT NOT NULL REFERENCES phones(id) ON DELETE CASCADE,
  key TEXT NOT NULL CHECK (length(key) BETWEEN 16 AND 64),
  body_hash TEXT NOT NULL CHECK (length(body_hash) = 64),
  made TEXT NOT NULL, -- the id of the message or the task
  at TEXT NOT NULL,
  PRIMARY KEY (phone_id, key)
) STRICT, WITHOUT ROWID;

CREATE TABLE phone_files ( -- only what a phone brought itself can be sent by it
  phone_id TEXT NOT NULL REFERENCES phones(id) ON DELETE CASCADE,
  media_id TEXT NOT NULL, name TEXT NOT NULL, at TEXT NOT NULL,
  PRIMARY KEY (phone_id, media_id)
) STRICT, WITHOUT ROWID;

-- What stands under a phone's key is what was linked: another key is another phone.
CREATE TRIGGER phones_as_linked BEFORE UPDATE OF id, key_hash, public_key, approval_key, linked_at ON phones
BEGIN SELECT RAISE(ABORT, 'a linked phone keeps its keys'); END;
