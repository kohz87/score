# RT.R4-8 and RT.R4-9: lines for the lead

What the two builds couldn't write themselves: the code map, the ledgers, the static checks, and the live check. Copy, then delete this file.

## `docs/CODEMAP.md`
Changed: in the line of `apps/server/src/runtimes/score/sub-agents/` add `` `limits.ts` (how many may work, and their cards)``; the line of `team-tools.ts` becomes "joins hand-offs, leading, memory, skills and the right to helpers". New:
```
- `apps/server/src/runtimes/score/session-calls.ts` — what a person does with a whole session: rewind, Compact, the meter.
- `apps/server/test/score/sub-agent-limits.test.ts`, `sub-agent-limits.property.test.ts` — the limits, cards and counts of helpers.
- `apps/server/test/score/r4-join.test.ts` — RT.R4 through the routes of a whole server in fake mode; `join-chats.property.test.ts` — chats with summaries and rewinds against a chat that never had them, and a crash; `join-offered.property.test.ts` — offered tools against the gate; `join-fixes.test.ts` — what was wrong at the join.
- `e2e/score-memory-skills.spec.ts` — Compact and an edit across it, notes, a skill; `e2e/score-helpers.spec.ts` — two helpers, a card, Stop; both also at 390px.
```

## `docs/invariants/v2-runtime.md`
R4-5c is closed: replace its row with the first one here. In row 35 the text "(RT.R3-13).|" lacks its closing bracket; add `apps/server/test/score/r4-join.test.ts` to its tests for the Score side.
```
| R4-5c | A removed agent's notes never reach a later agent with its id | `apps/server/src/domain/score-agents/lifecycle.ts` | PROPERTY-TESTED | `apps/server/test/engines/reused-ids.property.test.ts`, `apps/server/test/score-agents/memory-routes.test.ts` |
| R4-8a | Never more helpers at work than the agent's and the job's limits allow at the moment one starts | `apps/server/src/runtimes/score/sub-agents/delegate.ts` | PROPERTY-TESTED | `apps/server/test/score/sub-agent-limits.property.test.ts` |
| R4-8b | A helper counts once, however often its start or end is stored | `apps/server/src/runtimes/score/sub-agents/limits.ts` | PROPERTY-TESTED | `apps/server/test/score/sub-agent-limits.test.ts`, `apps/server/test/score/sub-agent-limits.property.test.ts` |
| R4-8c | No helper's card stays "running" after its run ended, by an answer, a Stop, a crash or a restart | `apps/server/src/runtimes/score/finish.ts` | PROPERTY-TESTED | `apps/server/test/score/sub-agent-limits.property.test.ts` |
| R4-8d | A run costs what its own calls and its helpers' calls cost, each once; one without a price makes it unknown, never $0 | `apps/server/src/runtimes/score/run-row.ts` | PROPERTY-TESTED | `apps/server/test/score/sub-agent-limits.property.test.ts` |
| R4-9a | The tools a model is told about are exactly those the gate knows in that turn | `apps/server/src/runtimes/score/team-tools.ts` | PROPERTY-TESTED | `apps/server/test/score/join-offered.property.test.ts` |
| R4-9b | 13 #21, #22 on the whole engine: after a rewind the next request is that of a chat that never had the undone turns, across summaries too, and no entry is ever changed or deleted by either | `apps/server/src/runtimes/score/session-calls.ts` | PROPERTY-TESTED | `apps/server/test/score/join-chats.property.test.ts` |
| R4-9c | No turn starts while a summary by hand is written, and no rewind happens while a turn or a summary runs | `apps/server/src/runtimes/score/admission.ts` | PROPERTY-TESTED | `apps/server/test/score/join-chats.property.test.ts` |
| R4-9d | 13 #15 for notes, summaries and helpers: none holds a registered key | `apps/server/src/runtimes/score/admission.ts` | PROPERTY-TESTED | `apps/server/test/score/join-keys.property.test.ts` |
```

## `docs/bugs/v2.md` (next free numbers)
```
| 274 | The text of a stopped answer could go into a helper's transcript instead of the turn's. Found before release | RT.R4-9, `finish.ts` | `apps/server/test/score/join-fixes.test.ts` |
| 275 | A turn's spending limit didn't see what summaries by hand cost. Found before release | RT.R4-9, `spend.ts` | `apps/server/test/score/join-fixes.test.ts` |
| 276 | A helper's command was refused because the sandbox of the one beside it was just being removed. Found before release | RT.R4-9, `until-gone.ts` | `apps/server/test/score/join-fixes.test.ts` |
| 277 | A deleted room kept the tasks of its helpers in `subagents` | RT.R4-9, `room-delete.ts` | `apps/server/test/score/engine-delete.test.ts` |
| 278 | The page of a Score agent had no place for memory, skills and helpers once its engine had them. Found before release | RT.R4-9, `ScoreSections.tsx` | `apps/web/src/bold/score-agent-page.test.tsx` |
```

## `scripts/`
`GUARDED_ROUTES` in `scripts/server-invariants-static.mjs`: add `'apps/server/src/http/skills.ts'` (tried: it passes). `agent-memory.ts` and `agent-skills.ts` write their guard in a form that check doesn't read, so they can't be added as they are. No count changes.

## Live check (never run here)
At most $2 on a cheap model; results with times go to `docs/TASKLOG.md`. In a shell of its own, in this checkout after `pnpm build`:
```
export SCORE_HOME=$HOME/.score-r4-live SCORE_VAULT=$HOME/.score-r4-live/vault SCORE_JOURNAL_DIR=$HOME/.score-r4-live/journal
export SCORE_WORKSPACES=$HOME/.score-r4-live/work SCORE_LOG_FILE=$HOME/.score-r4-live/log SCORE_MODE=live
export SCORE_HOST=127.0.0.1 SCORE_PORT=8795 SCORE_BRIDGE_PORT=8796 SCORE_WEB_ORIGIN=http://127.0.0.1:8795
node scripts/start.mjs
```
Open the printed pairing address. In Settings, Connections add OpenRouter with its key; make the agent `builder` on a cheap model with a small window, with a folder, in Docker. Then, in its chat:
1. "The word of the day is lantern." Then paste long texts until the line about a summary appears; ask "What is the word of the day?".
2. Edit a message from before that summary; ask again. The word is still known, and what came after the edited message isn't.
3. "Remember that the release is on Friday." In a new chat: "When is the release?"
4. Save a skill of three files and turn it on under Memory and skills, then ask for something that needs the second file:
   `PUT /api/skills/notes` with `{ "files": [{ "path": "SKILL.md", "text": "…" }, …] }` from the paired browser's console:
   `await fetch('/api/skills/notes', { method: 'PUT', headers: { 'x-score-client': 'web', 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify({ files }) }).then((r) => r.json())`
5. "Use three helpers: list the files, count the lines of the README, and delete the folder build." Answer the card. Ask again, and press Stop while it waits.
6. Repeat 1 with an agent on another kind of provider (Anthropic, OpenAI or Google) after a turn with tool calls: does the summary call pass?

What it cost and what was asked, read-only: `sqlite3 "file:$SCORE_HOME/score.db?mode=ro" "SELECT provider_id, model, outcome, count(*), sum(cost_usd) FROM model_calls GROUP BY 1, 2, 3"`.
