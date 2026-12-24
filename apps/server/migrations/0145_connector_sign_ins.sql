-- RT.R3-10: connectors that a person signs in to in the browser. Every secret here is sealed like a connector's token.
CREATE TABLE connector_sign_ins (
  id TEXT PRIMARY KEY, -- the connector's id, or 'google:' for the connectors that share one sign-in at Google
  kind TEXT NOT NULL CHECK (kind IN ('service', 'google')),
  state TEXT NOT NULL DEFAULT 'needed' CHECK (state IN ('needed', 'signed_in', 'again')),
  -- Where the sign-in was found: a client and a refresh token are sent to this service and to no other.
  issuer TEXT, token_endpoint TEXT, revocation_endpoint TEXT, token_auth TEXT,
  types_client INTEGER NOT NULL DEFAULT 0 CHECK (types_client IN (0, 1)),
  client_id TEXT, client_secret_sealed TEXT,
  client_return TEXT, -- the return address a client was registered with; NULL for one a person typed
  client_until TEXT, -- when the service forgets that client; NULL: never
  refresh_sealed TEXT, again_at TEXT, updated_at TEXT NOT NULL,
  -- Shown before the person leaves: the host of the page that will ask them, and the address the sign-in is for when that is
  -- more than this connector's.
  found_host TEXT, found_for TEXT,
  granted_scope TEXT, -- what the person allowed, all of it, in the service's words; NULL: it didn't say
  -- What this service doesn't take in a renewal, found out by asking without it.
  renewal_without TEXT NOT NULL DEFAULT '' CHECK (renewal_without IN ('', 'scope', 'resource', 'scope resource')),
  -- The sign-in is there and isn't renewed: the client was refused, the renewal was, or more came back than was allowed.
  trouble TEXT CHECK (trouble IN ('client', 'renewal', 'wider')),
  CHECK (trouble IS NULL OR state = 'signed_in'),
  CHECK ((kind = 'google') = (id = 'google:')),
  CHECK (client_secret_sealed IS NULL OR client_id IS NOT NULL),
  CHECK (state = 'needed' OR (issuer IS NOT NULL AND token_endpoint IS NOT NULL AND client_id IS NOT NULL)),
  CHECK (state = 'signed_in' OR refresh_sealed IS NULL),
  CHECK ((state = 'again') = (again_at IS NOT NULL))
) STRICT;
CREATE TABLE connector_sign_in_servers ( -- one access token per connector, and only for that one
  server_id TEXT PRIMARY KEY REFERENCES mcp_servers(id),
  sign_in_id TEXT NOT NULL REFERENCES connector_sign_ins(id),
  resource TEXT, -- the service's own name for this connector's address
  scope TEXT, rights TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(rights)),
  granted INTEGER NOT NULL DEFAULT 0 CHECK (granted IN (0, 1)),
  access_sealed TEXT, expires_at TEXT,
  refused INTEGER NOT NULL DEFAULT 0 CHECK (refused IN (0, 1)), -- this one server doesn't take a sign-in that the others do
  CHECK (granted = 1 OR access_sealed IS NULL),
  CHECK (access_sealed IS NOT NULL OR expires_at IS NULL)
) STRICT;
CREATE INDEX connector_sign_in_servers_of ON connector_sign_in_servers(sign_in_id);

-- Another address, a token of its own, or removed: it is another connector now, whoever wrote the change.
CREATE TRIGGER connector_leaves_sign_in AFTER UPDATE OF url, auth, removed_at ON mcp_servers
WHEN NEW.url <> OLD.url OR NEW.auth <> 'none' OR NEW.removed_at IS NOT NULL
BEGIN
  DELETE FROM connector_sign_in_servers WHERE server_id = NEW.id;
END;
CREATE TRIGGER connector_sign_in_ends AFTER DELETE ON connector_sign_in_servers
WHEN NOT EXISTS (SELECT 1 FROM connector_sign_in_servers WHERE sign_in_id = OLD.sign_in_id)
BEGIN
  DELETE FROM connector_sign_ins WHERE id = OLD.sign_in_id;
END;
-- No access token outlives the sign-in it came from.
CREATE TRIGGER connector_sign_in_over AFTER UPDATE OF state ON connector_sign_ins WHEN NEW.state <> 'signed_in'
BEGIN
  UPDATE connector_sign_in_servers SET access_sealed = NULL, expires_at = NULL, granted = 0 WHERE sign_in_id = NEW.id;
END;

-- Words of strangers (mail, invitations) that came in through such a connector, and where they stand by now: the job (its chat)
-- that asked for them, and whatever was made from them. Whoever reads one of these is marked too, so that a run needs one look
-- to know whether such words reached it (`strangers.ts`). A mark is never taken back: nobody can unread.
CREATE TABLE stranger_words (
  kind TEXT NOT NULL CHECK (kind IN ('job', 'task', 'note', 'text', 'board', 'app')), -- 'text': the hash of a note, which moves with it
  id TEXT NOT NULL, at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), PRIMARY KEY (kind, id)
) STRICT, WITHOUT ROWID;
CREATE TRIGGER stranger_words_of_job AFTER DELETE ON jobs
BEGIN DELETE FROM stranger_words WHERE kind = 'job' AND id = OLD.id; END;

