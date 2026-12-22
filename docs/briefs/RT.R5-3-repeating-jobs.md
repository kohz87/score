# RT.R5-3 - Repeating jobs: store, due times, runner

Read `RT.R5-0-overview.md` first, then `domain/recipe-schedules.ts` and `domain/repeating-runner.ts`: this task does for a prompt what they do for a workflow. **Goal:** a job is claimed once per due time and becomes a turn in its chat.
**Size 2 h. Review: full** (it starts paid work with nobody there). Starts after 2 **and R3-15**. Beside 5. Paths are under `apps/server/src/`.

## Part A: new files

**1. `domain/repeating/store.ts`**, the only SQL on `score_repeating` and `score_fires`: create, patch, remove (`removed_at`, `enabled = 0`), `jobsOf(agentId)`, `getJob`, `moveJob(id, agentId)`, `asRepeatingJob(row): RepeatingJob`.
- Create and patch check: `parseSchedule` takes the text; `nextFire` gives a time; the agent's engine has `schedules` and the agent isn't removed; the chat exists and the agent is in it.
- At most 50 jobs per agent. A schedule that fires more often than every 5 minutes: refused, "Score repeats a job at most every 5 minutes." Hermes' own limit isn't known here **(unverified)**; old jobs aren't touched by this.
- A patch of schedule, time zone or "turned on" sets a new `anchor_at` and `next_run_at`; a patch of the text doesn't. Turning on never makes up for time that has passed.
- Moving to another agent keeps the id, the history and the next time; an agent with another engine loses a pinned model it can't use: refused with a sentence, not dropped silently.

**2. `domain/repeating/due.ts`**, pure: `dueJobs(rows, now): { id; dueAt; late: boolean; missed: number }[]`. Same rules and the same `GRACE_MS` as `dueFires`: a time found later than 90 s is `missed`, with how many, and never run late. Take over the loop of `dueFires` by exporting a shared function if that needs no change of behaviour (`recipe-schedules.ts` isn't yours: report the line); else write it here and prove by a property test that both agree.

**3. `domain/repeating/fire.ts`**
```ts
export function fireJob(sqlite, id: string, dueAt: string, now): { outcome: 'started' | 'waiting' | 'skipped' | 'failed'; reason: string | null; jobId: string | null; drafts }
```
In **one transaction**: the row in `score_fires` (`INSERT`; a conflict means somebody has it: stop), `next_run_at` moved on, then `takeCall` of task 2, then the outcome. So a crash leaves either nothing or everything, and no half-claimed state exists.
- `skipped`, "The last run hasn't finished.": the last fire still waits in "Next up", or a turn that follows from its opening message (`message_id`, never `job_id`: in a Direct chat that is all the talk there) is pending, active or waiting for a card. One job never has two turns at once.
- `failed` and why: agent removed, engine lacks `schedules`, no key or provider, the chat is archived. **Three failures in a row turn the job off** with `paused_reason`, and the reason shows in the list. Turning it on again is the person's.
- What passes by itself: `skipped` with its reason, and no failure of the job. The team or the agent is paused ("Paused from Score."), the agent isn't ready yet, the installation is held. Nothing piles up; a run that waited is dropped for the same reasons when its turn comes.
- "Run now": the same function with the current time as `dueAt` and `by_hand = 1`; it leaves the schedule alone and works for a job that is turned off.
- `at` (once): after its fire, or after it was missed, the job is turned off, not removed.

**4. `WorkKind` for `schedule`** (task 2): still wanted = not removed, turned on or `by_hand`, and nobody paused. A new text goes into a run that waits; a new schedule or turning it off drops it, unless it is `by_hand`.
**5. `settleFire(sqlite, fire, now)`** in `fire.ts`, called when nothing that follows from the fire's opening message runs or waits: a clean end changes nothing; a failure, a Stop or a restart stores `failed` with the run's own sentence. Then `closeWork` (task 2) for a group chat, in the same transaction. The three failures in a row are counted from these rows; a Stop by the person isn't a failure of the job and doesn't count.

## Part B: edits
1. `domain/repeating-runner.ts`: `tick` first does Score's due jobs, then recipe fires and Hermes outputs as today. One job's error never stops the others: caught, noted as `failed`, logged after redaction. `Pick<EnginePort, …>` stays small.
2. `domain/routine-targets.ts`: `repeatingJob` puts `by: 'hermes'`. Nothing else: targets are for Hermes' jobs only.

**Text the agent gets:** the prompt, then a line "This runs by itself: every Monday at 09:00. Nobody may be there to answer." So a Score agent uses `ask_person` or a card only when it has to; those wait an hour as always and the fire's result says so.

## Tests (`apps/server/test/domain/repeating/*.test.ts`)
- **Property:** random jobs, clocks that jump (sleep of the machine, two days off, time set back, both daylight changes in three zones), ticks at random times, crashes at every transaction border: each due time has one row; no time is run twice; none is run more than 90 s late; `next_run_at` always lies after the last row.
- **Property:** two runners tick at the same moment on one database: each due time starts once.
- **Property:** random edits between ticks: a job never fires for a time of its old schedule after the edit was stored.
- `at` in the past at create time: refused. 31 February in cron: "This schedule never comes."
- A chat deleted: the job goes on in the agent's Direct chat (`room_id` null); one with a spend cap is turned off with the reason, because a Direct chat can't carry it. An agent removed: off, with its reason.
- The queue: chat busy, `waiting`; the job turned off meanwhile: never starts.
- **No cap unless a person set one:** a job made without one runs with `spend_cap_usd` null, also with a model of unknown price, and isn't paused for it. With one: reached in a fire, the next fire starts fresh with its own. A cap for a Direct chat is refused: "A spending limit needs a group chat."
- Two fires in one group chat with nobody there: both run; the first one failed or stopped: the second still runs.
- Ordinary talk in the Direct chat, running or failed, while a fire is due: the fire isn't skipped for it and doesn't count its failure.
- All recipe schedule tests unchanged.
- Report: time of a tick with 500 jobs, none due.

## Invariants
`R5-3a`: a due time starts at most one turn, whatever crashes or runs twice (PROPERTY-TESTED, with R5-1c). `R5-3b`: no job is run late by itself (PROPERTY-TESTED). `R5-3c`: a job has at most one unfinished turn (PROPERTY-TESTED). `R5-3d`: a job that can't run says why where the person looks, and doesn't try for ever (PROPERTY-TESTED).

## Bugs that could come back
A schedule's label sent instead of its value (`fixed-bugs-4` #120); a fire claimed after its start, so a crash ran it twice (decision 183's rule: claim first); a pause that lets one more through (`fixed-bugs-1` #22, #24).

## Out of scope
Routes (6), Hermes' own jobs, seconds in schedules, "run what was missed".

**Done when** the clock property holds with crashes and two runners.

**Rules:** the block at the end of `RT.R5-0-overview.md`, word for word.
