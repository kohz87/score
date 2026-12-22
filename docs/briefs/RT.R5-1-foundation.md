# RT.R5-1 - Foundation: contract and one migration

Read `RT.R5-0-overview.md` first, then API contract sections 7 and 22. **Written by the lead. Size 1.5 h. Review: full** (migration). May start before R3-15. Paths are under `apps/server/src/`.

## Part A: the migration (next free number when it lands; planned 0124, or 0123 if R4 isn't in yet)
`score_tasks_and_repeating.sql`:
```sql
CREATE TABLE score_repeating (
  id TEXT PRIMARY KEY CHECK (id GLOB 'rj_*'), agent_id TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200), prompt TEXT NOT NULL CHECK (length(prompt) BETWEEN 1 AND 32000),
  schedule TEXT NOT NULL, timezone TEXT NOT NULL,        -- five-field cron, 'every N…', or 'at <UTC time>' (question 2)
  room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL,  -- NULL: the agent's Direct chat
  model TEXT CHECK (model IS NULL OR json_valid(model)), -- NULL: the agent's own model
  spend_cap_usd REAL CHECK (spend_cap_usd > 0),         -- NULL: no cap; only a person sets one
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)), paused_reason TEXT, -- why Score turned it off itself
  anchor_at TEXT NOT NULL, next_run_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT,
  CHECK (enabled = 0 OR (next_run_at IS NOT NULL AND removed_at IS NULL))
) STRICT;
CREATE INDEX score_repeating_due ON score_repeating(next_run_at) WHERE enabled = 1;
CREATE INDEX score_repeating_agent ON score_repeating(agent_id) WHERE removed_at IS NULL;
CREATE INDEX score_repeating_room ON score_repeating(room_id) WHERE room_id IS NOT NULL;
CREATE TABLE score_fires ( -- one row per time a job was due or run by hand
  repeating_id TEXT NOT NULL REFERENCES score_repeating(id), due_at TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('started', 'waiting', 'missed', 'skipped', 'failed')),
  missed INTEGER NOT NULL DEFAULT 0 CHECK (missed >= 0), job_id TEXT, message_id TEXT, reason TEXT,
  by_hand INTEGER NOT NULL DEFAULT 0 CHECK (by_hand IN (0, 1)), noted_at TEXT NOT NULL, -- by_hand: "Run now"
  PRIMARY KEY (repeating_id, due_at)
) STRICT, WITHOUT ROWID;
CREATE TABLE score_tasks (
  id TEXT PRIMARY KEY CHECK (id GLOB 'st_*'), n INTEGER NOT NULL UNIQUE CHECK (n > 0), -- the key people see: T-12
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 500), body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('todo', 'ready', 'scheduled', 'running', 'review', 'blocked', 'done', 'archived')),
  assignee TEXT, room_id TEXT, created_by TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('person', 'agent', 'plan', 'hermes')), origin_key TEXT UNIQUE, -- a create sent twice
  wanted INTEGER NOT NULL DEFAULT 0 CHECK (wanted IN (0, 1)), -- somebody started it; it may still wait for others
  job_id TEXT, message_id TEXT, run_id TEXT, tries INTEGER NOT NULL DEFAULT 0, note TEXT, revision INTEGER NOT NULL DEFAULT 1,
  answer TEXT CHECK (answer IS NULL OR json_valid(answer)), -- what tasks.finish or tasks.block said, until the work is quiet
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, started_at TEXT, completed_at TEXT,
  CHECK ((status = 'done') = (completed_at IS NOT NULL) OR status = 'archived'),
  CHECK (status != 'running' OR (assignee IS NOT NULL AND job_id IS NOT NULL AND message_id IS NOT NULL)), CHECK (status NOT IN ('ready', 'running') OR wanted = 1)
) STRICT;
CREATE INDEX score_tasks_ready ON score_tasks(created_at) WHERE status = 'ready';
CREATE INDEX score_tasks_job ON score_tasks(job_id) WHERE job_id IS NOT NULL;
CREATE TABLE score_task_links (
  task_id TEXT NOT NULL REFERENCES score_tasks(id), depends_on TEXT NOT NULL REFERENCES score_tasks(id),
  PRIMARY KEY (task_id, depends_on), CHECK (task_id != depends_on)
) STRICT, WITHOUT ROWID;
CREATE INDEX score_task_links_back ON score_task_links(depends_on);
CREATE TABLE score_task_activity (
  task_id TEXT NOT NULL REFERENCES score_tasks(id), n INTEGER NOT NULL, at TEXT NOT NULL,
  author TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY (task_id, n)
) STRICT, WITHOUT ROWID;
```
- `origin` holds `hermes` from the start, so that R7 needs no rebuild.
- `message_id` is the opening message, which is the `chain_id` of every turn that follows from it (`message_runs`). In a Direct chat it is the only thing that tells this work from ordinary talk: `job_id` is the chat's default job there, and `run_id` is empty until the turn starts.
- `job_id`, `message_id`, `run_id` and `score_tasks.room_id` have no foreign key: deleting a chat must not delete the record that a task was done. A static or database test lists them, as for `model_calls.run_id`.
- `room_queue` (0107) has `trigger_id` and `webhook_id` for its two names of a call. They fit unchanged: `rj_…` with the due time, `st_…` with `tries + 1`. **No rebuild**; task 2 says what the columns mean now.
**Rehearsal:** whole chain on an empty and a used database, `foreign_key_check` empty, one bad row per CHECK, and the check on `score_tasks`' `done` rule by an exhaustive test over status and time.

