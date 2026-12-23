# RT.U3-5 - Fresh data: jobs, and tools of agents

Read `RT.U3-0-overview.md` first, then `domain/repeating/` and `RT.R5-2`, `RT.R5-3`. **Goal:** an app shows new data because an agent brought it, on time or on opening, and nothing runs that the person didn't choose.
**Size 2 h. Review: full** (starts paid work alone). Starts after 3 (and U2-3 merged, same files). Beside 6 and 7. Paths are under `apps/server/src/`.

## Part A: new files

**1. `mcp/handlers/apps.ts`**

| Tool | Writes | Does |
|---|---|---|
| `apps.list` | no | the apps, with name and version |
| `apps.read` | no | the text of the version, the data, the guide of task 4 |
| `apps.set_data` | yes | JSON, at most 1 MB; replaces the data whole |
| `apps.new_version` | yes | HTML, at most 2 MB; `waiting` until a person accepts it |

- `set_data` and `new_version` name the version they were made for. Another one runs by now: `set_data` still goes in, `new_version` is refused, "Read the app again."
- Rights: the agent that made the app, and the one that does its refresh. Others may read (question 1 of the overview covers versions). The same two switches as the other tools; no card.

**2. `apps/refresh.ts`**: what "Keeping it fresh" means:

| Choice | Is |
|---|---|
| Never | nothing |
| Every Monday 08:00, every day 07:00, or another time | a repeating job of R5 in the app's chat. Its text: "Renew the data of the app 'cost dashboard' (`<id>`) with apps.set_data. What it shows: …" |
| A workflow with a schedule | an existing recipe schedule; the person picks it. Its agent uses the same tool |
| When I open it | one turn, started by a **person's** opening, at most every 15 minutes; the old data stays on the screen until then |

- The job is an ordinary one: it stands in Workflows › Scheduled, can be paused there, and has R5's rules for missed times, three failures and pauses. Deleting the app turns it off in the same transaction; removing the job sets the app to "Never" with a sentence.
- `on_open`: the claim is one row change ("`refresh_started_at` older than 15 minutes"), so two windows start one turn. The grid's small pictures, a reload by the stream or an agent's reading never start one.
- The app shows when its data is from, and "The last refresh failed: …" from the run's own sentence.

## Part B: edits
`mcp/handlers/{index,types,rights}.ts`; `runtimes/score/tools/own-tools.ts` (`OFFERED`, `AUTHORS`).

## Tests (`apps/server/test/apps/refresh*.test.ts`, `test/mcp/apps-tools.test.ts`)
- **Property:** random openings in many windows, ticks, failures, clocks that jump: at most one refresh of an app runs at once, and `on_open` starts at most one in 15 minutes.
- **Exhaustive:** four tools, both switches, maker, refresher and stranger, both ways in.
- Data that isn't JSON, is too big or has `</script>` in it: stored as data, and it never becomes part of the page's text.
- App deleted while its job runs: the turn ends, `set_data` says "This app was deleted."
- Team paused: nothing starts, and the app says so.

## Invariants
`U3-5a`: data never changes a page's code (PROVEN (types): two columns, one of them never rendered as HTML by Score). `U3-5b`: only a schedule or a person's opening starts a refresh (PROPERTY-TESTED). `U3-5c`: no job of a deleted app starts (PROPERTY-TESTED).

## Bugs that could come back
A tick went on starting jobs after a hold (NEW JOIN-5); a memory written by way of a task (NEW JOIN-3): a refresh turn has no more rights than any turn of its agent.

## Out of scope
Fetching by Score itself without an agent; data from another app.

**Done when** a scripted agent renews a dashboard by a job and by opening, and the open page shows it without a reload.

**Rules:** the block at the end of `RT.U3-0-overview.md`, word for word.
