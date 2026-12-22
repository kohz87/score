# RT.R4-0 - Overview: rewind, compaction, memory, skills, sub-agents

**Goal (PLAN RT.R4):** a Score agent keeps a long chat going, forgets what the person takes back, remembers what it should, uses written skills, and splits work over throwaway helpers.
**Read first:** `docs/design/RT-runtime.md` 2.5, 3, 6.3, 7.2, 8, 13; AGENTS.md; CLAUDE.md; DECISIONS 173, 174, 189-198; `RT.R3-0-overview.md`. "13 #n" is a row of the design's section 13; "row n" is a row of `docs/invariants/v2-runtime.md`.
**Words:** a _session_ is one agent in one job (`score_sessions`). A _sub-agent_ is a helper that lives inside one turn of its parent; it is no member of the team. A _live entry_ is a row of `score_entries` that the model still gets.
**One rule for all of it:** nothing in the transcript is ever deleted or changed by rewind or compaction. They only decide which rows the model gets.

## What the person sees when it is done
- Editing or deleting a message works in a Score agent's chat as it does today with Hermes: the agent goes back to just before it.
- A long chat no longer loses its beginning without a word: the agent writes a summary, the chat says so, and the context meter shows how full it is. "Compact" does it by hand.
- An agent's page has **Remembers**: short notes the agent or the person wrote, each with a delete button.
- An agent's page has **Skills**: which of the team's skills this agent may use. A skill is added from a folder.
- "Up to 4 helpers" works for Score agents: a status card per helper, its cost, and the same limits and pause as today.

## Tasks
Each has one Opus 5.6 agent for the whole brief, or the lead (decision 195). Sizes are one agent's working time.

| Task | Owns | Who | Size | Review, and why | Starts after |
|---|---|---|---|---|---|
| 1 Foundation | Split of the tab routes, contract, migration, prompt parts | Lead | 1.5 h | full: migration | R3-8, R3-9 merged |
| 2 Rewind | Going back to before a message | Agent | 1.5 h | full: stored data | 1 |
| 3 Compaction | Summary entry, the automatic trigger | Agent | 2 h | full: stored data, cost | 2 |
| 4 Compact by hand | The button's engine side, the context meter | Agent | 1 h | light | 3 |
| 5 Memory | Store, two tools, routes | Agent | 1.5 h | full: text that enters every prompt | 1 |
| 6 Skills | Store, one tool, routes | Agent | 2 h | full: text that enters every prompt | 1 |
| 7 Sub-agents: the runner | `delegate`, child turns, Stop, places | Agent | 2 h | full: approvals, shell | 3 |
| 8 Sub-agents: limits and rows | Limits, cards, cost, pause | Agent | 1 h | light | 7 |
| 9 Join | Engine, capabilities, fake mode, e2e, live check | Lead | 2 h | full: all of it | 2-8 |
| 10 Screens | Remembers, Skills, meter, helpers | Agent | 1.5 h | light | 9, R3-16 |

**Side by side:** after 1: 2, 5 and 6. Then 3 beside whatever of 5 and 6 still runs. Then 4 and 7.
**Critical path:** 1, 2, 3, 7, 8, 9, 10: about 11.5 h. 5 and 6 hold nobody up.
**Reviews, one per batch, by a fresh Opus 5.6 session after the fixes:** A = 1-4; B = 5, 6; C = 7, 8; D = 9, 10.

## Who touches which existing file
A path appears once. `docs/CODEMAP.md`, the two ledgers and the counts in `scripts/*static*` and `scripts/engine-comparisons.test.mjs`: **coders report the exact lines, the lead adds them in the merge commit.**

| File (under `apps/server/src/` unless it says more) | Task |
|---|---|
| `packages/contract/src/{agent-tabs,compaction,subagents}.ts`, `docs/API-CONTRACT.md`, the migration, `http/agent-tabs.ts` (split), `runtimes/score/prompt.ts` | 1 |
| `runtimes/score/{transcript,context,loop,turn-store,types,sentences}.ts` | 3 |
| `http/session-compaction.ts`, `http/agent-context.ts` | 4 |
| `domain/score-agents/detail.ts` | 5 |
| `domain/{subagents,subagent-rows}.ts`, `http/subagent-setup.ts` | 8 |
| `packages/contract/src/engines.ts`, `runtimes/score/{engine,admission,finish,recovery,fake-provider}.ts`, `runtimes/score/tools/own-tools.ts`, `domain/score-agents/lifecycle.ts`, `app*.ts`, `start-server-score-tools.ts` | 9 |

