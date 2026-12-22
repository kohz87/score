# RT.R7-4 - The move, and the way back

Read `RT.R7-0-overview.md` first, then `RT.R3-13-engine-change.md` and its code (`domain/engine-change/`). **Goal:** one transaction makes a Hermes agent a Score or Codex agent; another one takes it back, and says what that means.
**Size 2 h. Review: full** (rights, stored data). Starts after 3. Beside 5 and 6. Paths are under `apps/server/src/domain/`.

## Part A: new files
**1. `hermes-copy/apply.ts`**: `moveFromHermes(deps, agentId, request: HermesCopyRequest, now): Promise<{ drafts; changed: EngineChanged }>`
1. Reads everything again through the source (outside the transaction) and makes the plan again. Another digest: 409 `copy_changed`. Nothing of the browser's text is used, only its ticks.
2. One transaction (`BEGIN IMMEDIATE`), in which blockers and "is it working?" are read **again** from Score's database:
   - the profile: made, or brought up to date when a row that went back (`engine = 'hermes'`) exists; texts of the plan as new revisions (0116 keeps no author and only the current text; `imported_from` names the move), but not those in `keep`; provider and model from the request, checked as at "Add agent"; workspace = the folder it has in Score, through `checkRoot`; a refused folder means a new private one, named in the answer;
   - ticked notes by `addNote`, skills with their ticks for this agent only, jobs and tasks through `CopiedWork` (5);
   - what R3-13's `changeEngine` always does: `endGrants`, the recap flag, the row in `engine_changes`, forgotten sessions, an outside session that a room continues ends;
   - the row in `hermes_copies` with the digests and the ids of what was made; events for the web.
3. After the commit: nothing. **No call to Hermes, before or after.**

To Codex: the same with R3-13's Codex column: one text, access `read-only`, the password.

**2. `hermes-copy/back.ts`**: `returnToHermes(sqlite, work: CopiedWork, agentId, now)`; allowed only with an open row in `hermes_copies`:
- blockers as for each change of engine; `engine = 'hermes'`; the profile, texts, notes and skills **stay stored**, unseen, so that a second move can offer them;
- jobs made by the move: turned off. Jobs and tasks made later in Score: they stay Score's and go on (R5 runs them for Hermes agents too);
- grants end; network off; the recap; `returned_at` is set;
- the answer lists: what Hermes doesn't know (number of turns since), the commands to turn jobs and gateway on again (as text), and texts changed in Score since the move (`updated_at` after `moved_at`), with "Hermes still has the old one".

**3. `hermes-copy/leave.ts`**: `leaveInHermes(sqlite, agentId, now)` and `takeBackIn(sqlite, agentId, now)`, for an agent that doesn't move. They write **only in Score and get no port**, so they can't call Hermes.
- Blockers as R3-13's, for an engine that can do nothing; then the row in `hermes_left`. The agent is in no list, room or picker, takes no turn ("This agent was left in Hermes.") and its chats, runs and costs stay, as for a removed agent. A poll of Hermes doesn't bring it back.
- **"Remove agent" is not used for this:** it runs `export, delete_profile, purge_identity, retire` (`domain/profiles-support.ts`), and the export leaves out the sign-ins and "is not a full undo" (SETUP). The profile, its jobs and its gateway go on in Hermes; the answer says so.
- **An agent that has moved and is removed in Score later** gets the same row in the removal's transaction (`domain/score-agents/lifecycle.ts`). Without it the id would count as Hermes' again, the agent would come back into the list, and a second "Remove agent" would delete the profile.

**A second move:** the plan starts from Hermes again. Where a text in Score was changed after the first move, the preview has both and the person picks (`keep`). The default is Hermes' text: it is the one that was in use last.

## Part B: edits, `engine-change/{preview,apply}.ts`
- Take the parts that all changes share out as functions, if they aren't yet, first and by themselves (a pure move). Then use them. **No copy of `endGrants`, the recap or the reference check.**
- The refusal "An agent that runs on Hermes can't be changed yet." goes; without a preview and digest a `PUT …/engine` from `hermes` is refused with "Look at what would be copied first."
- A plain change between Score and Codex of a moved agent leaves the open row alone: "Back to Hermes" is still there.

## Tests (`apps/server/test/hermes-copy/*.test.ts`, the made-up source)
- **Property:** random teams, chats, work and finds; random moves, returns, changes to Codex and turns in between: every chat, message, run and job as before; one engine at any time; the next turn goes to the new engine; Stop on an old run goes to Hermes' port; no note, skill, job or task doubled after any chain.
- **Property (rights):** R3-13a's test with `hermes` in the chain.
- **Property (crash):** an error thrown at each statement of the transaction: nothing of the move is there.
- A move and a new turn at the same moment, both orders. Two moves from two tabs. The same request twice with one key.
- Hermes changes between preview and move: a text, a job turned on, a note added.
- **No writes:** the source and a port whose every writing member throws: moves and returns work. Leaving and taking back: with a port whose **every** member throws.
- **Property:** random moves, returns, leaves, removals and polls of a Hermes that still has every profile: a left or removed agent never comes back by itself, and `delete_profile` is never reached.
- The profile named `default`; an id also held by a removed Codex agent; an agent that leads a room, to Codex (blocked) and to Score.
- Extend `stored-engines`, `reused-ids` and `hermes-guard` property tests; weaken nothing.
- Report: time of a move with 60 notes, 20 skills and 20 jobs.

## Invariants
`R7-4a`: a move is whole or not there (PROPERTY-TESTED). `R7-4b`: neither direction writes to Hermes (PROVEN (types) for the source and for leaving; PROPERTY-TESTED for the port). `R7-4c`: moving there and back keeps every record of Score (PROPERTY-TESTED). `R7-4d`: what is made is what was shown, or nothing (PROPERTY-TESTED). `R7-4e`: no way of taking an agent out of Score's team in R7 deletes its Hermes profile (PROPERTY-TESTED).

## Bugs that could come back
A stale tag that was accepted (`fixed-bugs-3` #7: here the digest); a reset that left work alive (`fixed-bugs-3` #95, #98); an action done twice after a crash (`fixed-bugs-1` #10); a session of one engine sent to another (R3-13c).

## Out of scope
How jobs and tasks are translated (5), the dialog (6), changing or deleting anything in Hermes.

**Done when** random chains of moves keep every record and never add a right.

**Rules:** the block at the end of `RT.R7-0-overview.md`, word for word.