-- A summary of another job, or a message shared from one, is written into this job.
CREATE TRIGGER stranger_words_shared AFTER INSERT ON messages
WHEN NEW.parts LIKE '%"kind":"ref"%' OR NEW.parts LIKE '%"kind":"shared"%'
BEGIN
  INSERT INTO stranger_words (kind, id)
  SELECT 'job', j.id FROM jobs j
  WHERE j.id = COALESCE(NEW.job_id, (SELECT id FROM jobs WHERE room_id = NEW.room_id AND is_default = 1))
    AND EXISTS (SELECT 1 FROM json_each(NEW.parts) p JOIN stranger_words w ON w.kind = 'job'
      AND w.id = COALESCE(json_extract(p.value, '$.target.jobId'), json_extract(p.value, '$.from.jobId')))
  ON CONFLICT DO NOTHING;
END;
-- A turn is given the messages pinned in its chat, whichever job they are of.
CREATE TRIGGER stranger_words_pinned AFTER UPDATE OF admission_input ON message_runs
WHEN NEW.admission_input IS NOT NULL AND EXISTS (SELECT 1 FROM room_pins WHERE room_id = NEW.room_id)
BEGIN
  INSERT INTO stranger_words (kind, id)
  SELECT 'job', j.id FROM jobs j
  WHERE j.id = COALESCE(NEW.job_id, (SELECT id FROM jobs WHERE room_id = NEW.room_id AND is_default = 1))
    AND EXISTS (SELECT 1 FROM room_pins p JOIN messages m ON m.id = p.message_id
      JOIN stranger_words w ON w.kind = 'job' AND w.id = m.job_id WHERE p.room_id = NEW.room_id)
  ON CONFLICT DO NOTHING;
END;
-- A task that starts is told what the tasks before it left; its own words may be of such a job too.
CREATE TRIGGER stranger_words_told AFTER UPDATE OF job_id ON score_tasks WHEN NEW.job_id IS NOT NULL
BEGIN
  INSERT INTO stranger_words (kind, id)
  SELECT 'job', NEW.job_id WHERE EXISTS (SELECT 1 FROM stranger_words w WHERE w.kind = 'task'
    AND (w.id = NEW.id OR w.id IN (SELECT depends_on FROM score_task_links WHERE task_id = NEW.id)))
  ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER stranger_words_result AFTER UPDATE OF note ON score_tasks
WHEN NEW.note IS NOT NULL AND NEW.note IS NOT OLD.note
  AND EXISTS (SELECT 1 FROM stranger_words WHERE kind = 'job' AND id = NEW.job_id)
BEGIN INSERT INTO stranger_words (kind, id) VALUES ('task', NEW.id) ON CONFLICT DO NOTHING; END;
-- A step of a plan (`plan:<message>:<n>`) has the words of the message that planned it.
CREATE TRIGGER stranger_words_planned AFTER INSERT ON score_tasks WHEN NEW.origin_key LIKE 'plan:%'
BEGIN
  INSERT INTO stranger_words (kind, id)
  SELECT 'task', NEW.id FROM messages m JOIN stranger_words w ON w.kind = 'job' AND w.id = m.job_id
  WHERE m.id = substr(rtrim(NEW.origin_key, '0123456789'), 6, length(rtrim(NEW.origin_key, '0123456789')) - 6)
  ON CONFLICT DO NOTHING;
END;
-- A marked note stays one when it is edited (its path) and when it is moved (its hash), whoever does it, outside Score too.
CREATE TRIGGER stranger_words_note AFTER INSERT ON knowledge_notes
WHEN EXISTS (SELECT 1 FROM stranger_words WHERE (kind = 'note' AND id = NEW.path) OR (kind = 'text' AND id = NEW.hash))
BEGIN
  INSERT INTO stranger_words (kind, id) VALUES ('note', NEW.path) ON CONFLICT DO NOTHING;
  INSERT INTO stranger_words (kind, id) SELECT 'text', NEW.hash WHERE NEW.size > 0 ON CONFLICT DO NOTHING; -- all empty notes are alike
END;
CREATE TRIGGER stranger_words_note_changed AFTER UPDATE OF path, hash ON knowledge_notes
WHEN EXISTS (SELECT 1 FROM stranger_words WHERE (kind = 'note' AND id IN (OLD.path, NEW.path)) OR (kind = 'text' AND id = NEW.hash))
BEGIN
  INSERT INTO stranger_words (kind, id) VALUES ('note', NEW.path) ON CONFLICT DO NOTHING;
  INSERT INTO stranger_words (kind, id) SELECT 'text', NEW.hash WHERE NEW.size > 0 ON CONFLICT DO NOTHING; -- all empty notes are alike
END;
