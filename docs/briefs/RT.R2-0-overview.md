# RT.R2-0 - Overview: the model layer and the first Score agent

**Goal (PLAN RT.R2):** a Score agent answers in a Direct chat with tokens and cost. Text only, no tools, no hand-offs. Everything on the
server comes first and needs no screen. **Read first:** `docs/design/RT-runtime.md` 2.2, 3-6, 8, 9, 11.1, 12, 13, 15; AGENTS.md; CLAUDE.md;
DECISIONS 189-194; the server part of `docs/CODEMAP.md`. "13 #n" below means a row of the design's section 13; "row n" means
a row of `docs/invariants/v2-runtime.md`. They are different numbers.

## Tasks

| Task | Owns | Who | Review, and why | Starts after |
|---|---|---|---|---|
| 1 Foundation | Home check, migrations 0114-0117, contract, engine seam | Lead | full: migrations | now |
| 2 Keys and model types | Packages, runtime types, `FakeProvider`, `redactKeys`, key store, guarded `fetch` | Lead | full: keys, network | 1 |
| 3 Provider adapters | `runtimes/score/providers/` | Haiku | full: network, keys | 2 |
| 4 Turn loop | `loop.ts`, `prompt.ts`, `context.ts`, pure | Haiku | full: decides paid calls | 2 |
| 5 Engine and store | Places, admission, transcript, stop, recovery, delete and prune | Haiku, Sonnet | full: money, keys | 2 |
| 6 Prices | `domain/prices/`, cost of a call, price routes | Haiku | full: money, network | 2 |
| 7 Reports | One spend function, cost sources | Sonnet | full: money | 1 |
| 8 Profiles | Score agents: create, read, change, remove | Haiku, Sonnet | light | 1 |
| 9 Direct chats only | Refusals and lists in rooms, jobs, dispatcher | Sonnet | light; its dispatcher part full (capabilities) | 1 |
| 10 Provider and key routes | `/api/model-providers`, who can read a key | Haiku | full: keys | 2 |
| 11 Confinement | `runtimes/confine/`, its probe, Codex inside it | Haiku, Sonnet | full: shell | 1; part B after the Codex checks |
| 12 Join | Start-up wiring, routes, e2e in fake mode | Lead | full: keys, recovery | 3-10 |
| 13 Screens | Providers and keys, an agent's engine and model | Haiku, Sonnet | full: a protected surface | 12, RT.U1-7, RT.U1-8, RT.R1c |

