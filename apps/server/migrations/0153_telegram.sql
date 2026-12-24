-- RT.U5-2: one Telegram bot of the person's own, and one linked person. A row in `telegram_bot` is there only while a bot is
-- connected. Everything that is queued or remembered for the linked person goes with the link (the triggers below), whoever
-- ends it and however.
CREATE TABLE telegram_bot (
  one INTEGER PRIMARY KEY CHECK (one = 1),
  key_sealed TEXT NOT NULL,
  bot_id INTEGER NOT NULL CHECK (bot_id > 0), username TEXT NOT NULL, name TEXT NOT NULL,
  -- Telegram is told "everything before this one is taken". Left out after days of silence: it may then number anew.
  next_update INTEGER, last_update_at TEXT,
  trouble TEXT CHECK (trouble IN ('webhook', 'refused', 'blocked')), -- Score has stopped asking until the person says "again"
  -- Nothing is sent to the chat before this moment: a second after the last message, or what Telegram asked for.
  quiet_until TEXT,
  room_id TEXT, -- the chat the person picked; none: the main agent's, when there is one
  send TEXT NOT NULL DEFAULT 'answers' CHECK (send IN ('answers', 'waiting', 'done')),
  send_since TEXT NOT NULL, -- what waited or was done before that is no news
  may_decide INTEGER NOT NULL DEFAULT 0 CHECK (may_decide IN (0, 1)), -- the person may answer an agent’s question there
  -- The link: only the hash of the code is kept, and it goes with its first use.
  code_hash TEXT, code_until TEXT,
  asked_id INTEGER, asked_name TEXT, asked_at TEXT, -- who sent the code; nobody yet
  bare_start_at TEXT, -- somebody pressed Start without the link: the card says so
  user_id INTEGER CHECK (user_id > 0), user_name TEXT, linked_at TEXT,
  strangers INTEGER NOT NULL DEFAULT 0 CHECK (strangers >= 0), -- messages of anybody else, and of groups: only counted
  broken INTEGER NOT NULL DEFAULT 0 CHECK (broken >= 0),
  CHECK ((code_hash IS NULL) = (code_until IS NULL)),
  CHECK ((asked_id IS NULL) = (asked_at IS NULL)),
  CHECK (code_hash IS NULL OR asked_id IS NULL),
  CHECK ((user_id IS NULL) = (linked_at IS NULL)),
  CHECK (user_id IS NULL OR (code_hash IS NULL AND asked_id IS NULL)),
  CHECK (user_id IS NOT NULL OR may_decide = 0)
) STRICT;

CREATE TABLE telegram_taken ( -- each update once, for as long as Telegram could send it again
  update_id INTEGER PRIMARY KEY, at TEXT NOT NULL
) STRICT;

CREATE TABLE telegram_inbox ( -- what the linked person sent and Score hasn't dealt with yet
  n INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, telegram_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'message' CHECK (kind IN ('press', 'control', 'message')), -- control: /stop and /status
  what TEXT NOT NULL CHECK (json_valid(what)),
  album TEXT, sent_at TEXT NOT NULL, arrived_at TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'asks', 'yes')), -- asks: "Still do this?" stands in Telegram
  room_id TEXT, job_id TEXT, -- the chat that "Still do this?" named
  yes_n INTEGER, -- the press that said yes: a /stop from before it doesn’t mean this message
  tries INTEGER NOT NULL DEFAULT 0, next_at TEXT
) STRICT;
CREATE INDEX telegram_inbox_kind ON telegram_inbox(kind, n);

CREATE TABLE telegram_asked ( -- the messages in Score that came from there: their answers go back
  message_id TEXT PRIMARY KEY, telegram_id INTEGER NOT NULL, room_id TEXT NOT NULL, job_id TEXT, at TEXT NOT NULL
) STRICT;

