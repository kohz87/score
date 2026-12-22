# RT.R4-9 - Join: engine, capabilities, fake mode, live check

Read `RT.R4-0-overview.md` first. **Written by the lead. Size 2 h. Review: full.** Starts after 2-8. Paths are under `apps/server/src/`.

## Part A: edits
1. **`runtimes/score/engine.ts`** (240 lines before R3-9): it gains calls, no logic.
   - `rewindSession`: refused with `rewind_failed` while a turn of this session is in `admitting` or `active`; else `rewindScoreSession` in one `ingest.submit`. A dry run only reads.
   - `compactSession`, `sessionContext`: task 4's functions.
   - Stop, close and recovery already work by run id; add `endRunningSubagentsOf` to `finish.ts` and `recovery.ts`.
   - `finish.ts` reads by `run_id` alone in two places: `replyOf`, and the user entry whose session gets a stopped turn's text. Both name the **parent's** agent and session (task 3), or a stopped turn's text could land in a helper's transcript. Search for every other read of `score_entries` by run and list it.
   - An engine change (R3-13): a rewind to before the change is refused by its rule. Test it once with a real summary on the other side.
2. **`runtimes/score/tools/own-tools.ts`**: the engine-only list `[remember, forget, load_skill, delegate]` beside the shared one of R3-10, chosen by facts: is it a helper, was the job started from outside, has the agent any skill, are helpers on. A tool that isn't offered is unknown at the gate too: **one function gives both answers.**
3. **`admission.ts`**: `SystemTexts` gets `skills`, `memory`, `helpers`, read once in the admission's own read.
4. **`packages/contract/src/engines.ts`**: the row of `score`: `rewind: 'yes'`, `compact`, `memory`, `skills`, `subagents` true. The web shows the cards by itself (R1c); check each `Record` over capabilities that now draws something.
5. **`domain/score-agents/lifecycle.ts`**: removing an agent removes its notes and its skill ticks in the same transaction. Its transcripts stay, as in R2.
6. **`fake-provider.ts`**: scripts `[fake:remember …]`, `[fake:skill name]`, `[fake:delegate 3]`, and `[fake:full]`, which makes the window small enough for a summary. The seed gives `lead` one note and one made-up skill.
7. `docs/PLAN.md`: the "Done when" of the overview, once the owner has seen it. ARCHITECTURE: one paragraph on what a model gets and in which order.
8. The capability comments in `engines.ts` ("R4 rewind, …") and the plain lines "not available yet" for these five on the web: removed, with a search as proof.

## Tests
- `apps/server/test/score/r4-join.test.ts`, the real engine with `FakeProvider`: a long chat with a summary, a rewind across it, a note, a skill, two helpers with one card, Stop (the text so far is stored in the parent's session). Then a restart at a random point of that story (**property**, modest runs): the start-up order of R3-15 holds and the next turn's request is right.
- **Property, 13 #21 and #22 together** at engine level, not only at function level.
- The list of tools: every combination of the four facts, compared with what the gate says to a call of each tool.
- Extend: `reused-ids.property.test.ts` (notes, ticks), `stored-engines.property.test.ts`, `domain/room-delete` tests (helpers' sessions), the key search 13 #15 (notes, skills, summaries, helpers' answers), the static route check (the four routes of 6).
- Hermes: every rewind, compaction, memory, skill and sub-agent test unchanged.
- **e2e** in fake mode, `e2e/score-memory-skills.spec.ts`, `e2e/score-helpers.spec.ts`: edit a message after a summary; "Compact"; add and delete a note; add a skill from a folder and tick it; helpers with their cards; Stop. One run at 390px.
- The full check gates this task (decision 181).

## Live check, by the lead with the owner's OK (question 4 of the overview)
Own `SCORE_HOME`, vault and ports (decision 189); a cheap model with a small window; at most $2. Results with times go to `docs/TASKLOG.md`.
1. A chat until the first automatic summary; ask for a fact from the covered part; is it in the summary?
2. Rewind to before the summary; ask again.
3. "Remember that …" in one chat, used in another.
4. A skill of three files, the second file needed.
5. Three helpers, one of them with a card. Stop in the middle of a second try.
6. The same summary call with a second kind of provider: does it accept a request without tools after a history with tool calls? **(unverified)** for every vendor until this check; if one refuses, the covered part goes in as text only, which task 3 does already.

## Invariants
`R4-9a`: the tools a model is told about are exactly those the gate knows for that turn (PROPERTY-TESTED). 13 #21, #22 and #15 at engine level. Row 35 of `v2-runtime.md` (rewind and compaction follow the agent's engine) gets its Score side.

## Bugs that could come back
A capability turned on while a screen still asks the old engine (`docs/bugs/v2.md` row 36); recovery touching another engine's runs (row 34); a finished result lost or marked interrupted after a restart (`fixed-bugs-3` #44).

## Out of scope
The look (10), R5's tools.

**Done when** the "Done when" of the overview holds in fake mode and live.

**Rules:** the block at the end of `RT.R4-0-overview.md`, word for word; the live check is the lead's exception.