**Side by side:** 7, 8, 9 and 11 (part A) as soon as 1 is merged; 3, 4, 5, 6 and 10 as soon as 2 is merged. So up to nine at once, in nine
worktrees, within the machine's limits (CLAUDE.md rule 3). Inside one task, part A (new files) comes before part B (edits).
**Critical path:** 1, 2, 5, 12. Task 11 is not on it: until its part B lands, Codex is named on the key screen (13 #17).
CLAUDE.md rule 2 asks for one review per batch. So: one full review of 1+2, one of 3-10 after 12's fixes, one of 11, one of 13. "Light" tasks
are read in the 3-10 review against their brief only; "full" ones line by line.

## What the lead builds first, exactly
- **Task 1:** the four SQL files; contract files `model-providers.ts`, `agent-profiles.ts`, `prices.ts` and the edits to `orchestration.ts`,
  `orchestration-limits.ts`, `workflows.ts`, `http.ts`, `types.ts`; `engineOf` with `agent_profiles` in front, `capabilitiesOf`,
  `ScoreEngine` and the `score` part of `enginePort`; `cost_kind` `reported` in `run-records.ts`.
- **Task 2:** `runtimes/score/types.ts` (`ModelProvider`, `ModelError`, `TurnStore`, `RunTurn`, `PriceCall`), `sentences.ts`, `presets.ts`,
  `fake-provider.ts`; `redact-keys.ts`; `auth/provider-keys.ts`; `net/guarded-fetch.ts`; packages and the ESLint rule.

Nobody else changes these. A task that needs a change there stops and says so in its report.

## Who touches which existing file
A path appears once. `docs/CODEMAP.md`, both ledgers and the counts in `scripts/engine-comparisons.test.mjs` would clash, so **coders do not edit
them**: the report carries the exact lines and new counts, and the lead adds them in the merge commit (the same change, as AGENTS.md asks).

| File | Task |
|---|---|
| `start-server-state.ts`, `installation-confirm.ts`, `engines/engine-of.ts`, `engines/registry.ts`, `domain/engine/run-records.ts`, `domain/profiles-begin.ts`, `domain/profiles-preview.ts`, contract, `docs/API-CONTRACT.md` | 1 |
| `redact.ts`, plugin `redact.py`, `scripts/score`, `eslint.config.js`, `package.json` files, lockfile | 2 |
| `domain/message-runs-complete.ts`, `domain/room-delete.ts`, `domain/orchestration/prune.ts` | 5 |
| `domain/coding-spend.ts` (removed), `http/reports.ts`, `domain/reports-{compute,types,csv}.ts`, `domain/orchestration/budget.ts`, `domain/orchestration/views.ts`, `domain/workflows/views-summary.ts` | 7 |
| `http/coding-agents.ts` | 8 |
| `domain/routing-dispatch.ts`, `domain/exchanges/context.ts`, `domain/team-room.ts`, `http/rooms.ts`, `http/chat-models.ts`, `domain/orchestration/supported-agents.ts`, `executor-preflight.ts`, `executor-workflow-preflight.ts`, `domain/workflows/agents.ts` | 9 |
| `scripts/process-starts-static.test.mjs`; part B: `runtimes/coding/process-spawn.ts`, `unit-launch.ts`, `codex-driver.ts` | 11 |
| `start-server.ts`, `start-server-background.ts`, `start-server-lifecycle.ts`, `app.ts`, `app-options.ts`, `app-routes-*.ts`, `scripts/server-invariants-static.mjs`, `docs/SETUP.md` | 12 |

**Close to 450 lines:** `supervisor-run.mjs` (443; 11 avoids it, or splits it first in its own change), `routing-dispatch.ts` (421; 9 may add 15),
`start-server.ts` (402; 12 may add 30). New code asks `capabilitiesOf` and never compares with an engine's name: those counts only go down.

## Contradictions and gaps, and what these briefs do
1. **Missing documents.** `docs/design/v2/OWNER-DECISIONS.md` and `SPIKE-providers.md` are cited by the design or its review and are not in Git. No package version is written
   in any document here. Task 2 picks exact versions; "4 of 5 packages end a cut stream as good" must be shown again by task 3's tests.
2. **"No new dependency" and the design's four `@ai-sdk/*` packages.** No coder adds one. The lead adds them in task 2, the only step of R2
   that needs the network, after checking each licence; `json-schema` ("AFL-2.1 OR BSD-3-Clause") may need an owner exception.
3. **PLAN says "on recorded fixtures".** Recording needs a real key and the network. The tasks use hand-made bodies, marked as made up;
   the owner's recording and the live check come after 12, and RT.R2 is not "done" before them.
4. **Codex checks (design 5.3)** should come before this brief. No result is recorded. Not run is not failed: 11 part B waits, nothing else does.
5. **No route or schema in design 12.2** for: making or removing a Score agent, a provider's model list, a person's prices, why a key is not
   used, the number of runs without a cost. Task 1 adds them.
6. **An environment key without a matching `_ORIGIN`:** design 5.2 says "not used" and does not say whether the stored key then is. Here: no key
   is used and the reason is shown.
7. **`maxOutputTokens` has no value** in the design and 0114 has no column for a model's limit: 8,192 in R2.
8. **"Connect 15 s"** can't be measured apart with `fetch`: the first event must come within 120 s, connecting included.
9. **"Going on is a new message" after a spend stop** (6.3) is not true while the cap is still passed. The sentence says to raise the limit.
10. **`step_limit` (50 calls)** can't happen without tools: 4 models times 3 tries plus one smaller request is 13. Built in R3.
11. **Vendor's own host (6.1 rule 2)** and presets: list prices count for a preset's address (4.2), never for a typed one.
12. **A workspace** is a profile field, but nothing in R2 uses one: it stays null, no folder is made until R3.
13. **`fetchedAt` in `PriceStatus`** can't be a date before a table exists: nullable.
14. PLAN names 0115 "provider keys", the design `0115_model_providers.sql`. The design's name is used.

## Open questions for the owner (default used if unanswered)
1. Add the four `@ai-sdk` packages, `@ai-sdk/provider` and `@types/json-schema`? **Default: yes**, exact versions, licences checked; if `json-schema`'s
   wording is refused by `pnpm license:check`, an exception for that one version.
2. May keys be stored before Codex is confined? **Default: yes**; Codex is named with the Hermes agents and needs the same tick. You already
   accepted that for Hermes until R7.
3. Who runs the three Codex checks, with your sign-in? **Default:** the lead, with you there, after task 12. If one fails, part B is dropped.
4. Which provider for the live check and the first fixtures, and what may it spend? **Default:** OpenRouter with a cheap model, $1.
5. The guard file `.claude/settings.local.json` must cover `sealing.key` before keys land. **Default:** the lead shows you the lines first.
6. Score agents stay out of the everyone room until R3 and "Add agent" says "Direct chats only for now". **Default: yes.**

## Steps that are not tasks
After 12: the full check, the review, then with the owner: recorded fixtures (`scripts` part of task 3), the bundled price list (task 6), the
live check in one Direct chat (text, tokens, cost, Stop, a restart in the middle). Then 13. Report the measured times: first text, a turn's
own overhead with the fake provider, server start with and without providers.

## Bugs that could come back
Each brief names its own. The common ones: redaction after cutting (`fixed-bugs-2` #91), a missing usage counted as free (`fixed-bugs-6` #11, #12),
unknown cost shown as 0 (`fixed-bugs-1` #42), a pending receipt run twice (`fixed-bugs-1` #10), runs of another engine ended by recovery
(`docs/bugs/v2.md`, latent bug 34). Their tests stay as they are.
