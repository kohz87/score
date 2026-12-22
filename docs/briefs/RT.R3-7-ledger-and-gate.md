# RT.R3-7 - The gate on the ledger: ask, wait, read again, start

Read `RT.R3-0-overview.md` first, then RT-runtime 7.1, 7.2, 8.3. **Goal:** the only way to a tool. It reads the settings, asks task 2, puts a card into today's approvals when needed, and starts a tool only on a committed decision.
**Written by the lead. Review: full** (approvals). Starts after 1, 2 and R2-5; 3 may still be a stub that answers `match`. Paths are under `apps/server/src/`.

## Part A: new files, in `runtimes/score/`

**1. `gate.ts`**: the only file that imports `allow`.
```ts
export type GateAnswer = { do: 'run'; allowed: Allowed } | { do: 'refused'; text: string } | { do: 'stopped' }
export interface Gate {
  ask(call: AskedCall, run: { agentId: string; sessionId: string; jobId: string; place: Place; table: NameTable }, signal: AbortSignal): Promise<GateAnswer>
  allowRulesRead(run): Allowed                        // task 5: one fixed read of AGENTS.md
  answered(req: { approvalId: string; runId: string | null; requestId: string; choice }): 'applied' | 'not_pending' // the engine's deliverDecision
  ended(requestId: string, state: 'ok' | 'error' | 'unknown'): void
  waiting(runId: string): boolean
  close(runId: string): void
}
```
`ask`, in this order:
1. `checkCall` with `run.table`, the names of the request this call answers; facts from `gate-facts.ts`, read now, never kept from an earlier call; `decide`. Any throw on the way is a refusal: "Score couldn't check this call, so it didn't run it."
2. `run`: go to 7. `block`, `error`: refused with the text.
3. `ask`: one `ingest.submit`: `insertScoreApproval` (below), run `waiting_for_approval`, `approval.requested` and `run.updated`. Only when that commit resolved is the call registered as waiting: `requestId` to digest and a wake function.
4. Wait for: `approval.updated` for this row, the gate's own timer at `expires_at`, or the signal. **A wake decides nothing; it only means "look".** On the timer: close the row as expired in one `ingest.submit`, then look. A row decided in that same moment wins if it committed first.
5. **Look:** read the row again from the database. Go on only when: origin `score-agent`; same run, request id; `status = 'approved'`; `decision_choice` `once` or `session`; `decision_by = 'you'`; no `closed_reason`; the delivery `applied`; the stored digest equals the digest computed **now** from the call that is about to run; the run is open; and `decide` with fresh facts isn't `block` or `error` (a Never rule added while waiting still counts). Else: "The person didn't allow this." Expired: "Nobody answered within an hour, so this wasn't allowed." A row still pending: wait on.
6. **Take a place again** when the call waited: `resume(runId, signal)`, handed in by task 9. It can take a while, so nothing seen before it counts any more:
7. **Start:** one `db.durableTx`, which **repeats every check of step 5 inside itself** (for a call without a card: open run, same digest, `decide` with fresh facts still says run): the run is open and not stopped (`UPDATE … WHERE status` in the live states, one row changed), insert the row in `score_tool_runs`, and for `session` the row in `score_grants`. A refusal by the database (a used approval, a second start) is a refusal, never a retry. Then `allow(…)`, with the run and agent id. `gate.ts` only ever **calls** `allow`: the static test refuses an export of it and handing it on.
   The transaction syncs the log, so the decision that came before it is on disk too.

`answered` says `applied` only when a call waits in this process for exactly this request, and the row's digest equals the one registered; else `not_pending`. After a restart nobody waits, so an old decision can't start anything.

**2. `gate-facts.ts`**: `readFacts(sqlite, …)`: `readBaseline` and `readOverrides` (`domain/team-rules.ts`), `checkCommand` (3), live grants, the MCP level and the agent's tick (0120), the rights to own tools (10). Missing rows are null, never a default that allows.

**3. `grants.ts`**: `liveGrants(sqlite, agentId, sessionId)`, and `endGrants(sqlite, where, at)` for: the job closes, the agent's sandbox, network, workspace or engine changes, the agent is removed, an agent loses an MCP server. A changed address or tool needs no ending: the key holds both, and `score_grants` keeps only its hash, so nothing could be found by tool. Rewind calls it in R4; the function takes the point already. A grant is only looked up through `grantKey`, which holds the place, so a forgotten `endGrants` still can't match a changed place.