2 only adds files. `http/rooms/rewind-routes.ts` and `domain/versions.ts` (425 lines) are **not** touched: they are engine-neutral already.

**Reused, not written again:** the rewind and compaction routes, the room holds, the memory note in the vault, the sub-agent tables, limits, cards and pause, the vault's frontmatter reader (`knowledge/note.ts`), `toolText`, the gate, the turn loop.
**Deleted:** nothing yet. The Hermes side of these routes goes with R7.

## Contradictions and gaps, and what these briefs do
1. **PLAN has no "Done when" for R4.** Proposed: _in fake mode and once live, a chat of 200 turns goes on after a summary; a rewind across that summary gives the old text back; an agent uses in a second chat what it was told to remember in the first; it follows a skill; and two helpers work at once, one of them waits for a card, and Stop ends all three._
2. **Rewind counts differ.** Score counts turns that ended `completed` or `failed` (`domain/versions.ts`, `rewindScope`); the transcript also holds turns that were stopped. Task 2 counts like the chat and marks like the transcript.
3. **`liveEntries` leaves out turns without a reply** and knows no summary. Task 3 rewrites it once, for both.
4. **"At most one tool of a run is running" (R3-9a) ends here.** With helpers it holds per session, not per run. The row in the ledger is changed, not dropped.
5. **`model_calls` has no column for a helper.** Its calls are counted under the parent's run, so the spend cap holds. The cost per helper is added up while it runs; after a crash it is "unknown", never $0.
6. **The Hermes memory page is read-only in Score** (`writable: false`) and splits "Agent notes" and "About you". The same page serves both engines; for Score it is writable.
7. **The skills hub is a Hermes feature** (`GET /api/skills/hub`). Score agents don't get it: text from the internet would enter a prompt. See question 2.
8. **The v2 prototype draws neither Remembers nor Skills.** 10 keeps today's cards (`bold/agent-more/`) in the prototype's look and reports it.
9. **A helper's card** uses `approvals.hook_session_id` today to know that a helper waits. For `score-agent` rows the column is free; 7 fills it, so the status card works without a change.

## Open questions for the owner (default used if unanswered)
1. **May an agent write into its memory without asking?** Recommended: yes. Each note shows as a step in the chat and can be deleted; a card for each would be tiring. A key or password in a note is refused.
2. **Where do skills come from?** Recommended: only from a folder the person chooses. No hub and no download in R4.
3. **Which model do helpers use?** Recommended: the parent's own. A cheaper one per agent can come later; the contract has the field.
4. **Live check** with a real model: recommended OpenRouter, a cheap model, at most $2, on a small model with a short context so that compaction happens soon.

## Rules (all RT.R4 briefs)
Follow AGENTS.md, licensing included, and RT-runtime 16. Files at most 450 lines, tests too. No persona names: use `lead`, `builder`, `reviewer`, `designer`. No new dependency. Never weaken, skip or delete a test of a fixed bug; a new bug gets a test that fails without the fix. Property tests use fast-check with modest `numRuns`, never `fc.configureGlobal`.
**No network, no Docker, no real key:** no test and no coder runs `docker` or opens an outside connection; processes and sockets are handed in. Never read `~/.score`, `~/.hermes`, `~/.codex`, `.env`, `auth.json` or any secret file; never run `scripts/score`, `hermes`, `codex` or `claude`; leave ports 8740, 8741 and 8790 alone; no `pkill`, `killall`, `git stash`, commit or push.
Don't edit the contract, `docs/API-CONTRACT.md`, `docs/ARCHITECTURE.md` or a file another task owns: stop and say what is missing. An invariant you find that no brief names goes into the report with its proof or a counterexample. Coders run `pnpm lint`, `pnpm format:check` and `pnpm typecheck`; the lead runs the tests, one suite at a time.
**Report:** files changed, lines added and removed, measured time of what changed, check results, map and ledger lines, open questions.
