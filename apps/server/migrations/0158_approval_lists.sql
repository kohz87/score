-- RT.R3-31: one card for several calls of a connector's tool, and the questions a connector's server asks itself. The card is a
-- row of `approvals`; here is what only such a card has. The rules that must hold whatever the code does are triggers.
CREATE TABLE approval_lists (
  approval_id TEXT PRIMARY KEY REFERENCES approvals(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL,
  asks TEXT NOT NULL CHECK (asks IN ('score', 'server')), -- whose question it is
  server_id TEXT NOT NULL, server_label TEXT NOT NULL,
  tool_name TEXT NOT NULL, tool_digest TEXT NOT NULL,
  form TEXT CHECK (form IS NULL OR json_valid(form)),       -- 'server': its question, as the card shows it
  answer TEXT CHECK (answer IS NULL OR json_valid(answer)), -- 'server': what the person chose or wrote
  open_places TEXT CHECK (open_places IS NULL OR json_valid(open_places)), -- 'server': "next time my Allow answers this" is offered; which places stay open
  remember INTEGER NOT NULL DEFAULT 0 CHECK (remember IN (0, 1)), -- the person ticked that
  -- "this and the next ones like it": offered when there is a shape, open while `next_left` is a number above 0
  next_shape TEXT, -- a digest: no word of the arguments
  next_max INTEGER CHECK (next_max BETWEEN 1 AND 25),
  next_left INTEGER CHECK (next_left >= 0 AND next_left <= next_max),
  CHECK ((asks = 'server') = (form IS NOT NULL)),
  CHECK (answer IS NULL OR asks = 'server'),
  CHECK (open_places IS NULL OR asks = 'server'),
  CHECK (remember = 0 OR (open_places IS NOT NULL AND answer IS NOT NULL)),
  CHECK ((next_shape IS NULL) = (next_max IS NULL)),
  CHECK (next_left IS NULL OR next_shape IS NOT NULL),
  CHECK (next_shape IS NULL OR asks = 'score')
) STRICT;
CREATE INDEX approval_lists_run ON approval_lists(run_id);
-- It begins unanswered, on a card that waits, and once: INSERT OR REPLACE would make another card of one that was answered.
CREATE TRIGGER approval_lists_begin BEFORE INSERT ON approval_lists
WHEN NEW.answer IS NOT NULL OR NEW.remember <> 0 OR NEW.next_left IS NOT NULL
  OR EXISTS (SELECT 1 FROM approval_lists WHERE approval_id = NEW.approval_id)
  OR NOT EXISTS (SELECT 1 FROM approvals WHERE id = NEW.approval_id AND phase = 'human_pending')
BEGIN SELECT RAISE(ABORT, 'a card begins unanswered'); END;
-- What it asked stays, it is answered once and while it waits, and "the next ones" only become fewer.
CREATE TRIGGER approval_lists_as_asked BEFORE UPDATE ON approval_lists
WHEN (OLD.approval_id, OLD.run_id, OLD.asks, OLD.server_id, OLD.server_label, OLD.tool_name, OLD.tool_digest)
    IS NOT (NEW.approval_id, NEW.run_id, NEW.asks, NEW.server_id, NEW.server_label, NEW.tool_name, NEW.tool_digest)
  OR (OLD.form, OLD.open_places, OLD.next_shape, OLD.next_max) IS NOT (NEW.form, NEW.open_places, NEW.next_shape, NEW.next_max)
  OR ((OLD.answer, OLD.remember) IS NOT (NEW.answer, NEW.remember) AND (OLD.answer IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM approvals WHERE id = OLD.approval_id AND phase = 'human_pending')))
  OR (OLD.next_left IS NOT NEW.next_left AND NOT coalesce(NEW.next_left < OLD.next_left, 0)
    AND NOT (OLD.next_left IS NULL AND EXISTS (SELECT 1 FROM approvals WHERE id = OLD.approval_id AND phase = 'human_pending')))
BEGIN SELECT RAISE(ABORT, 'what a card asked cannot change'); END;

CREATE TABLE approval_list_calls (
  approval_id TEXT NOT NULL REFERENCES approval_lists(approval_id) ON DELETE CASCADE,
  n INTEGER NOT NULL CHECK (n >= 1),
  request_id TEXT NOT NULL,
  digest TEXT NOT NULL CHECK (length(digest) = 64),
  names TEXT NOT NULL CHECK (json_valid(names)),             -- what a person recognises it by: the server's own words
  args TEXT NOT NULL CHECK (json_valid(args)),               -- each argument that the names don't stand for
  shown TEXT NOT NULL,                                       -- the whole of what goes out
  said TEXT,                                                 -- the server's question about it, once it is known
  listed INTEGER NOT NULL CHECK (listed IN (0, 1)),          -- 0: it came later, under "the next ones": nobody saw it here
  ticked INTEGER CHECK (ticked IN (0, 1)),                   -- null: not answered
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'running', 'done', 'refused', 'failed', 'unknown', 'left_out')),
  note TEXT,
  PRIMARY KEY (approval_id, n),
  UNIQUE (approval_id, request_id),
  CHECK (listed = 1 OR ticked IS NULL)
) STRICT;
CREATE INDEX approval_list_calls_request ON approval_list_calls(request_id);