CREATE TABLE telegram_outbox (
  n INTEGER PRIMARY KEY AUTOINCREMENT,
  origin TEXT NOT NULL UNIQUE, -- what it tells of, so that nothing is told twice
  kind TEXT NOT NULL CHECK (kind IN ('text', 'file', 'card', 'edit')),
  body TEXT NOT NULL CHECK (json_valid(body)), -- emptied once it is sent
  room_id TEXT, job_id TEXT, -- where a reply to it goes
  urgent INTEGER NOT NULL DEFAULT 0 CHECK (urgent IN (0, 1)), -- goes before what waits: the answer to /stop
  after INTEGER, -- a file goes after this message, and holds up no other
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'sent', 'dropped')),
  tries INTEGER NOT NULL DEFAULT 0,
  telegram_id INTEGER, created_at TEXT NOT NULL, sent_at TEXT,
  CHECK ((state = 'sent') = (sent_at IS NOT NULL))
) STRICT;
CREATE INDEX telegram_outbox_waiting ON telegram_outbox(n) WHERE state = 'waiting';
CREATE INDEX telegram_outbox_cards ON telegram_outbox(n) WHERE kind = 'card';
CREATE INDEX telegram_outbox_telegram ON telegram_outbox(telegram_id) WHERE telegram_id IS NOT NULL;

CREATE TABLE telegram_buttons ( -- a button carries the id only: all that it means is here
  id TEXT PRIMARY KEY CHECK (length(id) = 22),
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('chat', 'old', 'approval')),
  about TEXT NOT NULL, choice TEXT NOT NULL,
  digest TEXT, -- of the question as it was shown
  created_at TEXT NOT NULL, ends_at TEXT NOT NULL, used_at TEXT,
  CHECK ((kind = 'approval') = (digest IS NOT NULL)),
  CHECK (kind != 'approval' OR choice IN ('once', 'deny'))
) STRICT;
CREATE INDEX telegram_buttons_about ON telegram_buttons(kind, about);

-- What the bot looks for after every stored change must not read every turn, task or hand-off there ever was.
CREATE INDEX message_runs_parent ON message_runs(parent_message_id);
CREATE INDEX message_runs_run ON message_runs(run_id) WHERE run_id IS NOT NULL;
CREATE INDEX exchanges_waiting ON exchanges(updated_at) WHERE state IN ('paused_budget', 'waiting_on_you');
CREATE INDEX score_tasks_told ON score_tasks(updated_at) WHERE status IN ('blocked', 'done');

-- Only the linked person ever leads to anything (RT.U5-2 a), whatever the code does.
CREATE TRIGGER telegram_inbox_linked BEFORE INSERT ON telegram_inbox
WHEN NOT EXISTS (SELECT 1 FROM telegram_bot WHERE user_id = NEW.user_id)
BEGIN SELECT RAISE(ABORT, 'not from the linked person'); END;
CREATE TRIGGER telegram_buttons_linked BEFORE INSERT ON telegram_buttons
WHEN NOT EXISTS (SELECT 1 FROM telegram_bot WHERE user_id = NEW.user_id)
BEGIN SELECT RAISE(ABORT, 'not for the linked person'); END;
CREATE TRIGGER telegram_asked_linked BEFORE INSERT ON telegram_asked
WHEN NOT EXISTS (SELECT 1 FROM telegram_bot WHERE user_id IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'nobody is linked'); END;
CREATE TRIGGER telegram_outbox_linked BEFORE INSERT ON telegram_outbox
WHEN NOT EXISTS (SELECT 1 FROM telegram_bot WHERE user_id IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'nobody is linked'); END;
-- A press counts once.
CREATE TRIGGER telegram_buttons_once BEFORE UPDATE OF used_at ON telegram_buttons WHEN OLD.used_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'this button was used'); END;

-- Another person, or nobody: nothing of the one before is left.
CREATE TRIGGER telegram_unlinked AFTER UPDATE OF user_id ON telegram_bot WHEN NEW.user_id IS NOT OLD.user_id
BEGIN
  DELETE FROM telegram_inbox;
  DELETE FROM telegram_asked;
  DELETE FROM telegram_outbox;
  DELETE FROM telegram_buttons;
END;
CREATE TRIGGER telegram_disconnected AFTER DELETE ON telegram_bot
BEGIN
  DELETE FROM telegram_taken;
  DELETE FROM telegram_inbox;
  DELETE FROM telegram_asked;
  DELETE FROM telegram_outbox;
  DELETE FROM telegram_buttons;
END;