## Part B: edits
1. `domain/approval-store.ts`: `target_kind` has `score_tool` since the fixes of task 1 and gains **`kanban_grant`** (the database allows it and the schema doesn't, so one such row would make every read of it throw; nothing writes one today); `routeFeature` gives `score-agents`; `actionable` gets the branch of 7.1 (run live, `runtime = 'score'`, same agent, and no fall-through to the producer check); `approvalView` already gives `sandbox`, `grant` and `expiresAt` from the row (`place`, `grant_text`), never from the agent's settings of now. A `score_tool` row can never be made actionable by a producer.
2. `domain/approval-writes.ts`: `insertScoreApproval`, which **throws** when `redactBounded` would change what `shownCompletely` passed; choices exactly `once`, `session`, `deny`; `place` as `{ kind: place.sandbox, network, folder }` and `grant_text` from `cardText`, both required by the database. `recordChoice` already does nothing for this origin: only `finishDelivery` stores the person's answer.
3. `domain/approval-outbox.ts`: at most 10 lines. (`finishDelivery` already calls an answer to a closed row `not_pending`.) A `score_tool` row found `delivering` at start becomes `not_pending`, not `intent`: its gate is gone. Everything else goes through `engineOfRun` as today.
4. `domain/approval-runs.ts`: `closeRunApprovals` and `expireApprovals` cover the new origin.
5. `http/approvals.ts`: `score_tool` uses route `port`. A choice that isn't in the row's `choices` stays 422.
6. `http/rules.ts` (347 lines; split first if it would pass 450): a rule is **stored first**, then pushed to Hermes agents only. A push that fails is said as today (the agent differs, "Apply again"); the answer never claims that Hermes has a rule it refused. `view`, `applyBaseline`, PATCH and DELETE of a permission don't call the port for another engine. A Score agent's page shows the same rows from Score's own store, without "drifted". Saying "`smart` works like `manual` for Score agents" is a field of the answer, not a text in the web only.
7. `domain/room-delete.ts`, `domain/orchestration/prune.ts`: delete `score_tool_runs`, `score_sandboxes` that are gone, `score_grants`, then approvals, before runs, sessions and jobs. While a sandbox isn't known to be gone its row must stay: pruning skips that run until later, and deleting the chat answers 409 "A command of this chat is still being stopped. Try again in a minute."

## Tests (`apps/server/test/score/gate*.test.ts`)
- **Property (13 #9), the important one:** random interleavings of decision, second decision, expiry, Stop, run end, rule change, setting change, delivery retried, a changed argument, a crash with a new process on the same database. A fake tool records its starts. Every start has a row in `score_tool_runs` and, where the table says ask, an approved row by `you` with the same digest; no request starts twice; one "once" starts one tool; nothing starts after deny, expiry or Stop.
- Take each condition of step 5 away, one at a time: a named test fails for each. A condition no test needs isn't proven.
- The outbox says `applied`, and the process dies before step 7: after the restart nothing runs. It dies after step 7: the tool is `unknown`.
- With Hermes missing, incompatible or `score-runs` disabled, a Score approval can be answered; and a Hermes approval behaves exactly as before (all tests of `approvals-*.test.ts` unchanged).
- Rules: a Score agent and Hermes down: a Never rule is stored and holds at once. The Hermes calls are the same as before, in the same order, for a team of Hermes agents.
- `session`: covers the second call with the same key, and none in another chat, folder or network setting, or after the job closed.
- 13 #33: a room with a finished Score step, a card, a grant and a sandbox row can be deleted; an old orchestration too.
- Report the time from a decision to the start, and of a call that needs no card.

## Invariants
13 #9 (PROPERTY-TESTED), 13 #33, grants part (PROPERTY-TESTED). `R3-7a`: a wake never decides (PROPERTY-TESTED, by random false wakes). `R3-7b`: a setting made stricter while a card waits holds for that card (PROPERTY-TESTED). `R3-7c`: a Hermes that is down or incompatible can't block or answer a Score agent's approval (PROPERTY-TESTED). It closes rows 58 and 59 of `v2-runtime.md`, and rows 60 and 61 for this origin.

## Bugs that could come back
A crashed action run again, or an old answer replayed for another request (`fixed-bugs-1` #10, #11); a pending approval that isn't shown (#32, #37, #59); approvals offered to a producer that can't take them (#4, #9); a reset that leaves approvals answerable (`fixed-bugs-3` #95, #98); Hermes' own approval format (`fixed-bugs-5` #33). Their tests stay as they are.

## Out of scope
The loop, runners, screens, "always" on a card, a guardian that judges for `smart`.

**Done when** the interleaving test holds and no Hermes approval test changed.

**Rules:** the block at the end of `RT.R3-0-overview.md`, word for word.
