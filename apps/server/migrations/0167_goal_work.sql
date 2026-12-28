-- Decision 241: what works on a goal. The card, the rounds and who has which part are in 0165.

-- What is at work, waits for the person or has just ended is asked for often; goals that are over stay for ever.
CREATE INDEX goals_state ON goals(state, ended_at);

-- One room for all goals of a chat, so that each agent goes on in its session with the next one.
CREATE TABLE goal_rooms (
  chat_job_id TEXT PRIMARY KEY CHECK (length(chat_job_id) > 0),
  room_id TEXT NOT NULL UNIQUE,
  job_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE goal_work (
  goal_id TEXT PRIMARY KEY REFERENCES goals(id) ON DELETE CASCADE,
  -- Of the goal's room.
  job_id TEXT NOT NULL,
  -- The message there that all its turns go back to: the person's goal.
  message_id TEXT NOT NULL,
  -- 1: the place it works in is ready.
  made INTEGER NOT NULL DEFAULT 0 CHECK (made IN (0, 1)),
  -- Of the goal's copy (goals.work_copy); without one each agent works in its own folder (fake mode).
  base TEXT,
  note TEXT,
  -- The changed files as of the last look.
  files TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(files)),
  files_left INTEGER NOT NULL DEFAULT 0 CHECK (files_left >= 0),
  -- Failures of a command count for the brake from this tick on: "Go on" lets it try again.
  brake_after INTEGER NOT NULL DEFAULT 0,
  -- 1: it is over and all is put away: the last commit is made and the end is told.
  closed INTEGER NOT NULL DEFAULT 0 CHECK (closed IN (0, 1)),
  -- Decision 243: the branch of the person's folder that they merged it into.
  merged_into TEXT,
  -- Decision 244: a plan's limit ended its last turn, and resets then. While the goal runs, its next turn waits for it.
  wait_until TEXT,
  -- 1: it isn't a plan's limit that it waits for, but Score's own pace of starting programs.
  wait_is_short INTEGER NOT NULL DEFAULT 0 CHECK (wait_is_short IN (0, 1)),
  -- Stands in what an agent tells Score at the end of a turn; new for each round. A block quoted from a file doesn't have it.
  word TEXT NOT NULL DEFAULT '',
  -- 1: the agent was told that its copy can't be committed as it is (an open merge, another branch). The next time the person is asked.
  trouble_told INTEGER NOT NULL DEFAULT 0 CHECK (trouble_told IN (0, 1)),
  -- Worktrees of sub-agents whose work isn't on the goal's branch, by name.
  left_behind TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(left_behind)),
  -- Files that no commit has because one of that name was brought along once, for another goal; and those that an agent committed.
  not_saved TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(not_saved)),
  held TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(held)),
  -- The person's files that Score put into its copy or above it: name, place and Git's ids of the text. They are never committed.
  brought TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(brought)),
  -- 1: as of the last look a commit on its branch has a file that was only brought along.
  holds_brought INTEGER NOT NULL DEFAULT 0 CHECK (holds_brought IN (0, 1)),
  -- Decision 253: what became of the installed packages, in a sentence ('': nothing to say). NULL: nobody has looked yet.
  packages TEXT,
  -- The commands that prepare a copy ran for this: the lock files and the list, as one digest. '': for none, or one failed.
  -- "late" and a digest of the list alone: one took too long, and none runs again until the list is another.
  prepared TEXT NOT NULL DEFAULT '',
  -- Which of them failed, and how.
  prepare_note TEXT,
  -- What Score itself does for it right now, beside its commands for "Done when".
  doing TEXT CHECK (doing IS NULL OR json_valid(doing)),
  CHECK (made = 1 OR base IS NULL),
  CHECK (made = 1 OR packages IS NULL)
) STRICT;

-- One turn after another. The one that is open is the only turn that may run in the goal's room.
CREATE TABLE goal_steps (
  n INTEGER PRIMARY KEY,
  goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  -- NULL: a draft of the card, before the goal is started.
  part_id TEXT REFERENCES goal_parts(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL,
  input TEXT NOT NULL,
  -- next: to be given. going: its turn waits or works. ended: over, and not read yet. read: what it said is done.
  state TEXT NOT NULL CHECK (state IN ('next', 'going', 'ended', 'read')),
  turn_id TEXT UNIQUE,
  -- The files before it.
  tree TEXT,
  status TEXT,
  reply TEXT,
  actions TEXT CHECK (actions IS NULL OR json_valid(actions)),
  -- 1: Score ended its turn for a Stop, a restart or the end of the time: nobody is asked about it, and "Go on" goes on with it.
  halted INTEGER NOT NULL DEFAULT 0 CHECK (halted IN (0, 1)),
  -- The parts it gave to others.
  given TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(given)),
  created_at TEXT NOT NULL,
  ended_at TEXT,
  CHECK ((state = 'next') = (turn_id IS NULL) OR state = 'read'),
  CHECK (state != 'ended' OR status IS NOT NULL)
) STRICT;
CREATE UNIQUE INDEX goal_steps_open ON goal_steps(goal_id) WHERE state != 'read';
CREATE INDEX goal_steps_part ON goal_steps(part_id, n);

-- What the person writes in the chat while the goal is at work: told with the next step.
CREATE TABLE goal_words (
  message_id TEXT PRIMARY KEY,
  goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  told_at TEXT
) STRICT;
CREATE INDEX goal_words_open ON goal_words(goal_id) WHERE told_at IS NULL;

-- How a round ended, for its line in the chat.
CREATE TABLE goal_round_ends (
  goal_id TEXT NOT NULL,
  round INTEGER NOT NULL,
  -- NULL: there was nothing to commit in it, or no copy.
  commit_id TEXT,
  words TEXT NOT NULL,
  files INTEGER NOT NULL CHECK (files >= 0),
  -- The starting agent said that nothing is left to do.
  nothing_left INTEGER NOT NULL CHECK (nothing_left IN (0, 1)),
  -- As in goal_work, when this round ended.
  not_saved TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(not_saved)),
  PRIMARY KEY (goal_id, round),
  FOREIGN KEY (goal_id, round) REFERENCES goal_rounds(goal_id, round) ON DELETE CASCADE
) STRICT;

-- Commands of an agent's folder that Score may run for "Done when". Nothing fills it yet: the list on the agent's page is a later part.
CREATE TABLE goal_commands (
  agent_id TEXT NOT NULL,
  command TEXT NOT NULL CHECK (length(command) > 0),
  PRIMARY KEY (agent_id, command)
) STRICT;