-- Questions of a connector's server that a person has read and answered for good: from then on their Allow on Score's card answers
-- the same one, letter for letter. In no export.
CREATE TABLE answered_questions (
  id TEXT PRIMARY KEY,
  server_id TEXT NOT NULL REFERENCES mcp_servers(id), tool_name TEXT NOT NULL, tool_digest TEXT NOT NULL,
  words TEXT NOT NULL CHECK (json_valid(words)),   -- all of it, open only where it said what the card showed for the call
  answer TEXT NOT NULL CHECK (json_valid(answer)), -- a yes for once, and nothing else
  approval_id TEXT NOT NULL,                       -- the card on which it was read
  at TEXT NOT NULL,
  UNIQUE (server_id, tool_name, words, answer)
) STRICT;
CREATE TRIGGER answered_questions_by_person BEFORE INSERT ON answered_questions
WHEN NOT EXISTS (
    SELECT 1 FROM approval_lists l JOIN approvals a ON a.id = l.approval_id
      JOIN mcp_server_tools t ON t.server_id = l.server_id AND t.name = l.tool_name AND t.digest = l.tool_digest
    WHERE l.approval_id = NEW.approval_id AND l.asks = 'server' AND l.remember = 1 AND l.answer = NEW.answer
      AND l.server_id = NEW.server_id AND l.tool_name = NEW.tool_name AND l.tool_digest = NEW.tool_digest
      AND a.status = 'approved' AND a.decision_by = 'you' AND a.decision_choice = 'once' AND a.closed_reason IS NULL)
  OR (SELECT count(*) FROM json_each(NEW.answer)) <> 1
  OR EXISTS (SELECT 1 FROM json_each(NEW.answer) WHERE value IS NOT 'ALLOW_ONCE')
BEGIN SELECT RAISE(ABORT, 'no person answered this for good'); END;
CREATE TRIGGER answered_questions_stay BEFORE UPDATE ON answered_questions
BEGIN SELECT RAISE(ABORT, 'what a person answered cannot change'); END;
-- They end with what they were about: another tool, another address or token, a sign-in that ends or begins.
CREATE TRIGGER answered_questions_tool AFTER UPDATE OF digest ON mcp_server_tools WHEN NEW.digest <> OLD.digest
BEGIN DELETE FROM answered_questions WHERE server_id = NEW.server_id AND tool_name = NEW.name; END;
CREATE TRIGGER answered_questions_server AFTER UPDATE OF url, auth, header_name, secret_sealed, removed_at ON mcp_servers
WHEN (NEW.url, NEW.auth, NEW.header_name, NEW.secret_sealed, NEW.removed_at)
  IS NOT (OLD.url, OLD.auth, OLD.header_name, OLD.secret_sealed, OLD.removed_at)
BEGIN DELETE FROM answered_questions WHERE server_id = NEW.id; END;
CREATE TRIGGER answered_questions_sign_in AFTER UPDATE OF state ON connector_sign_ins -- a renewed token doesn't name the state
BEGIN
  DELETE FROM answered_questions WHERE server_id IN (SELECT server_id FROM connector_sign_in_servers WHERE sign_in_id = NEW.id);
END;

CREATE TABLE server_confirms ( -- each yes that went to a server, on disk before it was sent; no row: none was
  request_id TEXT NOT NULL, round INTEGER NOT NULL CHECK (round >= 1),
  approval_id TEXT NOT NULL REFERENCES approvals(id) ON DELETE CASCADE,
  question_id TEXT, -- the answered question that the press on Score's card stood for; null: the person read it on this card
  at TEXT NOT NULL,
  PRIMARY KEY (request_id, round),
  UNIQUE (request_id, approval_id) -- a press answers one question; what is asked after that needs a card with its words
) STRICT;
CREATE INDEX server_confirms_approval ON server_confirms(approval_id);

-- What was asked stays as it was asked, and is ticked once: while the card waits.
CREATE TRIGGER approval_list_calls_as_asked BEFORE UPDATE OF approval_id, n, request_id, digest, names, args, shown, listed, ticked ON approval_list_calls
WHEN OLD.approval_id IS NOT NEW.approval_id OR OLD.n IS NOT NEW.n OR OLD.request_id IS NOT NEW.request_id
  OR OLD.digest IS NOT NEW.digest OR OLD.names IS NOT NEW.names OR OLD.args IS NOT NEW.args
  OR OLD.shown IS NOT NEW.shown OR OLD.listed IS NOT NEW.listed
  OR (OLD.ticked IS NOT NEW.ticked AND (OLD.ticked IS NOT NULL
    OR EXISTS (SELECT 1 FROM approvals WHERE id = OLD.approval_id AND phase IS NOT 'human_pending')))
BEGIN SELECT RAISE(ABORT, 'what a card asked cannot change'); END;
-- Nothing joins the list of a card that a person may be reading or has answered: later calls are marked as such.
CREATE TRIGGER approval_list_calls_later BEFORE INSERT ON approval_list_calls
WHEN NEW.listed = 1 AND (NEW.ticked IS NOT NULL OR EXISTS (
  SELECT 1 FROM approvals WHERE id = NEW.approval_id AND (phase IS NOT 'human_pending' OR version > 0)))
