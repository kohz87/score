# RT.U2 to RT.U4 - The order: Boards, Apps, Code

**In one line:** the proof for Apps now; then Boards; Apps right behind it; Code last, after RT.R6-6.

## Hours
"Size" is the usual measure of these briefs. RT.R5 is the comparison: its critical path was put at about 9 h and took 4 h 05 min from the first merge to the last (merges 04:41 to 08:46 on 23 December, beside RT.R4). "Expected" uses the same share, a bit under a half. It isn't a promise: waiting for an owner's answer, a usage limit or a full machine isn't in it.

| Part | Tasks | Size, all | Size, critical path | Expected, start to end |
|---|---|---|---|---|
| U2 Boards | 6 | 10 h | 6.5 h | about 3 h |
| U3 Apps | 8 | 14.5 h | 9 h | about 4 h |
| U4 Code | 9 | 20 h | 8.5 h | 4 to 5 h |
| All, overlapping as below | 23 | 44.5 h | about 20 h | 9 to 10 h |

## Steps
| Step | Runs side by side | Waits for |
|---|---|---|
| 0 | **U3-1 proof** (lead), its review | nothing: start now |
| 1 | U2-1, then U3-2 (lead, one after the other: contract, `stream.ts`, a migration each) | RT.R6-1 merged; U3-2 also for a passed proof |
| 2 | U2-2, U2-4, U3-3, U3-4 | step 1 |
| 3 | U2-3, U2-5, U3-6, U3-7 | their stores |
| 4 | U2-6 (join of Boards); then U3-5 (same handler files as U2-3) | step 3 |
| 5 | U4-1 (lead), then U4-2, U4-3, U4-4, U4-6; meanwhile U3-8 (join of Apps) | **RT.R6-6 merged** |
| 6 | U4-5 (lead), U4-7, U4-8 | step 5 |
| 7 | U4-9 (join of Code) | step 6 and U3-8 |

At most four coders at once, and only while `node scripts/capacity.mjs` allows it (CLAUDE.md, rule 3). The full check has the machine to itself. One review per batch: Boards 1, Apps 2, Code 3. **The lead is the narrow place:** 8 of 23 tasks, never two at once.
**If the proof fails:** Boards and Code go on; Apps stops with the owner. **If R6 takes longer:** U4-2, U4-6 and U4-7 only need U4-1's contract, which can be merged by itself.

## What each needs of the running tasks
| Running | U2 | U3 | U4 |
|---|---|---|---|
| **RT.R6-1** (migration 0129, rebuilds `approvals`) | its number | its number | its number; U4 leaves `approvals` alone |
| **RT.R6-3 to 6-9** | nothing | nothing; an app is never a page of the desk's browser | R6-6 first: tool types and Needs you. R6-9 and U4-8 both add protected surfaces: the later one joins |
| **RT.R7-8** (fake mode to `src/fake/`) | the sample of U2-6 goes where fake mode is that day | the same, U3-8 | the same, U4-9 |
| **RT.R7-9** (server tests off the fake port) | new tests use none of the Hermes fake from the start | the same | the same |
| **RT.R7-10** (web without Hermes) | nothing | nothing | shares `routes/team/Workspace*`: U4-7 before it, or after it, never beside it |
| **RT.R7-11, 12** (routes, engine) | `app-routes-*.ts` at the joins | the same | the same |
| **RT.R7-13** (release) | the joins land before it or wait for the next release | the same | the same |
| **RT.M** (moving a 3.x home) | new tables, empty after a move | the same | the same; `score_sandboxes` is rebuilt, so the move test runs once more |

Migrations are forward only, and the lead gives the number at merge time: Boards, Apps, Code, one each. A 3.x home gets all of them after v2's own.

## Files more than one part edits
Only the lead's tasks touch these, and one part after the other: `App.tsx`, `bold-links.ts`, `rail-items.ts`, `RailIcon.tsx`, `bold-shell-model.ts`, `packages/contract/src/{stream,index}.ts`, `docs/API-CONTRACT.md`, `start-server*.ts`, `app-routes-collaboration.ts`. Two exceptions, by coders, in this order: `mcp/handlers/*` and `own-tools.ts` (U2-3, then U3-5); `protected-surfaces.ts` and `protected.css` (U3-7, then U4-8).

## Risks, the largest first
1. **Push** (U4-5): the first time work of agents meets the person's Git sign-in. Clean copy, exact commits, a card each time, a review of its own.
2. **Scripts in apps** (U3-1): shown only for Chromium and for the ways we know. DNS prefetch and preconnect aren't shown yet. The test runs again with every new browser.
3. **The box is needed for Git** in Code: no Docker, no Git there; and each act may take a second (unverified).
4. **Money** (U3-6): apps can ask by themselves. Off at first, and the limit is taken before the call.
5. **Three rail items at once** make the rail longer on a small screen: checked at each join.

## All questions for the owner
They stand in the three overviews with their defaults: Boards 2, Apps 4, Code 4. Work goes on with the defaults (owner, 2026-10-08) but for one thing: **no push to a real remote before the owner names a test repository.**
