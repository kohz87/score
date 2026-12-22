# RT.R4-2 - Rewind: back to just before a message

Read `RT.R4-0-overview.md` first, then RT-runtime 8.3 and `http/rooms/rewind-routes.ts`. **Goal:** `rewindSession` for Score agents. The route, its plan, its holds and its versions stay as they are.
**Size 1.5 h. Review: full** (stored data). Starts after 1. Beside 5 and 6. Paths are under `apps/server/src/`.

## Part A: one new file, `runtimes/score/rewind.ts`
```ts
export interface RewindAsk { agentId: string; sessionId: string; turns: number; sinceMs: number; dryRun?: boolean }
export function rewindScoreSession(sqlite: DatabaseSync, ask: RewindAsk, now: string): RewindSessionResult // in the caller's transaction
```
`RewindSessionResult` is the engine's type of today (`ready`, `rewound`, `skipped`). Steps:
1. **No session row:** `skipped`, `no_session`.
2. **Which turns.** Take the session's turns that aren't rewound and join `message_runs` by turn id. A turn _counts_ when the chat counts it: `state` is `completed` or `failed`, `run_id` is set, `rewound_at` is null, and its time is at or after `sinceMs`, with the time taken as `rewindScope` takes it (the reply's `created_at`, else the row's). Reuse the SQL condition by exporting nothing new: write it once here and prove by a property test that both agree.
3. **Check.** The number of counting turns must equal `turns`; else `skipped`, `turn_count_mismatch`, and nothing is changed. A turn that never reached the engine has no run and isn't counted by the chat either.
4. `dryRun`: answer `ready` here.
5. **Mark.** `rewound_at = now` on every entry with `seq` at or above the first entry of the oldest counting turn: stopped and interrupted turns behind it included, tool results and later summaries too. Entries before it aren't touched.
6. **Grants.** `endGrants` (R3-7) for this session from that point: a "for this session" given in an undone turn is gone. One given before stays.
7. `rewound { turnsUndone: turns, rewoundCount: <entries marked> }`.

A summary (`role = 'summary'`) with a `seq` at or above the point is marked as well, so the entries it covered are live again: nothing else is needed for "a rewind across a summary brings the old text back". A summary before the point stays; its `covers_to` lies before it by the database's own CHECK.

**Memory and files don't go back.** A note written in an undone turn stays, and so do changed files and posts in other rooms. The route's dialog already says that a rewind changes only the conversation; report its exact words, and if they promise more, the new words go to task 10.

## Part B: edits
None. Task 9 wires `rewindSession` of `engine.ts` to this function through `ingest.submit`, with the source `score:<agentId>`; this brief delivers the function and its tests. A run that is active is refused by the route's `blocked` and again by the engine: 9 checks `admitting` and `active` before it submits.

## Tests (`apps/server/test/score/rewind*.test.ts`)
- **Property (13 #21):** random sessions: turns that end completed, failed, stopped or interrupted, with tools, some rewound before, summaries at random places. Rewind to a random message, then play one more turn. The request the provider gets equals the request of a second database in which the undone turns never happened. Texts equal, order equal, no tool result without its call.
- **Property:** the count here equals the count of `rewindScope` for the same database, for every message a person may choose.
- Two rewinds in a row; the same rewind twice (the second is `turn_count_mismatch` with 0 turns, never a deeper cut); a rewind to the very first message; a session with two agents, only one marked.
- A turn whose reply started after a retry: its time is the reply's, not the first message's.
- Mismatch: remove one `message_runs` row by hand: nothing is marked, the reason is `turn_count_mismatch`.
- Grants: one before and one after the point; the second no longer lets a tool run, the first does.
- Job mode and room mode sessions (`sessionFor`): only the job's own session is marked.
- A crash between the engine's commit and the route's `markRunsRewound`: the retry gets `turn_count_mismatch`. **This is a real gap** of the route with any engine that commits alone. Fix it here without touching the route: when the count here is 0 and the newest rewound block of this session holds exactly `turns` counting turns at or after `sinceMs`, answer `rewound` again with the same numbers. Show the test failing without that rule, then add a row for `docs/bugs/v2.md`.
- Report the time for a session of 5,000 entries.

## Invariants
13 #21 (PROPERTY-TESTED). `R4-2a`: a rewind changes only `rewound_at` and grants: every other column of every row stays (PROPERTY-TESTED). `R4-2b`: the chat and the transcript count the same turns, or nothing happens (PROPERTY-TESTED). `R4-2c`: a rewind that is sent again after a crash never goes further back (PROPERTY-TESTED).

## Bugs that could come back
Rewind counted turns that never reached the agent (`fixed-bugs-2` #6); a different counting rule on the two sides (#16); summary rows counted as undone turns (#22); the room not held during a rewind (#9); a message accepted while a rewind started (#48); a finished rewind reported as failed (#10).

## Out of scope
The route, the dialog, going forward again (Score has versions for that), undoing files, helpers' sessions (they live inside a turn; task 7 marks nothing, because the parent's entries hold only their answer).

**Done when** the big property holds with summaries at random places.

**Rules:** the block at the end of `RT.R4-0-overview.md`, word for word.
