# RT.R3-13 - Changing an agent between Codex and Score

Read `RT.R3-0-overview.md` first, then RT-runtime 2.3. **Goal:** the same agent, with its chats and rooms, on another engine, by one value: `agent_profiles.engine`.
**Review: full** (stored data, rights). Starts after 7, 11 and R2-8. It holds nobody up. Paths are under `apps/server/src/`.

## Part A: new files

**1. `domain/engine-change/preview.ts`**, reading only:
```ts
export interface EngineChangePreview {
  from: 'score' | 'codex'; to: 'score' | 'codex'
  blockers: { kind: 'room' | 'lead' | 'schedule' | 'workflow' | 'run'; id: string; label: string }[]
  instructions: { text: string; bytes: number; limit: number } | null // to Codex: the one text it would get
}
export function previewEngineChange(sqlite, agentId, to): EngineChangePreview
```
A blocker is anything the new engine can't do, by `ENGINE_CAPABILITIES`, never by an engine's name:

| Kind | Blocks when |
|---|---|
| `run` | a turn is pending or active, a card or question is open, a step of an orchestration isn't finished, or a sandbox isn't confirmed gone |
| `lead` | it leads an open orchestration or is a room's lead, and the new engine has no `lead` (Codex) |
| `room` | it is in a room and the new engine has no `rooms` |
| `workflow` | a saved workflow gives it a step or the planning, and the new engine can't do it, or an approved policy names its settings |
| `schedule` | a trigger or schedule names it and the new engine has no `schedules` |

Labels are the names a person knows ("Release notes"), at most 50 blockers and "and 12 more". An unknown kind of reference must not pass quietly: a static test lists every table column that holds an agent's id, with "checked", "moves along" or "history only" for each; a new column fails the test.

**2. `domain/engine-change/apply.ts`**: `changeEngine(sqlite, { agentId, to, model? }, now): { drafts: DomainEventDraft[]; changed: EngineChanged }`, one transaction, in which the blockers are **read again**:

| | Codex to Score | Score to Codex |
|---|---|---|
| Profile | written or brought up to date: name, role, instructions, workspace, glyph; provider and model from the request; sandbox `docker`, network **off** | `engine = 'codex'`, the rest stays for the way back |
| `coding_agents` row | not touched | made or updated: name, role, workspace, one text of Persona, then Instructions. Access level: an existing row keeps its own, a new one gets `read-only` |
| Sessions | the Codex session of each chat is forgotten | the Score transcript stays, marked as before the change |
| Always | an outside Hermes session that a room continues ends; `endGrants`; the first turn in each chat gets a recap | the same |

- **Rights never grow by a change.** Network off, sandbox `docker`, no grants, MCP ticks don't carry over; coming back, the old network and `local` choice are **not** restored. The answer lists what was reset (`EngineChanged.reset`, contract section 24).
- Coming back to Score: name, role, workspace and instructions are those of the profile, unless they were changed on the Codex side after the change; then the newer value wins. **The older one isn't kept:** 0116 holds only the current text of each section. The answer names each field and the side it came from (`EngineChanged.taken`).
- Instructions too long for Codex: refused with the numbers; nothing is cut.
- Workspace: `checkRoot` for the new engine's rules; not allowed: refused with its sentence.
- The recap is made as for imported rooms today (`domain/routing-dispatch.ts:157-167`): a flag on the chat, used once by the first turn that is admitted, and not used up by a turn that never started. It is text from the chat, with the chat's redaction.
- An old run keeps its engine: Stop, decisions and answers go by `runs.runtime` (13 #3).

**3. `http/agent-engine.ts`**: `GET /api/agents/:id/engine?to=codex` (preview), `PUT /api/agents/:id/engine`. Paired browser, idempotency key, the security password when the target can do more with the machine than before (to Codex, always). Task 15 registers it.
Answers: `EngineChanged`; 409 `engine_change_blocked` with the blockers, "This agent still has work that the new engine can't do."; 409 `agent_busy` "This agent is working. Try again when it is done."; 422 for a missing model; a Hermes agent: 422 "An agent that runs on Hermes can't be changed yet."

**4. A migration of this task's own**, with the next free number, given by the lead at the start: one small table with the point of the last change per chat. Proposed: `engine_changes(room_id, agent_id, after_message_id, from_engine, to_engine, changed_at)`, key (room, agent), a reference to `rooms` with an index for deletes, and no other column. The lead checks it against the schema of that day; its rehearsal is a used database before and after. `domain/room-delete.ts` (task 7's file) must delete its rows: report the line.

## Part B: edits
None in a file of another task. If `engineOf` readers keep an answer for longer than a call, report it: a kept answer after a change is a bug to fix at its place (row 35 of `v2-runtime.md` asks to settle this now: rewind and compaction follow the **agent's** engine; after a change they would meet a session of the other engine). Here: rewind behind the change is refused, "This part of the chat was written on another engine.", with the point of the change from the table of part A, 4.

## Tests (`apps/server/test/engines/engine-change*.test.ts`)
- **Property:** random teams, rooms, runs, triggers and workflows, then random changes back and forth with turns in between: always one engine per agent; every chat, room, job and message as before; the next turn goes to the new engine; Stop on an old run goes to the old one; no old grant matches.
- **Property:** a change and a new turn at the same moment, in both orders: the turn runs whole on one engine, or the change is refused.
- **Property (rights):** after any chain of changes the agent's network, sandbox and access level are never wider than what a person last set for the engine it is on.
- Each blocker kind alone, and gone between preview and change, and new between them.
- A crash before and after the commit. The change sent twice with one key.
- The recap appears once per chat, also after a restart, and not in a chat without earlier messages.
- Hidden references: the static test over the schema, all migrations included.
- Extend `stored-engines.property.test.ts` and `reused-ids.property.test.ts` with changes; weaken nothing.

## Invariants
13 #3 and #27, extended by real changes (PROPERTY-TESTED). `R3-13a`: a change never widens what an agent may do (PROPERTY-TESTED). `R3-13b`: every stored reference to an agent is known to the preview (PROVEN (static check)). `R3-13c`: a chat never sends one engine's session to another (PROPERTY-TESTED). Row 35 of `v2-runtime.md` is settled.

## Bugs that could come back
Ids reused across engines (`reused-ids.property.test.ts`); a dispatcher asking the guarded port forever (`routing-dispatch.ts:338-355`, `docs/bugs/v2.md` row 32); screens that ask the wrong engine (row 36); an approved policy kept after its text changed (`coding-policy` tests).

## Out of scope
Hermes agents (R7), a change while work is running, moving transcripts between engines, the screen (16).

**Done when** the random changes keep every chat and never leave an agent with more rights.

**Rules:** the block at the end of `RT.R3-0-overview.md`, word for word.