## Part B: contract (doc first, then `packages/contract`)
- `RoutineSummary`/`RepeatingJob`: `by: 'score' | 'hermes'` (optional for one version; absent means Hermes), `lastFire: { at, outcome, reason, jobId } | null`. `POST /api/agents/:id/routines`, `GET /api/routines`, `PATCH`, `DELETE`, `/run`, `/move` keep their shapes; ids are opaque. `spendCapUsd` optional on create and patch.
- `RoutineScheduleSchema` stays wide for Hermes' old jobs. New: `ScoreScheduleSchema` = what `parseSchedule` takes, plus `at` (question 2). A create with another form: 400 with a sentence that shows the forms.
- `TaskSummary`: `by: 'score' | 'hermes'` in the same way; `hermesStatus` keeps its name and is documented as "the status word". `TaskDetail` unchanged; `completedAt` is always sent for Score's.
- `TaskCreateRequest` gains `dependsOn?: string[]` (at most 20). `reviewer` stays 501.
- `JobSourceSchema`: `kind?: 'trigger' | 'schedule' | 'task'`, absent means trigger; `triggerId` holds the id of whatever started the job. **What it is for:** only a job of kind trigger carries text of strangers (R4-5's memory rule reads this).
- Section 7's first line ("Removed in 11.11b") is out of date since 3.27.0: write the section new, in 30 lines, from what the routes do. `CONTRACT_VERSION` up.

## Tests
The rehearsal; schema cases; an older tab reads the new answers (optional fields only); `db-schema.invariants.test.ts` and `db-constraints.invariants.test.ts` extended.

## Invariants
`R5-1a`: a running task has an agent, a job and an opening message, and nothing is ready that nobody started (PROVEN (database)). `R5-1b`: a turned-on job has a next time (PROVEN (database)). `R5-1c`: one due time of a job has one row (PROVEN (database): the key). `R5-1d`: a create sent twice with one key makes one task (PROVEN (database)).

**Bugs that could come back:** a CHECK that lacks a later value (`fixed-bugs-4` #81); a value the code can't read (`docs/bugs/v2.md` row 31); a reference that blocks deleting a chat (adversarial review 8).

**Out of scope:** any behaviour. **Done when** 2 and 4 compile against it.

**Rules:** the block at the end of `RT.R5-0-overview.md`, word for word.
