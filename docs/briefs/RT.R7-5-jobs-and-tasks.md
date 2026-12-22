# RT.R7-5 - Copies of repeating jobs and tasks

Read `RT.R7-0-overview.md` first, then `RT.R5-3-repeating-jobs.md`, `RT.R5-4-tasks-store.md` and their code. **Goal:** `CopiedWork` of task 1: Hermes' jobs and tasks of one agent become Score's, off and quiet, so that nothing runs twice and nothing starts by itself.
**Size 1.5 h. Review: full** (paid work could run twice). Starts after 1. Beside 2 and 3. Paths are under `apps/server/src/domain/hermes-copy/`.

## Part A: new files
**1. `map-job.ts`**, pure: `mapJob(job: HermesJob, have): { result: 'copied' | 'changed' | 'left'; job?: NewRepeating; why: string | null }`

| Field in Hermes | In Score |
|---|---|
| name, prompt | the same; an empty prompt with only a script: `left`, "It runs a script, not the agent." |
| schedule and time zone | through `parseSchedule`; the zone of the job, else the profile's, else the computer's, **written out** and shown. A form Score doesn't take: `left`, with the form as text. More often than every 5 minutes: `left` |
| once, already past | `left`, "Its time has passed." |
| repeat with a number | the runs that are left, if Score's job can hold a number; else `changed`, "Runs until you turn it off." |
| model, provider | pinned if Score has it; else `changed`, "Uses the agent's model." |
| script, no agent, input from other jobs, tool sets, its own folder, delivery elsewhere, skills | not copied; each is named in `why`. A prompt that needs them is `changed`, not `copied` |

The next three due times are in the preview's text, in the person's time zone: this is how a wrong zone is noticed.

**2. `map-task.ts`**, pure: `mapTask(task: HermesTask): …`

| Status in Hermes | In Score |
|---|---|
| `todo`, `blocked`, `review` | the same word, the note kept, `wanted = 0` |
| `scheduled`, `triage` | `todo`. In Score `scheduled` means "parked by a pause", and without a hold nothing would ever release it; `triage` doesn't exist |
| `ready` | `todo`: in Score, `ready` starts by itself |
| `running` | a blocker, `hermes_task`: "This task is running in Hermes." |
| `done` (30 days) | `done` with its time |
| `archived` | `left` |

Title and text with keys removed (task 2 did that); more than 500 characters of title go to the text. Comments become activity with author and time, at most 200 per task. Links between tasks are kept when both ends come along; else named in the note: "Waited for “…” in Hermes." Only tasks **assigned to this agent**; those with nobody are shown on the last agent's move.

**3. `copied-work.ts`**: `CopiedWork`:
- `copy`: writes through R5's stores (`domain/repeating/store.ts`, `domain/score-tasks/store.ts`), **no SQL of its own on their tables**. Jobs: `enabled = 0`, `paused_reason` "Copied from Hermes. Turn it on when the old one is off there." Tasks: `origin = 'hermes'`, `origin_key = 'hermes:<board>:<id>'`; a second copy of the same task finds its row by the key: refreshed if nobody has touched it in Score (its `revision` is still the one noted in `taken`), else left alone.
- `undo` (way back): jobs turned off, tasks untouched; it returns the names for the message.
- If a store lacks something (a creation time, a list of activity), report the exact function: the lead adds it.

**4. Who shows the old ones?** After a move the lists must not show Hermes' job **and** Score's copy as if both were work. `hiddenHermesWork(sqlite): { jobs: Set<string>; tasks: Set<string> }` gives the ids whose copy is live; R5-6's merged lists leave them out (the lead adds the call in 7). An original that couldn't be copied stays visible with its mark. After a return, the originals show again.

## Tests (`apps/server/test/hermes-copy/jobs.test.ts`, `tasks.test.ts`)
- **Property:** random jobs: never `enabled`; the due times of a `copied` job equal those of a slow model of the old one's schedule for the next 60 days, changes of daylight saving included.
- **Property:** random tasks and links: no circle, no `ready`, no `running`, no `scheduled`, nothing `wanted`; every copy can be started and finished by a person; copied twice makes the same rows once; every field that isn't carried over is named.
- After a copy the runner's `tick` for 48 made-up hours starts **nothing**; turned on by a person: exactly at its times.
- **Property (once):** a job on in Hermes and its copy on in Score is reported by `GET /api/settings/hermes-left` as a warning, for random orders of turning on and off. Score can't stop Hermes' one; it can say it.
- Hidden ids: after a move, a return, a second move, and a copy that the person deleted.
- Schedules in every form that Hermes' source shows (the lead gives the list from `cron/jobs.py` before the start): interval, cron, once, with and without zone.
- Report: how many of the forms are copied, changed, left.

## Invariants
`R7-5a`: a copy starts nothing by itself (PROPERTY-TESTED). `R7-5b`: a task is copied at most once (PROVEN (database): `origin_key` is unique). `R7-5c`: a copied job is due when the old one was (PROPERTY-TESTED against the model of its schedule). "Never due in both" can't be proven, because Hermes is the person's to switch: **COUNTEREXAMPLE (OPEN)**, with the warning as its answer.

## Bugs that could come back
Plans started twice (`fixed-bugs-1` #41); a routine that started although work was held (`fixed-bugs-3` #96); a schedule in the wrong zone (R5-1's rows on `parseSchedule`).

## Out of scope
Pausing jobs in Hermes, outputs of old runs (they are in the chats already), boards that belong to no agent in Score.

**Done when** 48 made-up hours after a copy start nothing, and both properties hold.

**Rules:** the block at the end of `RT.R7-0-overview.md`, word for word.