BEGIN SELECT RAISE(ABORT, 'what a card asked cannot change'); END;

CREATE TRIGGER approval_list_calls_next BEFORE INSERT ON approval_list_calls
WHEN NEW.listed = 0 AND NOT EXISTS (
  SELECT 1 FROM approval_lists l JOIN approvals a ON a.id = l.approval_id
  WHERE l.approval_id = NEW.approval_id AND l.next_left IS NOT NULL AND a.decision_by = 'you' AND a.decision_choice = 'once'
    AND (SELECT count(*) FROM approval_list_calls c WHERE c.approval_id = l.approval_id AND c.listed = 0) < l.next_max)
BEGIN SELECT RAISE(ABORT, 'no more were allowed'); END;

-- A call starts on such a card only when the person saw it there, ticked it and said yes, or as one of "the next ones".
CREATE TRIGGER approval_lists_start BEFORE INSERT ON score_tool_runs
WHEN NEW.approval_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM approval_lists WHERE approval_id = NEW.approval_id)
  -- "for this job" is a grant of its own, which `score_grants` keeps. It doesn't start what was left out of the list.
  AND NOT (EXISTS (SELECT 1 FROM approvals WHERE id = NEW.approval_id AND decision_choice = 'session' AND decision_by = 'you')
    AND NOT EXISTS (SELECT 1 FROM approval_list_calls WHERE approval_id = NEW.approval_id AND request_id = NEW.request_id AND ticked IS NOT 1))
  AND NOT EXISTS (
    SELECT 1 FROM approval_list_calls c JOIN approvals a ON a.id = c.approval_id JOIN approval_lists l ON l.approval_id = a.id
    WHERE c.approval_id = NEW.approval_id AND c.request_id = NEW.request_id AND c.digest = NEW.digest
      AND l.asks = 'score' AND a.run_id = NEW.run_id
      AND a.status = 'approved' AND a.decision_by = 'you' AND a.decision_choice = 'once' AND a.closed_reason IS NULL
      AND (c.ticked = 1 OR (c.listed = 0 AND l.next_left IS NOT NULL)))
BEGIN SELECT RAISE(ABORT, 'nobody allowed this'); END;

-- No call is ever confirmed to a server that a person did not see listed, ticked and allowed.
CREATE TRIGGER server_confirms_after_yes BEFORE INSERT ON server_confirms
WHEN NOT EXISTS (
  SELECT 1 FROM approval_list_calls c JOIN approvals a ON a.id = c.approval_id
    JOIN score_tool_runs t ON t.request_id = c.request_id AND t.digest = c.digest AND t.state = 'started'
    JOIN runs r ON r.id = a.run_id AND r.status IN ('queued', 'running', 'waiting_for_approval')
  WHERE c.approval_id = NEW.approval_id AND c.request_id = NEW.request_id AND c.listed = 1 AND c.ticked = 1
    AND a.status = 'approved' AND a.decision_by = 'you' AND a.decision_choice IN ('once', 'session') AND a.closed_reason IS NULL)
BEGIN SELECT RAISE(ABORT, 'nobody allowed this'); END;
-- A press on Score's own card answers the first question only, one that was answered for good, and never after a card with the
-- server's words about this call: a "no" or a line left out there stays one.
CREATE TRIGGER server_confirms_only_what_was_read BEFORE INSERT ON server_confirms
WHEN NOT EXISTS (
  SELECT 1 FROM approval_lists l WHERE l.approval_id = NEW.approval_id AND CASE l.asks
    WHEN 'server' THEN l.answer IS NOT NULL AND NEW.question_id IS NULL
    ELSE NEW.round = 1
      AND EXISTS (SELECT 1 FROM answered_questions q WHERE q.id = NEW.question_id AND q.server_id = l.server_id
        AND q.tool_name = l.tool_name AND q.tool_digest = l.tool_digest)
      AND NOT EXISTS (SELECT 1 FROM approval_list_calls c JOIN approval_lists o ON o.approval_id = c.approval_id
        WHERE c.request_id = NEW.request_id AND o.asks = 'server') END)
BEGIN SELECT RAISE(ABORT, 'nobody read this question'); END;
CREATE TRIGGER server_confirms_stay BEFORE UPDATE ON server_confirms
BEGIN SELECT RAISE(ABORT, 'a yes that went out cannot change'); END;

-- How a server wants its questions answered, once it has said so. Without a row: by the greeting, as before.
CREATE TABLE mcp_server_ways (
  server_id TEXT PRIMARY KEY REFERENCES mcp_servers(id),
  url TEXT NOT NULL, -- at another address it is another server
  asks INTEGER NOT NULL DEFAULT 0 CHECK (asks IN (0, 1)), -- it asked the person something, so its tools are named as asking
  stateless INTEGER NOT NULL DEFAULT 0 CHECK (stateless IN (0, 1)),
  learned_at TEXT NOT NULL
) STRICT, WITHOUT ROWID;
