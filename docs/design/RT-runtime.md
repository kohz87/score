# RT: Score's own agent runtime

Design note for phase RT.P0 (PLAN "RT", decisions 189–194). Status: **current design; it includes the rulings on all 42 findings of the adversarial review of 2026-12-22** (review log at the end).
References are `file:line` at commit `4be90dd4`, under `apps/server/src/` unless they start with another folder; `NNNN:line` is a file in `apps/server/migrations/`. Some references come from the review and were not all read again. **(measured)** marks what the provider test or the sandbox test of 2026-12-22 showed on the owner's machine. **(unverified)** marks what nobody has shown yet; the task that needs it must check it.

## 1. Goals, non-goals, and what stays on Hermes
**Goals**
1. A person can talk to an agent that Score runs itself, with an API key, and later give it tools, memory and a lead role.
2. One engine per agent. Changing the engine keeps the agent's id, rooms and history.
3. The same run, message and approval events as today, so screens don't care which engine ran the turn.
4. No agent can read an API key through anything Score gives it. Section 5 says exactly where that is and isn't true.
5. When Score doesn't know something (a cost, a tool, an outcome), it says so and asks or stops. It never guesses.

**Non-goals:** a plug-in system for engines, resuming a half-finished turn after a restart, several engines in one turn, joining a message into a running turn ("steer"), Claude or Gemini subscriptions, Grok Build, messaging adapters, Codex as a lead (owner: it stays a worker on `codex exec`).

| Capability | On Hermes until | Then |
|---|---|---|
| Model calls and chat of Score agents, keys | R2 | Score engine; Direct chats only, text only |
| Tools, approvals, MCP client, rooms, lead | R3 | Score engine |
| Rewind, compaction, memory, skills, subagents | R4 | Score engine |
| Repeating jobs, tasks | R5 | Score tables |
| Bot screen | R6 | Desktop run by Score |
| Existing Hermes agents, outside sessions, config | R7 | Copied to Score, retired by the owner, or dropped |

R2 stays in Direct chats because hand-offs in rooms need tools or an action block (`domain/routing-dispatch.ts:220-229`, `domain/message-runs-complete.ts:231-236`). Section 15 lists what each task builds.

## 2. Engine registry
### 2.1 Where routing lives today
- A Proxy over the Hermes port decides per call whether an id is a coding agent (`runtimes/coding/port.ts:57-167`). 22 methods answer 409 "it's a Hermes feature" (`:6-32`).
- The Proxy is made at `start-server.ts:221` and again at `:356`. The approval outbox, the bridge and MCP app and the background jobs get the raw Hermes port (`:241-246`, `:322`, `:379`).
- Stop routes by the runtime stored on the run (`runtimes/coding/port.ts:102-111`). That rule is right and stays.
- About 33 places in 29 server files compare a runtime with `'hermes'` or `undefined`. Most take "not Hermes" to mean "a coding CLI", so a third value goes wrong silently:

| Place | What a `score` run would suffer |
|---|---|
| `runtimes/coding/service-recovery.ts:48` | The coding runtime ends it as interrupted at every start |
| `runtimes/coding/port.ts:108` | Stop goes to the coding runtime |
| `domain/message-runs-complete.ts:235` | Its reply is searched for a `score-action` block |
| `domain/coding-spend.ts:33,42` | Its spend is listed as a coding agent's, always "estimated" |
| `domain/orchestration/supported-agents.ts:78-83` | Refused as lead with "is a coding agent" |
| `http/session-compaction.ts:166` | Compact refused: any runtime value means "not Hermes" |

- More places look an id up in `coding_agents` instead: `domain/routing-dispatch.ts:391-395`, `domain/agents.ts:67`, `app-terminal.ts:48`, `http/workspaces.ts:217`, `domain/chat-efforts.ts:12`, `http/chat-efforts.ts:76`, `http/chat-models.ts:95`, `domain/recipe-schedules.ts:104`, `runtimes/coding/port.ts:58` and `domain/orchestration/coding-attempts.ts:60-62`. The last one answers `hermes` for every agent without a row there. The web has about 20 more comparisons, for example `apps/web/src/bold/BoldAgent.tsx:108`.

### 2.2 What replaces it
`engines/registry.ts` (R1b) covers only the turn-shaped calls.
```ts
interface AgentEngine {
  readonly engine: 'hermes' | 'score' | 'codex'
  agents(): Promise<AgentDetail[]>
  startRun(req: StartRunRequest): Promise<{ runId: string }>
  stopRun(req: { agentId: string; runId: string }): Promise<StopOutcome>
  deliverDecision(req: DecisionDelivery): Promise<'applied' | 'not_pending' | 'failed'>
  answerQuestion(req: QuestionAnswer): Promise<'applied' | 'not_pending'>
  rewindSession(req: RewindRequest): Promise<RewindSessionResult>
  compactSession(req: CompactRequest): Promise<CompactSessionResult>
  sessionContext(req: ContextRequest): Promise<SessionContextReading | null>
}
interface EngineRegistry {
  engineOf(agentId: string): 'hermes' | 'score' | 'codex' | null // null: an agent of a removed engine
  engineFor(agentId: string): AgentEngine // new work: the agent's engine now; refuses null
  engineOfRun(runId: string): AgentEngine // stop, decisions, answers: the engine stored on the run
}
```
1. **`engineOf` is the only place that decides an agent's engine.** In R1b it reads `coding_agents`: `codex` means Codex, any other runtime there means no engine, and an id without a row is Hermes. A removed row stops deciding when a Hermes agent took its id before R1b (3.x allowed that): such an agent keeps working. No new agent can take a used id. R2 puts `agent_profiles` in front: a row there that isn't removed decides alone. A removed one keeps its engine as a removed coding row does, after the coding row, so nothing of it is asked of a Hermes profile of the same name; it gives way to a Hermes agent that holds the id since.
2. `engineOfRun`: `runs.runtime`; without a run row, the agent's engine, as today. A rewind and a compaction are about the agent's session, over several runs, so they follow the agent. A `claude-code` or `antigravity` run goes to the coding runtime, which only stops and settles it.
3. An id exists once. Creating an agent refuses an id found in `agent_profiles`, `coding_agents` (removed rows too) or the Hermes list. An imported agent keeps its Hermes id on purpose; the registry lists it once, from its engine.
4. **One guard stays in front of the Hermes port**, as the Proxy is today. It refuses every call that names an id whose engine isn't Hermes, takes such ids out of lists (reports, outside sessions), and checks the `assignee` and `reviewer` in task bodies. An imported agent has a Hermes profile of the same name, so without this guard a call for the Score agent would change that profile.
5. The routes, the outbox, the bridge and MCP app, the executor and the background jobs all get the registry and the guarded port. Only the Hermes engine and the guard hold the raw port.
6. `isCodingRuntime(value)` replaces every comparison that means "coding CLI", and `engineOf` replaces every lookup in `coding_agents` that asks for the engine. A test keeps a list of the remaining comparisons with `'hermes'` and lookups in `coding_agents`, in the server and the web; a new one fails it.

### 2.3 Changing the engine
**In place, for every pair of engines.** One value decides: `agent_profiles.engine`. The row in `coding_agents` holds what only Codex needs (access level, quota floor, its model, effort, instructions and workspace) and is not touched when the agent leaves Codex. So one id can't have two engines, and `removed_at` keeps meaning "removed": removing an agent sets it in both tables, and lists of coding agents ask `engineOf`.

| Change | What one transaction does |
|---|---|
| Codex to Score | Writes the profile with engine `score`: name, role, instructions, workspace and glyph copied; the person picks provider and model. The Codex session of each chat is forgotten |
| Score to Codex | Sets engine `codex`; creates or updates the `coding_agents` row with name, role, workspace and one instructions text (Persona, then Instructions). The text and its limit are shown first |
| Hermes to Score or Codex | The copy of section 9 (R7) |
| Back to Hermes | Sets engine `hermes`; only for an agent that came from there |

Making a new agent instead would be a smaller change to the tables, but it doesn't do the job: a Direct chat belongs to exactly one agent id (`0008:12`), so the chat, the rooms and the schedules would stay with the old agent.

- Refused while the agent has a pending or active turn.
- **A preview lists what the new engine can't do:** rooms, schedules, workflows, running work, lead roles. The change is refused until each has another agent. Codex can't lead, so a lead that becomes a Codex agent needs a new lead first.
- A room that continues an outside Hermes session stops continuing it in the same transaction. Otherwise the dispatcher would ask the guarded port about it before every turn and try again forever (`domain/routing-dispatch.ts:338-355`).
- The first turn in each chat after a change gets a short recap, as imported rooms do now (`domain/routing-dispatch.ts:157-167`), because no engine can read another one's session.
- Offered from R3 for Codex and Score, when Score agents can work in rooms, and in R7 for Hermes agents. In R2 the engine is chosen when the agent is made, and the agent page shows it as text.

### 2.4 Known and offered
| List | Values | Used for |
|---|---|---|
| Known (`RuntimeSchema`) | hermes, score, codex, claude-code, antigravity, opencode | Reading runs, recipes, reports, removed agents |
| Offered (`EngineSchema`) | hermes, score, codex | Creating and starting |
| Known coding runtimes | claude-code, codex, antigravity, opencode | Rows of `coding_agents` (`runtimes/coding/store.ts:22`) |
| Offered coding runtimes | codex | Starting (E1) |

- Known lists only grow, and hold every value that any CHECK ever allowed (`0047:7`, `0052:7` allow `opencode`). Stored rows are parsed with the known list, requests with the offered one.
- **E1 refuses where a command is built**, not only at the start of a turn. Claude Code and Antigravity also leave the version and help probes (`runtimes/coding/cli.ts:101,151,190`) and the usage and model lookups (`runtimes/coding/service-views.ts:236,280`), so neither program is ever spawned.

### 2.5 Capabilities and screens
Capabilities depend only on the engine: one constant table in `packages/contract`, and `engine` on the agent. A phase that adds a capability changes the table.

| Capability | hermes | score | codex |
|---|---|---|---|
| `rooms`, `worker` | yes | R3 | yes |
| `lead` | yes | R3 | **no** |
| `approvals` | yes | R3 | no (fixed access level) |
| `rewind` | yes | R4 | `fresh`: its session is dropped (`runtimes/coding/port.ts:112-119`) |
| `compact`, `memory`, `skills`, `subagents` | yes | R4 | no |
| `tasks`, `schedules` | yes | R5 | no |
| `screen` | yes | R6 | no |
| `quota` | no | no | yes |
| `apiCost` | yes | yes | no (tokens only) |
| `ownProviders` | no | yes | no |
| `stepsInAnswer` | no | no | yes (no tool for a to-do list, decision 260) |

**One rule for screens:** a whole section the engine lacks stays in place with one plain line; a single control it lacks is not drawn. Nothing is drawn enabled and then refused. The server still refuses with 409 `unsupported`, naming the engine.

| Screen | When the engine lacks it |
|---|---|
| Add agent | Only offered engines; before R3 Score says "Direct chats only for now" |
| Room and start-a-job pickers | Listed, not selectable, with the reason ("Codex agents can't lead") |
| Chat | Compact: not drawn. Rewind `fresh`: "This agent starts again without memory of the chat". No rewind: only "hide in Score", which exists today |
| Agent page: Profile | Codex shows one text, "Personality and instructions", as today; no fallback models |
| Agent page: Memory, Skills, Screen, Repeating | "Codex agents don't have memory in Score." |
| Agent page: Permissions | Codex shows its access level; Score shows rules and sandbox |
| Reports | Tokens, and "cost not known"; never $0 |
| Old runs of removed engines | Name, text and steps as before, label "Claude Code (removed)", no actions |

## 3. The Score engine's turn loop
Files in `runtimes/score/`: `engine.ts` (start, stop, recovery), `loop.ts` (a state machine without side effects of its own), `prompt.ts`, `translate.ts`, `transcript.ts`, `gate.ts`, `tools/`, `providers/`. The loop gets provider, tools, clock and store as arguments, so tests need no network and no waiting.

### 3.1 Steps
1. **Take a place** (3.2), then **admit.** Without a place the turn stays pending and survives a restart. Refuse while Score holds all agent work (same check as `domain/routing-dispatch.ts:101`). One transaction inserts the run (`sr_<uuid>`, runtime `score`, origin `score`) and the user entry and attaches the reply to the run, as coding does (`runtimes/coding/service-admission.ts:165-180`). `runs.score_turn_id` is UNIQUE (`0003:11`), so sending a turn again returns the same run.
2. **Build the request** in the plan's prompt order: base, Persona, Instructions, workspace rules, skills, memory, room context. Memory is read from the agent's folder in Knowledge as it is on the disk when the turn is built (section 9). The room context is already in the frozen turn input (`domain/routing-dispatch.ts:139-175`) and isn't added twice. The builder also adds an error result for each stored tool call without one (3.5).
3. **Check** limits, spend cap (6.3) and context size (8.2).
4. **Commit a `started` row in `model_calls`, then call the model** and stream its text.
5. **Commit the step** when the reply ended well (4.2): assistant entry, outcome and usage in the `model_calls` row, and run totals, in one transaction.
6. **No tool calls:** finish. **Tool calls:** in order, one at a time: gate, run, store the result, then go to 2. A call with invalid arguments is not run; the model gets an error result.

**In R2 the agent has no tools.** `jobRunInput` tells every agent that isn't a coding agent to call a Score tool and hands it a capability (`domain/exchanges/context.ts:45-67,134`). R2 adds a third case with no actions and no capability. R3 calls the hand-off actions in `domain/exchanges/actions.ts` inside the server, by turn id.

### 3.2 Limits
| Limit | Value | When reached |
|---|---|---|
| Model calls per turn | 50 | `failed`, `step_limit`: "I stopped after 50 steps. Send “continue” to keep going." |
| Working time per turn | 30 min, as coding turns (`runtimes/coding/types.ts:224`) | `failed`, `turn_timeout`. Waiting for a person doesn't count |
| Waiting for one approval | 1 h (`domain/approval-writes.ts:55`) | Counts as "not allowed" |
| Connect / first event / silence | 15 s / 120 s / 90 s | `timeout`, can be retried |
| Tool calls in one step | 16 | The rest get an error result |
| Shell command | 2 min, up to 10 on request | Its container or sandbox is killed; the result says so |
| Tool result for the model | 64 KB, start and end kept | Cut after the keys are removed, with the number of bytes left out |
| Tool result kept for people | 16 KB, start and end kept | Cut after the keys are removed, with the number of bytes left out |
| Reply text per turn | 1 MB | `failed`, `output_limit` |
| Score turns at once | 8 places | Others stay pending. A turn that waits for a person gives its place back and takes one again before it goes on; so does a turn whose helpers all wait for the person, before a helper of it goes on |

### 3.3 Retry and fallback
| Error code | Same model again | Next fallback model |
|---|---|---|
| `rate_limit`, `overloaded`, `network`, `timeout`, `incomplete` | 2 more tries (1 s, 4 s; `Retry-After` up to 60 s) | yes |
| `model_unavailable` | no | yes |
| `context_full` | once, after 8.2 made the request smaller | no |
| `auth`, `bad_request`, `refused`, `protocol`, `redirected` | no | no |

- **A step is retried only while nothing of it was shown and none of its tools ran.** Chat text is appended as it arrives and can't be taken back. After the first visible text, a broken stream fails the turn and the person can press Retry.
- Fallbacks are at most 3 models the person chose, never Score. A switch lasts for the rest of the turn and is written to the run's log.
- Every try is a `model_calls` row. A try that got an error status instead of a reply is `rejected` and costs nothing, so a rate limit doesn't make the run's cost unknown (6.1).

### 3.4 Stop and questions
- **Stop** aborts the model call, kills the container or the local sandbox, closes open approvals (`domain/approval-runs.ts:89`) and questions (`domain/questions.ts:184`), and keeps text already shown as a partial entry. The run ends `cancelled`. The answer is `stopped` only when Docker says the container is gone, or the local sandbox process has ended; otherwise `unconfirmed`, and the engine keeps trying.
- **A question to the person** uses the question table and card, never the approval ledger (`domain/questions.ts:14-15`).
- A message sent while a turn runs is queued, as today.

### 3.5 Server restart in the middle of a turn
**The turn is ended, never resumed.** Resuming could repeat a tool's effect or pay twice. At start, before anything is admitted, and only for `runs.runtime = 'score'`:
1. Kill and remove containers labelled with this installation's id, and local sandboxes whose stored process id and start time still match (as `0047:34-41` does for coding). Until that is confirmed, those agents take no new turn.
2. Mark open runs `interrupted`. A tool call that had started becomes `error`: "Score restarted; whether this finished is unknown". One that had not started becomes "This never ran".
3. Close their approvals (`run_ended`) and questions. Save the text already shown as a partial entry, so the model knows what it said, and finish the reply with the notice for interrupted runs.
4. A `started` row in `model_calls` becomes `failed` with unknown cost, and so does the run's cost.

**Missing tool results are added when a request is built, not here.** `reset-history` ends open runs itself (`history-reset.ts:339-347`), so recovery may find nothing to repair. That vendors reject an unanswered call is **(unverified)**; the rule holds either way.

Coding recovery is narrowed to coding runtimes in R1b (`runtimes/coding/service-recovery.ts:48`).

### 3.6 Events
There is no new stream event.

| Loop event | Stored | Stream (existing) |
|---|---|---|
| Turn admitted | `runs` row | `run.updated` |
| Text | `appendRunMessage`, as coding turns (`runtimes/coding/translate-events.ts:70-72`) | message events |
| Thinking | `run_thinking`, redacted, 4096 characters | with the reply |
| Tool start and end | `tool_calls` with the result's first 500 bytes; a longer result up to 16 KB in `tool_results`, kept 30 days | `log.line`, live activity, Watch frames, with those 500 bytes. The rest is read when a person opens the step, never sent as an event |
| Gate asks | `approvals` row, run `waiting_for_approval` | `approval.requested`, `run.updated` |
| Step committed | transcript, `model_calls`, run totals | `run.updated` |
| Turn ended | terminal state, tokens, cost, `completeRunMessage` | `run.updated`, message events |

Observation identities are `score:<runId>:<n>`, with `n` counted by the loop, so an event is applied once. `readRun`, `runDraft` and `runLifecycle` move out of `hermes/live/translate-runs.ts:9-74` in R1a.

## 4. Provider interface
### 4.1 Types
```ts
type ProviderKind = 'openai-compatible' | 'anthropic' | 'openai' | 'google'
type ModelPart =
  | { kind: 'text'; text: string } | { kind: 'image'; mediaId: string }
  | { kind: 'tool_call'; callId: string; name: string; args: unknown }
  | { kind: 'tool_result'; callId: string; ok: boolean; text: string }
interface ModelRequest {
  model: string; system: string
  messages: { role: 'user' | 'assistant' | 'tool'; parts: ModelPart[] }[]
  tools: ToolSpec[]; maxOutputTokens: number; effort: string | null; signal: AbortSignal
  replay: OpaqueState | null // vendor data of this same turn, see 4.2
}
type ModelEvent =
  | { kind: 'text' | 'thinking'; text: string } // as it arrives
  // One of these, last, and only for a reply that ended well. Tool calls and usage exist nowhere else.
  | { kind: 'finish'; reason: 'stop' | 'tool_calls' | 'length' | 'refused'; calls: ToolCall[]; usage: Usage | null; state: OpaqueState | null }
interface Usage { // input includes cached tokens; output includes reasoning
  input: number; cachedInput: number; cacheWrite: number; output: number; reasoning: number; reportedUsd: number | null
}
class ModelError extends Error { code: ModelErrorCode; status: number | null; retryAfterMs: number | null }
interface ModelProvider {
  stream(req: ModelRequest): AsyncIterable<ModelEvent> // throws only ModelError
  listModels(signal: AbortSignal): Promise<ModelOption[]>
}
```

### 4.2 Rules for every adapter
The four `@ai-sdk/*` provider packages (`openai-compatible`, `anthropic`, `openai`, `google`) are used directly, **without the `ai` package**. They work without it, have no install scripts and contacted only the address they were given (measured, with a stub server and made-up replies). Four of five packages tested ended a cut-off stream as if nothing was wrong, so these rules are not optional:

1. **A reply is good only if** there is a `finish` part, its reason is neither `error` nor `interrupted`, and no `error` part came before it. Anything else, `interrupted` included, is an incomplete reply: the adapter throws `ModelError` with code `incomplete`, or the code of the error it saw.
2. **Tool calls are released only after rule 1 passes**, and Score parses their arguments itself. A cut stream can hand over a call with half its arguments. On `length` no tool runs: the text stays and the turn ends `failed`, `output_limit`.
3. **Usage is `null` unless the reply ended well** and the vendor sent it. One package reports 0 tokens for a failed reply; that is never stored as a number. A good reply can also lack usage, and then its cost is unknown unless the endpoint is free (6.1).
4. **Every request goes through Score's own `fetch`** (5.4), with `redirect: 'error'`, the pinned origin, a size limit and an idle timeout. Packages follow redirects by default and then send the prompt, and for Anthropic and Google the key, to the other host.
5. **`baseURL` and `apiKey` are always passed**; without them a package reads environment variables or uses the vendor's host. A local server without a key gets a fixed dummy word.
6. Versions are pinned exactly. `@ai-sdk/provider` is a direct dependency and `@types/json-schema` a development one; without the types a tool's schema is silently `any`. All are Apache-2.0 or MIT, except `json-schema` ("AFL-2.1 OR BSD-3-Clause", used as BSD-3-Clause; whether `pnpm license:check` accepts that wording is (unverified)).

Also:
- Only `providers/*` knows a vendor's shapes. ESLint gets a rule like the Hermes one (`no-restricted-imports` in `eslint.config.js`): `@ai-sdk/*` may be imported only there, and `ai` nowhere.
- **Reasoning state** that a vendor needs back within a tool loop stays in memory for the turn and goes only to the same provider and model. It is never stored: a turn never resumes.
- Vendor error text can repeat part of a key. It is mapped to a code and dropped; the person sees Score's own sentence.
- **Not shown yet (unverified):** real vendor replies, a second request with tool results, reasoning state, images, prompt caching and parallel tool calls. R2 shows the first in its live check; R3 must show the second before the loop is built on it.

| Kind | Host | Reported cost used |
|---|---|---|
| anthropic, openai, google | The vendor's own | None |
| openai-compatible | A preset (OpenRouter, NanoGPT, xAI) or typed by the person | OpenRouter `usage.cost`; xAI `cost_in_usd_ticks` / 10^10 (the unit is (unverified) against xAI's documents); NanoGPT `x_nanogpt_pricing`, in USD only, read with a `metadataExtractor` (its place in the reply is (unverified)) |

A preset is a row in `providers/presets.ts`: label, address, name in the price list, and which cost field to read. "xAI API" in the endpoint form is such a preset, not a kind.

### 4.3 Tests
- `FakeProvider` plays scripted event lists: text, tool call, slow, cut stream, each error, unknown usage. Fake mode builds only this provider.
- Adapter tests replay recorded HTTP bodies from `apps/server/test/fixtures/providers/<kind>/`: text, tool calls, reasoning, refusal, rate limit, context full, a stream cut at every event, cut arguments, bad JSON, an error event. One shared suite runs against every adapter.
- A person records fixtures by hand with a script that removes headers, ids and account data. A test searches the fixtures for key shapes.
- The test setup replaces `fetch` (and in R3 the pinned client) with ones that throw.

## 5. Keys
### 5.1 Storage
- `model_providers.key_sealed` is made with `auth/sealing.ts`; the context is `provider-key:v1:<providerId>:<origin>`. A sealed value copied to another provider or address doesn't open (`auth/sealing.ts:76,97`).
- **Changing a provider's address deletes its stored key**, so a changed address can never receive an old key.
- Only `key_last4` is ever returned. Keys under 16 characters are refused, because the redactor ignores them (`redact.ts:28-30`). A local model server may have no key.
- Adding, replacing or removing a key, and changing an address, needs the paired browser and the security password. These routes use `secretBody: true` (`http/idempotency.ts:28-32,53`), so the stored receipt can't confirm a guess at the key or the password.
- **The redactor learns every key at start and when it is saved**, from both sources, not when it is first used. It keeps them in memory only (`redact.ts:22-24`), so a key is in the server's memory while Score runs. `redact.ts` also gains the shapes of Google (`AIza…`) and xAI (`xai-…`) keys.
- An unreadable `sealing.key`, or a value that doesn't open, gives "Add this key again". Nothing falls back to another key.

### 5.2 Environment override
- `SCORE_KEY_<ID>` (the provider's id in capitals, `-` as `_`) wins over the stored key, **but only together with `SCORE_KEY_<ID>_ORIGIN`, and only while that equals the provider's address**. Without it, or with another address, the key is not used and the provider shows why. No provider id may end in `-origin`, so the two names can't be confused.
- While an environment key is set for a provider, its address can't be changed.
- Both names are read once at start and then deleted from `process.env`. The API answers `source: 'environment'` and the last 4 characters. Child processes don't get them: coding CLIs drop names starting with `SCORE_` (`runtimes/coding/env.ts:34-35`) and Hermes commands get a fixed list of names (`hermes/live/cli.ts:114-120`).
- **`scripts/score service install` skips `SCORE_KEY_*` and says so.** It copies every other `SCORE_*` name into a plain text file (`scripts/score:399-421`). So the override works for a Score started by hand; the installed service uses stored keys.

### 5.3 What an agent can reach
A key can leak from the database plus `sealing.key`, a backup or a moved-aside home holding both, the server's memory or `/proc/<pid>/environ` (which keeps the start values), or a way to start a process outside the sandbox (the Docker socket, the user's systemd bus).

| Who runs the command | Can it read a key? |
|---|---|
| Score agent, Docker (default) | **No.** Only the workspace is mounted; own process space; no socket, Score home or environment |
| Score agent, local (R3) | **No**: confined with bwrap, and offered only when the probe passed |
| Codex agent, any access level | **Yes.** It isn't confined (decision 198): it reads any file you can read (`runtimes/coding/codex-driver.ts`), and the key screen names it |
| Hermes agent, local terminal | **Yes.** Same user (ARCHITECTURE D7.1) |
| Hermes agent, Docker | Partly: browser, MCP and plugins still run as the same user (D7.1) |

Sealing doesn't help against the last three: the same user can open the key file. **The owner accepted this until R7** (2026-12-22): v2 may store keys while Hermes agents run as the owner's account. "Add key" names every agent that could read the key and needs a tick. The invariant is recorded as COUNTEREXAMPLE (OPEN).

**Confinement is an allow list, made with bwrap** (`runtimes/confine/`), for the local shell. What isn't bound doesn't exist inside.
```
bwrap --unshare-all [--share-net] --die-with-parent --new-session --clearenv --setenv PATH <path> --setenv HOME <home>
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 --ro-bind /etc /etc
  --proc /proc --dev /dev --tmpfs /tmp --tmpfs /home --ro-bind <program folder> <program folder>
  --bind <workspace> <workspace> --chdir <workspace> -- <program> <arguments>
```
- **Measured** (bwrap 0.11.1, no setuid, allowed by Ubuntu's AppArmor profile): with only `/usr`, `/etc`, an empty `/home` and `/tmp` and the workspace bound, a made-up secret didn't exist, `/run` didn't exist, processes outside were not visible, and without the network local ports couldn't be reached. The exact line above is (unverified).
- **systemd's `ProtectHome`, `ProtectSystem` and `InaccessiblePaths` are not used.** In a user unit on this machine they start without any error and hide nothing: the made-up secret was readable (measured). User units still start, limit and stop work. `unshare(1)` is refused here, so it isn't an option either.
- **A probe at start proves the hiding; an exit code proves nothing.** Score writes a canary file with random content into its home. The probe, started by the same code as real work, must read a file in its workspace and must fail to read the canary, `sealing.key`, the login folders, `/run`, the Docker socket and the user bus, to see a process outside, and (network off) to reach a port that Score opened for the test. Without a passing probe `local` is not offered.
- **Programs are bound by name.** Node isn't under `/usr` here, so the program and its folder are bound read-only. The folder must not contain a forbidden folder or lie in one.
- **The network is off by default for the local shell.** With it on, every port on 127.0.0.1 is reachable: Score's own, the Hermes gateway, databases. For the local shell "on" is a named risk in the setting. Score's API never returns a key, and still asks for a paired browser.
- `/etc/resolv.conf` points into `/run`, which doesn't exist inside. With the network on, the real file (`readlink -f`) is bound read-only by name. Measured: names then resolve, and nothing else of `/run` is visible.

**Codex is not confined (decision 198, 2026-12-23).** The free one of the three checks below failed: Git in a linked worktree needs the main repository's `.git` folder, which the walls hide, and Ubuntu refuses a bwrap inside a bwrap. So Codex is named on the key screen, and nothing else changed. What was planned: the systemd unit and Score's supervisor stay outside; bwrap wraps only the CLI the supervisor starts (`runtimes/coding/supervisor-run.mjs:220`). That also works without user units, where Codex runs as a plain process group (`start-server.ts:135-184`). Inside are its program, its login folder (writable, it renews its sign-in), the workspace (read-only for the `read-only` access level) and the network. The login folder must not be or contain the Score home. The checks:
1. Its own sandbox starts inside bwrap. It is not switched off to make this fit.
2. Sign-in, resume, stop, the quota reading and Score's MCP address work.
3. Git works in a workspace that is a linked worktree, whose Git folder lies outside it.

The second would have cost turns of the owner's plan and wasn't run.

A copy of the Score home opens every key; the backup text says so. The guard on development machines must cover `sealing.key` before R2 merges.

### 5.4 Network guard
**R2: a small wrapper around `fetch`** serves the providers and the price job. It refuses a request whose origin isn't the stored one, sets `redirect: 'error'`, and has a size limit and an idle timeout. The certificate check covers a changed DNS answer for https.
**R3: a pinned client on `node:https`** with its own `lookup`, so the address it checked is the address it connects to. It serves `web_fetch`, outside MCP servers and `local` endpoints. Since RT.R3-15 a `local` provider given by name is checked at the address it leads to, as well as by its name.

| Rule | Providers, price job (R2) | `web_fetch` tool (R3) |
|---|---|---|
| Scheme | https; http only for `local` endpoints, and the form says that the key and the chat then cross the network unprotected | https and http |
| Address | Public, or the one the person marked `local` | **Public unicast only**, checked after unmapping IPv4 written as IPv6. So no loopback, private, link-local, 100.64.0.0/10 (Tailscale), 0.0.0.0/8 or `::` |
| Cloud metadata addresses | Never | Never |
| Redirects | Refused, as the update check does (`http/about.ts:22`) | On the same host up to 5, each checked. To another host: the call ends and names the new address, and the agent must ask again |
| Size of a reply | 32 MB | 5 MB |

## 6. Cost and the price job
### 6.1 One model call
| Outcome of the row | Meaning | Cost |
|---|---|---|
| `started` | Sent, no result yet | Unknown |
| `ok` | The reply ended well | The first rule below that fits |
| `rejected` | An error status instead of a reply, or the connection was never made | None: left out of every sum |
| `failed`, `cancelled` | A reply had begun, or nobody can tell | Unknown |

1. The provider reported a USD figure: `reported`.
2. Else the endpoint is the vendor's own host, or the person entered prices, and usage is known and a price covers every token type used: `estimated`, with the `price_version`. An endpoint the person marked free is `estimated`, $0, without one, also when it sends no usage.
3. Else `unknown`, with no amount. That includes a call above a price's `tier_above_tokens`.

Leaving `rejected` rows out, a run is `unknown` if any call is, else `estimated` if any is, else `reported`. A run that ended without any other call (all rejected, or stopped by the cap first) is `estimated`, $0; without an amount it would pause a capped job (`domain/exchanges/budget.ts:68-75`). **An unknown run stores no amount**, not even the part Score knows, because the orchestration budget takes any amount as complete (`domain/orchestration/budget.ts:43`). The known part stays visible in `model_calls`.

**Reports use one function for every engine.** It takes the runtime stored on each run and returns, per agent, the known sum and the number of runs without an amount. The screen says "$0.02, 9 runs not known". So an agent without runs is $0 and doesn't blank the team's total, part of a cost is never shown as all of it, and an agent that changed engine keeps the spend of both. It replaces `domain/coding-spend.ts:33-42` and the merging in `http/reports.ts:98-107,177-188` and `domain/reports-compute.ts:196-197`.

**Also to change in R2:** `RunRowSchema` refuses a stored `reported` (`hermes/live/translate-runs.ts:32`). `CostSourceSchema` lacks `score` (`packages/contract/src/orchestration.ts:133`). Lists of cost sources allow 3 entries (`orchestration.ts:332`, `orchestration-limits.ts:20-21`, `workflows.ts:902` in the same folder). The worker lists know only Claude Code and Codex (`orchestration.ts:388,706`, `workflows.ts:687`). `costSourceOf` books every lead as `hermes` (`domain/orchestration/budget.ts:231-232`); it must use the stored runtime.

### 6.2 The daily job
The rules are the plan's and decision 192's; this is how they are built.

| Part | Decision |
|---|---|
| Code | `domain/prices/`: `parse.ts` and `accept.ts` (no side effects), `job.ts`; timer in `start-server-background.ts` |
| Source | models.dev `/api.json`, and a snapshot bundled with each Score release |
| Request | The wrapper of 5.4, 10 s, 20 MB, User-Agent `Score`, nothing else sent |
| When | Daily at a random minute; at start if older than 24 h; "Check prices now". One at a time |
| **The current price** | The newest price the person entered for this provider and model; else the row in the newest accepted table (download or snapshot) |
| Odd price | One that moves more than 10×, or a paid model that becomes free. **Only that model** keeps its old price and is marked `held`; the rest of the table is used |
| Whole table refused | It doesn't parse, or more than 20% of known models are missing. The old table stays, with the reason |
| How a held price ends | The next download is normal again, the person enters a price, or a Score release brings a newer snapshot |
| Failure | Retry after 1 h, 6 h, then the next day; after 7 days "Prices from <date>" |
| Setting | `meta` key `prices.updateDaily`, on by default (pattern: `http/currency.ts:33-40`). Fake mode never creates the job |

Each `model_calls` row keeps its `price_version`, so a new table never changes an old run.

### 6.3 Spend caps
- Today a job's cap is checked before an agent-started turn is queued (`domain/exchanges/budget.ts:52-89`), and an unknown cost pauses it unless accepted (`:68-75`). That stays, for every engine.
- **New for Score: a check of its own before each model call.** It adds the job's settled cost and this run's real cost so far, and doesn't count the running turn again as an estimate. Over the cap, or unknown and not accepted: the turn ends `failed`, `spend_cap`, with a plain notice. Going on is a new message. It doesn't use the pause card, which needs an exchange and would send the same input again, tools included. One call can still pass the cap by its own cost, bounded by `maxOutputTokens`; the setting says so. **Under a cap the helpers of a job call one at a time**, so together they pass it by one call too; without a cap none waits. Turns of several agents in one job don't wait for each other: each of them can pass the cap by one call.
- `runs.cost_usd` is updated after each step, so parallel turns see each other's spend. Compaction calls count too. One sum (`domain/job-spend.ts`) serves the check before a turn is queued, the one before each call, and the one of a summary by hand.

## 7. Tools and approvals
### 7.1 One ledger, a target kind of its own
Score agents use today's approvals table, route, card and events, with origin `score-agent` and **a new target kind `score_tool`**. Reusing `run_request` would inherit a feature that is switched off when Hermes is incompatible (`domain/approval-store.ts:129-135`, `domain/approval-outbox.ts:143`), so a Hermes update could block Score's own agents.

| Piece | Change |
|---|---|
| `routeFeature` | `score_tool` gives `score-agents`, which is never in Hermes' disabled list |
| `actionable` | A branch for `score_tool`: run live, `runtime = 'score'`, same agent. Without it the row falls into the Hermes producer check (`domain/approval-store.ts:169-176`) |
| Delivery | Route stays `port` (`http/approvals.ts:160`), so the deliveries table isn't rebuilt; the outbox calls `engineOfRun(run).deliverDecision` |
| One choice | For `score_tool`, `recordChoice` updates only while no choice is stored; today it can replace an applied one (`domain/approval-writes.ts:110-123`). A trigger in `score_approvals` enforces it |
| Expiry | The gate has its own timer; the sweep runs once an hour (`start-server-background.ts:104-114`) |
| Card | The existing `data-protected` card, plus sandbox, network and folder. No new surface. "Can only be answered in Hermes" (`apps/web/src/routes/chat/ApprovalCard.tsx:25-30`) is not said of Score's own |
| Rules | `http/rules.ts:137-153,234-245` stores a rule first and pushes it only to Hermes agents |

**Exact target.** `session_key` is the run id and `request_id` is `<runId>:<step>:<call>`. `command_digest` is SHA-256 over canonical JSON of tool, full arguments, folder, sandbox and network. For a tool of an MCP server that includes the server's address and the digest of the tool as the model was shown it, and so does the key of a grant. The row also keeps the place and what `session` covers, in words, so the card shows what was asked and not the agent's settings of now.

**What can't be shown can't be approved.** The card shows redacted text of at most 2 KB (`domain/approval-writes.ts:59`), while the digest covers everything. So a call never becomes a card when it doesn't fit completely, or when a part the redactor hides holds `$(`, a backtick, `|`, `;`, `&`, `<`, `>` or a line break. The model gets an error and must write the call another way.

**A tool starts only after the decision is committed:**
1. The gate inserts the row and waits. The person decides; the outbox delivers. The engine answers `applied` only if a gate waits for that exact request and digest, else `not_pending`.
2. `finishDelivery` commits (`domain/approval-outbox.ts:21-53`), and that event wakes the gate. A row that closed first stays closed: the answer becomes `not_pending`.
3. The gate **reads the row again**: not closed, `once` or `session`, by `you`, with the digest it computes again from the call it is about to run. Anything else is "not allowed".
4. The gate commits the start of the tool, then runs it.

The decision and the start use `durableTx` (`db/database.ts:12-24`), so a power cut can't lose them. A crash before step 4 leaves a tool that didn't run. **A crash after it leaves a tool whose effect may have happened**; its result says that this is unknown.

### 7.2 The gate
First match wins.

| # | Case | `manual`, `smart` | `off` |
|---|---|---|---|
| 1 | A Never rule or an always-blocked command | block | block |
| 2 | Unknown tool, bad arguments, or the check itself failed | error result, never a card | the same |
| 3 | Read, search or write files in the workspace; Score's own tools within the agent's rights | run | run |
| 4 | Shell in Docker, no dangerous match | run | run |
| 5 | Shell in Docker with a dangerous match | ask, unless "Go ahead" | run |
| 6 | Shell, local | ask for every new command | run |
| 7 | `web_fetch`, first time for this host in this session | ask | run |
| 8 | Tool of an outside MCP server | ask, unless allowed in the profile | the same |

- `smart` is today's default (`domain/team-rules.ts:8`); in Hermes a guardian judges first. **Score has no such judge, so `smart` behaves as `manual`**, and Settings says so.
- **The card offers once, session and deny, never always.** One agent may only be stricter than the team (`http/rules.ts:224-225`); "always" on a card would loosen it. Lasting rules are made in Settings.
- `session` stores a grant for the key shown on the card: the exact digest of a local command, the categories of a dangerous match (but see the decision below), the host, or the MCP tool with its server's address and its digest. The key includes the workspace. A grant ends when the job closes, is deleted or comes back, the session is rewound past it, or the agent is removed or its sandbox, network, workspace, engine, rules or MCP servers change.
- **Score has no detector of dangerous commands.** `hermes/pattern-keys.ts:1-4` holds only names; the patterns are in Hermes (`tools/approval_detection.py`, MIT). R3 ports the always-blocked and dangerous patterns with their normalising step, a notice, and a list of test commands with Hermes' answers. A command too complex to parse counts as a match.
- The detector is a help, not a wall. The wall is the sandbox, which is why local commands ask even without a match.
- **Decision (R3 gate review, 2026-12-23): exact command only.** With `too complex to check`, or a category that asks with approvals off too (a forced push, deleting a repository), "for this session" covers that one command, also in Docker, and the card says "Exactly this command". Two commands Score can't read have only that in common, and a yes for a test repository is no yes for another one.
- **A Never rule that can't be checked refuses.** When reading a command stops early and any Never rule exists, row 2 applies in every mode: "Score couldn't check this call". A name in a variable (`$X publish`) or in text that `xargs` reads stays unseen by Never rules, and Settings says so.
- **Nothing hidden may be a command.** A shell command with a hidden value is refused, not shown, when Score can't read the command, when the value has a blank in it (but for `Bearer …`), or when its name says that it holds a program.

### 7.3 Docker sandbox
One command, one new container, removed afterwards. Only the workspace lasts; background processes end with the command. The behaviour of this line is (unverified) until R3 runs it.
```
docker create -i --pull never --name score-<id8>-t-<uuid> --label score.installation=<id> --network <none|bridge>
  --read-only --tmpfs /tmp:size=512m --env HOME=/tmp --cap-drop ALL --security-opt no-new-privileges --user <uid>:<gid>
  --pids-limit 512 --memory 2g --cpus 2 --log-driver none
  --mount type=bind,src=<workspace>,dst=/workspace [--tmpfs /workspace/.git/hooks:ro] --workdir /workspace
  --entrypoint /bin/sh <image>@sha256:<digest> -c <command>
docker start --attach --interactive <container id>, then docker rm --force <container id>
```
- **Create, commit the container id, then start, and only while the run is open.** So a restart knows every container, and none can start after the clean-up.
- `--entrypoint` names the program, so the image's own start script never runs. `--log-driver none`: Docker's default writes all output to the computer's disk, without a limit.
- `.git/hooks`, when it is a real folder, is covered by an empty read-only one. Nothing of the computer but the workspace is mounted: a second source inside the workspace could be swapped for a link before the start.
- Score starts `docker` with an argument list. The command is one argument, read by a shell only inside the container. File content travels on standard input, because Linux limits one argument to 128 KB.
- The `docker` client gets an empty `DOCKER_CONFIG`, so proxy settings, which can hold a password, aren't copied into the container.
- The builder takes typed input. No setting adds a mount, an option or a variable.
- The folder passes `checkRoot` (`workspace/policy.ts:159`) before every command. A path with a comma, quote or line break is refused, because `--mount` would read it as more options.
- Network is a typed per-agent setting, off by default. On means `bridge`, never `host`: the whole network, local machines included; the setting says so.
- **File tools run in the same sandbox.** If the server opened the files, a link made by a command (`notes.txt` pointing at Score's key file) would be followed outside. The workspace's AGENTS.md is read the same way, so it joins the prompt in R3, not R2.
- **Fail closed:** no Docker, a wrong image digest or a failed start gives the tool error "The sandbox isn't available". Score never runs the command on the machine instead.
- Docker access equals administrator rights here (decision 116). Only the Score server has it; Settings says so.

### 7.4 Local shell
An explicit setting per agent (owner), behind the security password. It runs in the bwrap sandbox of 5.3, with the same rules, which hold for Docker too: the commands of one run in one folder go one after another (two helpers may ask at once; file tools don't wait, and another run in the same folder isn't waited for), one new sandbox for each, file tools inside it, content on standard input, network off, fail closed. It has the tools of the machine under `/usr`, but no home folder: no Git identity, no SSH keys, no logins. bwrap sets no memory limit, so the command runs in a user unit with limits when units are available.

### 7.5 Score's own tools, MCP and leading
- Rooms, tasks, orchestration and knowledge tools (`mcp/tools.ts:137-406`) are called in-process, with agent, run and job fixed by the engine. The hand-off tools live in the Hermes plugin today (`hermes-plugin/score_bridge/exchanges.py`); for Score they call `domain/exchanges/actions.ts`. The model can't name another agent, and there is no token to leak.
- **R3 connects outside MCP servers over http only**, with the pinned client. Their secrets are sealed like provider keys. Servers started by a command come later: they need a conversation over input and output, their key and usually the network, which the sandbox line doesn't give. Until then the "Local command" choice that the prototype shows is not drawn.
- From R3 the lead check is the capability `lead` instead of the runtime (`domain/orchestration/supported-agents.ts:79`). A Score lead needs neither remote mode nor an MCP token, unlike a Hermes one (`domain/orchestration/executor-preflight.ts:67-92`).

## 8. Transcripts and context
### 8.1 Shape
`score_sessions` has one row per (agent, session id). Session ids come from `sessionFor` as today (`domain/job-sessions.ts:108`), so rooms, jobs and rewind keep their logic. In `score_entries`, `seq` only grows. The chat is what people see; the transcript is what the model sees.

**The model and the transcript get the real text, minus keys.** Removed are the registered keys (5.1) and strict key shapes. The name rule of `redact` hides any value after a name such as `token` (`redact.ts:70-74`), and would turn `const token = next()` into `const token = [redacted]` in a file the agent then writes back. So that rule stays for chat, cards and logs only.
- `redactKeys` is a function of its own. Its shapes are strict: a prefix (`sk-`, `ghp_`, `github_pat_`, `AIza`, `xai-`, `AKIA`, Score's own `scm_`, `orc_`, `xtc_`) followed by a random body, and a private key block from its BEGIN line through the lines of key text. The looser patterns of `redact` would also hit code: `orc_[A-Za-z0-9_-]{8,}` matches the table name `orc_attempts`.
- It runs on the whole text before anything is cut, so a cut can't leave part of a key.
- **The write tool refuses text that adds `[redacted]`** where the file didn't have it.
- **A secret without a known shape, in a file the agent reads, reaches the provider**, as it does today with Hermes and Codex. It is then also in `score_entries`, and so in backups. Settings and the backup text say so.
- Room context is taken from the chat, so it has the chat's redaction.
- Images are stored as media ids; a deleted one becomes "[image removed]".

**What the model gets** (one function without side effects): the newest live summary, then live entries after the point it covers. "Live" means not rewound. A turn that failed without a reply is left out: the next input repeats its messages anyway (`domain/exchanges/context.ts:83-113`), and a request the vendor refused isn't sent again and again.

### 8.2 When the chat is too long
- When: before a call, if the estimate passes 80% of the model's window, and once on `context_full`. With an unknown window, only on `context_full`.
- Estimate: the last reported input tokens, plus bytes / 3 for newer entries. The window comes from the price table.

**R2 and R3: the oldest whole turns are left out of the request**, until the estimate fits; on `context_full`, the older half of them. The reply carries a line in the chat: "The 12 oldest turns were left out: this chat is longer than the model can read." Nothing is deleted. If the newest turn alone is too big, the run ends with `context_full` and says so.

**R4: compaction.**
- It also runs when the person presses Compact.
- Result: a summary entry that covers everything up to `covers_to`. The last 2 turns, and at least 20,000 tokens, stay as they are. A tool call and its result are never separated.
- It uses the agent's model without tools. If it fails, the oldest turns are left out as above.
- Nothing is deleted, so a rewind across a summary brings the old entries back.

### 8.3 Rewind and delete
- Rewind keeps today's route and checks (`http/rooms/rewind-routes.ts:67-172`). Score marks every entry from the first one of the oldest undone turn. If the number of turns doesn't match the chat's, it answers `skipped` and changes nothing.
- Deleting a room deletes grants, entries and sessions before `jobs` (`domain/room-delete.ts:180-195`).
- **Runs can go too:** an orchestration's runs are deleted after 90 days or with its room (`domain/orchestration/prune.ts:29-39`). `pruneAssociated` first deletes the run's grants and entries, and the session with its grants once no entry is left. This may leave a gap in `seq`.
- `model_calls` stay in both cases, without a foreign key to the run: reports need them and they hold no text.

## 9. Agent profile
| Field | Form | Notes |
|---|---|---|
| Persona, Instructions | Text, each with a revision number | Warning above 32 KB, refused above 256 KB. Only the current text is kept |
| Name, role, engine | Text; `hermes`, `score` or `codex` | |
| Provider, model, effort, fallbacks | Typed | Up to 3 fallbacks |
| Sandbox, network | `docker` or `local`; on or off | Default `docker`, off. `local` needs the security password, and so does another folder while it is `local` |
| Workspace | Folder | `checkRoot` on save and on every use |
| Allowed outside MCP tools | List | R3, with its own migration |

- A save names the revision it was based on; a stale one gets 409. Text can't change a typed setting: "You may use the network" in Instructions does nothing.
- **Codex agents stay in `coding_agents`**, which holds their name, role, instructions, model, effort and workspace. They get a row in `agent_profiles` only when their engine changes (2.3). While the engine is `codex`, name, role, model, effort and workspace come from `coding_agents`.
- The glyph (color and shape) stays in `agent_styles`, as for Hermes agents (`0088`); Codex agents keep theirs in their own row (`0078:21-30`), so a change of engine copies it.
- There is no export of a profile and no history of old texts. The prototype shows neither: its agent page has the two texts, Save, engine, model and fallbacks; "Export" there means all of Score's data or a board, and "Back to version" belongs to apps.

**Memory is a folder in Knowledge** (RT.U2-13, decision 216)
- `Memory/<agent>/` holds "About its work", "About you", other notes and "Chat summaries". The files are the truth. A row in `memory_folders` says whose folder it is; its name is given out once, so a later agent with the same id gets another one, and a removed agent's notes stay for the person alone.
- One function (`knowledge/memory/plan.ts`) makes the text for the prompt and what the page shows. Notes read in every chat share 9,200 characters of the finished text, marks and titles included. A save that doesn't fit is refused; a note that grew outside Score is left out whole and named. Of other notes the prompt has title and tags; those the room has no place for are counted in one line. `recall` reads one, or finds notes by words.
- Every line of a note stands behind a mark, so none can pass for a heading of the prompt.
- Only a folder that Score gave to an agent is memory. At the first start an agent of before gets `Memory/<id>` if nothing is in it but summaries Score wrote for it, else `Memory/<id> 2`; the rest stays the person's own. Nothing is moved, deleted, staged or committed.
- Score never rewrites, prunes or expires anything in Knowledge's Git. New notes of memory stay out of it through `.git/info/exclude`; what Git had before goes on in it. The person hears before forgetting whether Git has an older copy.
- Versions are in SQLite (`memory_versions`): a person's saves of one minute are one, 4 MB for each note. A row in `memory_forgets` names file, content and newest version; then the file goes, then versions, index and the step in the chat in one transaction, which ends the row. After a stop only what the row names is finished.
- An agent forgets its own line for good. A line of the person stays as an older version, with who took it out.
- `score_memory` only holds facts on their way: those of an older Score, and those of a copy from Hermes. A row goes when its file is on the disk.
- After a web tool ran in the job, what the agent wants to remember or forget is a suggestion for the person and in no prompt. In the job of a trigger there is not even that.
- Codex and Claude Code get the notes for every chat in the instructions Score gives them; what they keep for themselves is not read.
- If Knowledge's folder can't be read, or is empty although it had notes, the agent works on without its memory, the page says so, and nothing is written elsewhere.

**Copy from Hermes** (R7, one agent at a time)
1. Read through `hermes/index.ts` only: SOUL.md, the profile's AGENTS.md, description, model settings, skills, memory, approval rules, repeating jobs.
2. Preview each field and what is dropped. SOUL.md becomes Persona (an unchanged Hermes default is dropped), AGENTS.md becomes Instructions, the description becomes Role. A copy never sets `local`, network or MCP tools; the person picks those.
3. A model that uses ChatGPT sign-in makes a **Codex** agent. Any other sign-in asks for an API key.
4. The preview also shows what the new engine can't do (2.3), and the profile's gateway and repeating jobs. **These are paused in Hermes first**, as a separate step with the owner's OK; otherwise each job would run twice under one agent id. That step writes to Hermes, so it isn't part of the copy.
5. Confirm: one transaction writes the profile and sets the engine. Nothing is written to Hermes.
6. Fingerprints of the sources show "changed in Hermes since import". Going back means setting the engine to `hermes`; turns made on Score are then unknown to Hermes.

## 10. Workspaces
Today the base is `~/score-workspaces`, fixed in `http/coding-agents.ts:63`; only fake mode replaces it, with a temporary folder (`app-routes-system.ts:80`). A v2 server in live mode would put its agents' folders among those of 3.x.

**Decision (R1b, before v2 runs live).** The first one found wins: `SCORE_WORKSPACES`, read in `config.ts` beside `SCORE_VAULT` and set by v2's launcher; the `meta` key `workspaces.base`, set in Settings › Files; `~/score-workspaces`. Fake mode always uses a temporary folder.
- `GET` and `PUT /api/settings/workspaces` use `{ base, source }`; from the environment it is read-only. The placeholder in `apps/web/src/bold/BoldAddAgent.tsx:339` and the contract text use this value.
- The base must be absolute, owned by the user, and allowed by the same rules as a workspace. One from the environment is checked when an agent's folder is made in it.
- A new base applies to new agents. Existing agents keep their stored full path; nothing is moved.
- The forbidden list grows. Today: `~/.score`, `~/.ssh`, this Score's home and the Hermes homes (`workspace/policy.ts:110-120`, `start-server.ts:213`). Added: the journal folder, `~/.codex`, `~/.claude`, `~/.gemini`.

## 11. Moving from today's Score to v2
**A task of its own (RT.M), after R6 and before R7**, while Hermes is still there. It is not part of R7.

### 11.1 Rules that decide the method
- **v2 never upgrades a home that isn't its own (built in R2, before 0114 can run).** From R2 on, starting v2 on the folder of 3.x would upgrade its database, and 3.x would then refuse it (`db/migrate.ts:70-73`). That can happen by accident: `scripts/score` takes its folder from the installed service, else `~/.score` (`scripts/score:9-23`). So `initializeScoreState` judges the home before it writes anything there but its lock, from a read-only look at `score.db`: if 0114 isn't applied yet, the home must be new (no applied migration) or hold the file `v2-home` with its own installation id. Only a start of v2 writes that file: in a new home before its first migration, so that a start that was cut off can go on, and in an accepted home after its last one. `confirm-copy` doesn't write it: a copy of a v2 home brings 0114 along, and a confirmed copy of a 3.x home is still a 3.x home. A `copiedFrom` entry is not enough, because a 3.x home that was once made with `confirm-copy` has one too. Otherwise v2 stops with a plain message. While the installation is unresolved nothing is marked, and only a new home or one with 0114 starts. The present test home of v2 needs a switch once: `SCORE_V2_ACCEPT_HOME=<full path>`, which counts only if the path is this home. `service install` skips that name.
- **Never in place.** The untouched old home is the way back.
- **3.x migrations must be a prefix of v2's.** v2 checks name and checksum of each applied one (`db/migrate.ts:75-77`). If 3.x ever ships its own `0114`, v2 refuses the copy. So a 3.x migration means moving v2's numbers up and rebuilding v2's test data first.
- **The copy needs an identity of its own.** Unit names and the coding socket come from the installation id (`runtimes/coding/unit-names.ts:9-10`, `runtimes/coding/coding-socket-server.ts:50-51`). Two servers with one id would take each other's work for their own:

| How the copy is started | What happens (`installation-resolve.ts`) |
|---|---|
| New folder, **another journal root** | **Takes over the old id silently** (`:148-160`). Forbidden |
| Over the folder of v2's test data | Blocked, `id_conflict` (`:121-127`) |
| New folder, **the journal root of 3.x** | Blocked, `unconfirmed_path` (`:139-146`), until `confirm-copy`. **Used** |

`confirm-copy` gives a new id, brings the old journal evidence along and holds all agent work (`installation-confirm.ts:89-117`). It doesn't change the old home's entry, so 3.x can start again. It works only when the registry knows the source id (`:78-82`), hence the same journal root.

**To fix first:** `confirm-copy` leaves a restore marker, and `reset-history` archives the journal, the history marker and the launch folders, but not that marker (`history-reset.ts:72`). The first start then holds all agent work again (`domain/orchestration/fence-startup.ts:61-89`). `reset-history` must archive the marker as well.

### 11.2 Steps
`scripts/move-to-v2.mjs` does 3 to 8. Without `--apply` it only reports. It is rehearsed first **on a copy of the home and a copy of the journal folder**, because `confirm-copy` writes into the registry there. The rehearsal copy is never started in live mode.
1. In 3.x: pause the team and wait until nothing runs. The script refuses if a run is live or a coding launch is unsettled.
2. Stop 3.x and, with the owner's OK, the Hermes gateway, whose plugin writes into Score's folder. Keep copies of the unit file and `score.env`, then remove the service with 3.x's own `scripts/score service uninstall`.
3. Copy the whole home to a **new** folder, `sealing.key` included, or no stored secret opens. Compare checksums. Copy the knowledge vault to a dated backup.
4. `score installation confirm-copy` for the new folder, with the 3.x journal root.
5. Run v2's migrations on the copy, offline. From then on it has 0114, so v2 starts on it without `v2-home` or the switch.
6. `score installation reset-history` for the new folder: unfinished work is retired and the hold is lifted (`history-reset.ts:142-190`).
7. Convert (11.3), in one transaction.
8. Verify: the same counts of rooms, messages, jobs, runs and approvals as the source, and the same hash over the message text of every job that was finished in the source. Step 6 changes unfinished ones, so those are listed instead.
9. With the owner's OK, start Hermes with `SCORE_HOME` set to the new folder. Its plugin reads its token there and keeps waiting events there (`hermes-plugin/score_bridge/client.py:46-49`, `spool.py:40`); otherwise it goes on using the old folder and stops working when that is deleted.
10. Install the service from the v2 checkout with `SCORE_HOME` (the new folder), `SCORE_JOURNAL_DIR` (**the journal root of 3.x**, or v2 adopts the id with an empty journal and holds all work) and the ports and other `SCORE_*` settings of 3.x, so browser addresses and the Hermes bridge stay the same. `service install` takes them from the shell it runs in, not from the old file. The whole handover is (unverified) until the rehearsal.
11. Check by hand: an old Claude Code job, a Direct chat, a Hermes turn, a Codex turn, Reports, and that no agent work is held.

### 11.3 Claude Code and Antigravity agents

*RT.CC-10 (2026-12-24): Antigravity is no longer part of Score; what this document says of it is history. `past-programs.ts` in the contract keeps its name for stored rows.*
The script refuses unless the installation has a `copiedFrom` entry, so it can't run on the original.

| Data of such an agent | Result |
|---|---|
| `coding_agents` row | `removed_at` is set, as removal does now (`runtimes/coding/store.ts:163-167`); the row stays so old work keeps its name |
| Team list entry, MCP access, workspace assignments, room membership | Deleted |
| Runs, messages, tool calls, job and workflow records | Unchanged |
| Direct chat | Kept, read-only, in no list; it opens from search and from links |
| Recipes and schedules that name it | Turned off; the report lists the steps that need another agent |
| Its workspace folder and the CLIs' logins | Not touched |

### 11.4 Going back
| When | How |
|---|---|
| A step before 10 fails | Delete the new folder, start Hermes with the old `SCORE_HOME`, put the kept unit file and `score.env` back, then `systemctl --user daemon-reload` and `enable --now score`. The old home has not changed |
| After v2 ran | Stop v2, wait for its agents to end, remove its service, start Hermes with the old `SCORE_HOME`, and put the 3.x service back as above. Chats and jobs made in v2 stay in v2's folder and are **not** carried back |
| Vault, workspaces, Hermes | Shared by both, so v2's changes remain; the vault backup is there |

**The way back ends when R7 removes Hermes**, because 3.x needs it, or earlier when the owner deletes the old home. Both must never run at once: they would share ports, bridge and Hermes profiles.

## 12. Migrations and contract
### 12.1 SQL
0114 to 0117 were run in RT.R2-1 on a database with 0001–0113 and test rows, unchanged (`apps/server/test/score-runtime-migrations.test.ts`). The three of R3 were run in RT.R3-1 the same way; for `score_approvals` its test also compares columns, indexes and rows before and after (`apps/server/test/db-score-approvals.test.ts`).

`0114_model_prices.sql`, USD per million tokens. The current price is found as 6.2 says:
```sql
CREATE TABLE price_versions (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('models.dev', 'bundled', 'person')),
  sha256 TEXT NOT NULL, fetched_at TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('accepted', 'rejected')), reason TEXT,
  CHECK ((state = 'rejected') = (reason IS NOT NULL))
) STRICT;
CREATE TABLE model_prices (
  version_id INTEGER NOT NULL REFERENCES price_versions(id),
  provider TEXT NOT NULL, model TEXT NOT NULL, -- provider: the price list's name, or a provider id for a person's prices
  input_usd REAL NOT NULL CHECK (input_usd >= 0), output_usd REAL NOT NULL CHECK (output_usd >= 0),
  cache_read_usd REAL CHECK (cache_read_usd >= 0), cache_write_usd REAL CHECK (cache_write_usd >= 0), -- NULL: not known
  tier_above_tokens INTEGER CHECK (tier_above_tokens > 0), context_tokens INTEGER CHECK (context_tokens > 0),
  held INTEGER NOT NULL DEFAULT 0 CHECK (held IN (0, 1)), -- 1: the new price was odd, this is the old one
  PRIMARY KEY (version_id, provider, model)
) STRICT, WITHOUT ROWID;
```

`0115_model_providers.sql`:
```sql
CREATE TABLE model_providers (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 32 AND id NOT GLOB '*[^a-z0-9-]*' AND id NOT GLOB '*-origin'),
  kind TEXT NOT NULL CHECK (kind IN ('openai-compatible', 'anthropic', 'openai', 'google')),
  label TEXT NOT NULL, base_url TEXT NOT NULL, origin TEXT NOT NULL, -- origin is part of the seal's context
  is_local INTEGER NOT NULL DEFAULT 0 CHECK (is_local IN (0, 1)),
  pricing TEXT NOT NULL CHECK (pricing IN ('list', 'person', 'free', 'none')),
  key_sealed TEXT, key_last4 TEXT CHECK (length(key_last4) = 4),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT,
  CHECK ((key_sealed IS NULL) = (key_last4 IS NULL)), CHECK (removed_at IS NULL OR key_sealed IS NULL),
  CHECK (is_local = 1 OR base_url GLOB 'https://*')
) STRICT;
```

`0116_agent_profiles.sql`. A row that isn't removed decides the agent's engine. No rows are copied: Codex agents stay in `coding_agents`. `hermes` is not allowed yet: R2 never writes it, and a removed row with it would look like an id Hermes holds, so it would still take work. The task that lets an agent move to Hermes first tells those two apart, then adds the value by rebuilding the table:
```sql
CREATE TABLE agent_profiles (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '',
  engine TEXT NOT NULL CHECK (engine IN ('score', 'codex')), -- codex: the details are in coding_agents; hermes: not yet
  provider_id TEXT REFERENCES model_providers(id), model TEXT, effort TEXT,
  fallbacks TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(fallbacks) AND json_array_length(fallbacks) <= 3),
  sandbox TEXT NOT NULL DEFAULT 'docker' CHECK (sandbox IN ('docker', 'local')),
  network INTEGER NOT NULL DEFAULT 0 CHECK (network IN (0, 1)),
  workspace TEXT, imported_from TEXT CHECK (imported_from IS NULL OR json_valid(imported_from)),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT,
  CHECK (engine != 'score' OR (provider_id IS NOT NULL AND model IS NOT NULL))
) STRICT;
CREATE TABLE agent_profile_texts (
  agent_id TEXT NOT NULL REFERENCES agent_profiles(id),
  section TEXT NOT NULL CHECK (section IN ('persona', 'instructions')),
  revision INTEGER NOT NULL CHECK (revision > 0), -- goes up by one with each save; only the current text is kept
  text TEXT NOT NULL CHECK (length(CAST(text AS BLOB)) <= 262144),
  updated_at TEXT NOT NULL, PRIMARY KEY (agent_id, section)
) STRICT, WITHOUT ROWID;
```

`0117_score_transcripts.sql`; a compaction the person asks for gets its own run, so every paid call belongs to one:
```sql
CREATE TABLE score_sessions (
  agent_id TEXT NOT NULL, session_id TEXT NOT NULL,
  room_id TEXT NOT NULL REFERENCES rooms(id), job_id TEXT NOT NULL REFERENCES jobs(id),
  created_at TEXT NOT NULL, PRIMARY KEY (agent_id, session_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX score_sessions_job ON score_sessions(job_id);
CREATE TABLE score_entries (
  agent_id TEXT NOT NULL, session_id TEXT NOT NULL, seq INTEGER NOT NULL CHECK (seq > 0),
  run_id TEXT NOT NULL REFERENCES runs(id), turn_id TEXT, step INTEGER, -- turn_id is NULL only for a summary a person asked for
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool', 'summary')),
  parts TEXT NOT NULL CHECK (json_valid(parts)), -- real text without keys (redactKeys), not the chat's redaction
  covers_to INTEGER, created_at TEXT NOT NULL, rewound_at TEXT,
  PRIMARY KEY (agent_id, session_id, seq),
  FOREIGN KEY (agent_id, session_id) REFERENCES score_sessions(agent_id, session_id),
  CHECK ((role = 'summary') = (covers_to IS NOT NULL)), CHECK (covers_to IS NULL OR covers_to < seq),
  CHECK (role = 'summary' OR turn_id IS NOT NULL)
) STRICT;
CREATE INDEX score_entries_run ON score_entries(run_id);
CREATE TABLE model_calls (
  run_id TEXT NOT NULL, n INTEGER NOT NULL CHECK (n > 0), -- no foreign key: these rows outlive a pruned run
  purpose TEXT NOT NULL CHECK (purpose IN ('turn', 'compact')),
  provider_id TEXT NOT NULL, model TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('started', 'ok', 'rejected', 'failed', 'cancelled')), error_code TEXT,
  input_tokens INTEGER CHECK (input_tokens >= 0), cached_tokens INTEGER CHECK (cached_tokens >= 0),
  cache_write_tokens INTEGER CHECK (cache_write_tokens >= 0), output_tokens INTEGER CHECK (output_tokens >= 0),
  reasoning_tokens INTEGER CHECK (reasoning_tokens >= 0),
  cost_usd REAL CHECK (cost_usd >= 0), price_version INTEGER REFERENCES price_versions(id),
  cost_kind TEXT NOT NULL DEFAULT 'unknown' CHECK (cost_kind IN ('reported', 'estimated', 'unknown')),
  started_at TEXT NOT NULL, ended_at TEXT,
  PRIMARY KEY (run_id, n), CHECK ((cost_kind = 'unknown') = (cost_usd IS NULL)),
  CHECK (outcome = 'ok' OR cost_kind = 'unknown'), -- so a failed call is never $0
  CHECK (outcome = 'ok' OR (input_tokens IS NULL AND cached_tokens IS NULL AND cache_write_tokens IS NULL
    AND output_tokens IS NULL AND reasoning_tokens IS NULL)),
  CHECK (price_version IS NULL OR (input_tokens IS NOT NULL AND output_tokens IS NOT NULL)), -- a price needs known tokens
  CHECK (cost_kind != 'estimated' OR price_version IS NOT NULL OR cost_usd = 0)
) STRICT, WITHOUT ROWID;
```

`0118_score_approvals.sql` rebuilds `approvals`, because SQLite can't change a CHECK (pattern: `0088`). It keeps every column of `0005` and `0040:13` in order and all eight indexes in their latest form (`0040:19-26` replaced those of `0006`). The table has no trigger today; this adds the first, which a later rebuild must recreate. The trigger also holds what was asked (RT.R3-1): with only the choice fixed, a decided row could take the digest of another call, or another origin and then another choice. It also refuses a first choice on a row that has ended, which would have read as approved (review of RT.R3-1). `place` and `grant_text` are new and empty in older rows, so the copy names its columns. `target_kind` in `ApprovalRowSchema` (`domain/approval-store.ts:14`) gains the new value.
```sql
-- migrate: foreign_keys=off
CREATE TABLE approvals_new (
  id TEXT PRIMARY KEY,
  origin TEXT NOT NULL CHECK (origin IN ('score-run','gateway','kanban','score-agent')),
  stage TEXT NOT NULL CHECK (stage IN ('guardian','human')),
  target_kind TEXT NOT NULL CHECK (target_kind IN ('run_request','gateway_request','transport','kanban_grant','none','score_tool')),
  visible INTEGER NOT NULL DEFAULT 1,
  profile TEXT NOT NULL, session_key TEXT NOT NULL, run_id TEXT, request_id TEXT, transport_request_id TEXT,
  producer_id TEXT, producer_incarnation TEXT, gate_id TEXT, tool_call_id TEXT, turn_id TEXT, hook_session_id TEXT,
  surface TEXT NOT NULL, coalesced INTEGER NOT NULL DEFAULT 0, linked_to TEXT REFERENCES approvals(id),
  kanban_task_id TEXT, kanban_run_id INTEGER,
  command TEXT NOT NULL, command_digest TEXT, description TEXT NOT NULL, pattern_keys TEXT NOT NULL, choices TEXT NOT NULL,
  guardian_verdict TEXT CHECK (guardian_verdict IN ('approve','deny','escalate')),
  decision_choice TEXT CHECK (decision_choice IN ('once','session','always','deny')),
  decision_by TEXT CHECK (decision_by IN ('you','guardian','elsewhere','timeout','rule')),
  decided_at TEXT, closed_reason TEXT, closed_at TEXT, tool_outcome TEXT CHECK (tool_outcome IN ('ok','blocked','error')),
  phase TEXT NOT NULL CHECK (phase IN ('guardian_evaluating','escalated','human_pending','decided','executed','blocked','withdrawn','expired')),
  status TEXT NOT NULL CHECK (status IN ('pending','approved','denied','expired','withdrawn','unknown')),
  blocking TEXT, created_at TEXT NOT NULL, expires_at TEXT, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0,
  kanban_history_id TEXT,
  place TEXT, grant_text TEXT, -- score-agent: where the call runs ({kind, network, folder}), and what "session" covers, in words
  CHECK (place IS NULL OR (json_valid(place) AND json_extract(place, '$.kind') IS NOT NULL
    AND json_extract(place, '$.kind') IN ('docker','local')
    AND json_type(place, '$.network') IS NOT NULL AND json_type(place, '$.network') IN ('true','false')
    AND json_type(place, '$.folder') IS 'text')),
  CHECK ((origin = 'score-agent') = (target_kind = 'score_tool')),
  CHECK (origin != 'score-agent' OR (run_id IS NOT NULL AND request_id IS NOT NULL AND command_digest IS NOT NULL
    AND expires_at IS NOT NULL AND place IS NOT NULL AND grant_text IS NOT NULL AND (decision_choice IS NULL OR decision_choice != 'always')))
) STRICT;
INSERT INTO approvals_new (
  id, origin, stage, target_kind, visible, profile, session_key, run_id, request_id, transport_request_id,
  producer_id, producer_incarnation, gate_id, tool_call_id, turn_id, hook_session_id, surface, coalesced, linked_to,
  kanban_task_id, kanban_run_id, command, command_digest, description, pattern_keys, choices, guardian_verdict,
  decision_choice, decision_by, decided_at, closed_reason, closed_at, tool_outcome, phase, status, blocking,
  created_at, expires_at, updated_at, version, kanban_history_id
) SELECT
  id, origin, stage, target_kind, visible, profile, session_key, run_id, request_id, transport_request_id,
  producer_id, producer_incarnation, gate_id, tool_call_id, turn_id, hook_session_id, surface, coalesced, linked_to,
  kanban_task_id, kanban_run_id, command, command_digest, description, pattern_keys, choices, guardian_verdict,
  decision_choice, decision_by, decided_at, closed_reason, closed_at, tool_outcome, phase, status, blocking,
  created_at, expires_at, updated_at, version, kanban_history_id
FROM approvals;
DROP TABLE approvals;
ALTER TABLE approvals_new RENAME TO approvals;
CREATE UNIQUE INDEX approvals_request ON approvals(profile, session_key, request_id) WHERE request_id IS NOT NULL;
CREATE UNIQUE INDEX approvals_gate ON approvals(producer_incarnation, gate_id) WHERE gate_id IS NOT NULL;
CREATE INDEX approvals_transport ON approvals(producer_incarnation, transport_request_id) WHERE transport_request_id IS NOT NULL;
CREATE INDEX approvals_open ON approvals(phase, expires_at);
CREATE INDEX approvals_created ON approvals(visible, created_at, id);
CREATE INDEX approvals_links ON approvals(linked_to) WHERE linked_to IS NOT NULL;
CREATE UNIQUE INDEX approvals_kanban_denial ON approvals(
  kanban_task_id, COALESCE(kanban_history_id, ''), kanban_run_id, command_digest
) WHERE origin = 'kanban';
CREATE UNIQUE INDEX approvals_kanban_denial_no_run ON approvals(
  kanban_task_id, COALESCE(kanban_history_id, ''), command_digest
) WHERE origin = 'kanban' AND kanban_run_id IS NULL;
CREATE TRIGGER approvals_score_decided_once BEFORE UPDATE OF
  decision_choice, decision_by, closed_reason, origin, profile, session_key, run_id, request_id, command, command_digest,
  place, grant_text ON approvals
WHEN OLD.origin = 'score-agent' AND (OLD.decision_choice IS NOT NULL OR OLD.closed_reason IS NOT NULL)
  AND (NEW.decision_choice IS NOT OLD.decision_choice OR NEW.decision_by IS NOT OLD.decision_by
    OR (OLD.closed_reason IS NOT NULL AND NEW.closed_reason IS NOT OLD.closed_reason)
    OR NEW.origin IS NOT OLD.origin OR NEW.profile IS NOT OLD.profile OR NEW.session_key IS NOT OLD.session_key
    OR NEW.run_id IS NOT OLD.run_id OR NEW.request_id IS NOT OLD.request_id
    OR NEW.command IS NOT OLD.command OR NEW.command_digest IS NOT OLD.command_digest
    OR NEW.place IS NOT OLD.place OR NEW.grant_text IS NOT OLD.grant_text)
BEGIN
  SELECT RAISE(ABORT, 'a decided approval cannot change, nor a closed one');
END;
CREATE TABLE score_grants ( -- "session" decisions
  approval_id TEXT PRIMARY KEY REFERENCES approvals(id),
  agent_id TEXT NOT NULL, session_id TEXT NOT NULL, grant_key TEXT NOT NULL, created_at TEXT NOT NULL, ended_at TEXT,
  FOREIGN KEY (agent_id, session_id) REFERENCES score_sessions(agent_id, session_id)
) STRICT;
CREATE UNIQUE INDEX score_grants_live ON score_grants(agent_id, session_id, grant_key) WHERE ended_at IS NULL;
```

`0119_score_tools.sql`, the starts of tools and the sandboxes that may still be there:
```sql
CREATE TABLE score_tool_runs ( -- one row per tool that was started; no row: it never ran
  request_id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id), step INTEGER NOT NULL, call INTEGER NOT NULL,
  tool TEXT NOT NULL, digest TEXT NOT NULL CHECK (length(digest) = 64),
  allowed_by TEXT NOT NULL CHECK (allowed_by IN ('table', 'off', 'go_ahead', 'profile', 'approval', 'grant')),
  approval_id TEXT REFERENCES approvals(id),
  state TEXT NOT NULL CHECK (state IN ('started', 'ok', 'error', 'unknown')),
  started_at TEXT NOT NULL, ended_at TEXT,
  UNIQUE (run_id, step, call),
  CHECK ((allowed_by IN ('approval', 'grant')) = (approval_id IS NOT NULL)),
  CHECK ((state = 'started') = (ended_at IS NULL))
) STRICT;
CREATE UNIQUE INDEX score_tool_runs_once ON score_tool_runs(approval_id) WHERE allowed_by = 'approval';
CREATE INDEX score_tool_runs_approval ON score_tool_runs(approval_id) WHERE approval_id IS NOT NULL; -- for deletes
CREATE TABLE score_sandboxes ( -- a container or a local process, until it is known to be gone
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id), agent_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('docker', 'local')),
  container_id TEXT, pid INTEGER, process_start TEXT, -- start time from /proc, so a reused pid isn't ours
  created_at TEXT NOT NULL, gone_at TEXT,
  CHECK ((kind = 'docker') = (container_id IS NOT NULL)), CHECK ((pid IS NULL) = (process_start IS NULL))
) STRICT;
CREATE INDEX score_sandboxes_open ON score_sandboxes(agent_id) WHERE gone_at IS NULL;
CREATE INDEX score_sandboxes_run ON score_sandboxes(run_id); -- for deletes
```

`0120_mcp_servers.sql`. Removing a server or changing its address deletes the secret, and `auth` goes back to `none` with it:
```sql
CREATE TABLE mcp_servers (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 32 AND id NOT GLOB '*[^a-z0-9-]*'),
  label TEXT NOT NULL, url TEXT NOT NULL, origin TEXT NOT NULL, -- origin is part of the seal's context
  is_local INTEGER NOT NULL DEFAULT 0 CHECK (is_local IN (0, 1)),
  auth TEXT NOT NULL DEFAULT 'none' CHECK (auth IN ('none', 'bearer', 'header')),
  header_name TEXT, secret_sealed TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT,
  CHECK ((auth = 'none') = (secret_sealed IS NULL)), -- so deleting the secret sets auth back to 'none'
  CHECK ((auth = 'header') = (header_name IS NOT NULL)),
  CHECK (removed_at IS NULL OR secret_sealed IS NULL),
  CHECK (is_local = 1 OR url GLOB 'https://*')
) STRICT;
CREATE TABLE mcp_server_tools ( -- what the server listed last, and what the person said about each tool
  server_id TEXT NOT NULL REFERENCES mcp_servers(id), name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '', input_schema TEXT NOT NULL CHECK (json_valid(input_schema)),
  digest TEXT NOT NULL CHECK (length(digest) = 64), -- of name, description and schema: another one asks again
  level TEXT NOT NULL DEFAULT 'ask' CHECK (level IN ('run', 'ask', 'off')),
  changed_at TEXT, -- a new digest took back a person's 'run'; NULL again once the person chose
  read_only_hint INTEGER CHECK (read_only_hint IN (0, 1)), -- what the server says of itself: shown, never trusted
  seen_at TEXT NOT NULL, gone_at TEXT, PRIMARY KEY (server_id, name)
) STRICT;
CREATE TABLE mcp_server_agents ( -- the agents that may use the server
  server_id TEXT NOT NULL REFERENCES mcp_servers(id), agent_id TEXT NOT NULL, PRIMARY KEY (server_id, agent_id)
) STRICT, WITHOUT ROWID;
```

### 12.2 Contract additions
`docs/API-CONTRACT.md` changes first, in the task that builds each part. Since RT.R2-1 its section 23 and `packages/contract` are the text that counts for R2, and since RT.R3-1 its section 24 for R3; they add to the shapes below (`keyProblem`, `inUseBy`, `spendUnknownRuns`, a nullable `fetchedAt`, the requests of the briefs).
```ts
export const RuntimeSchema = z.enum(['hermes', 'claude-code', 'codex', 'antigravity', 'opencode', 'score']) // known
export const EngineSchema = z.enum(['hermes', 'score', 'codex']) // offered
export const OfferedCodingRuntimeSchema = z.enum(['codex'])
export interface EngineCapabilities {
  rooms: boolean; lead: boolean; worker: boolean; approvals: boolean; compact: boolean; memory: boolean; skills: boolean
  subagents: boolean; tasks: boolean; schedules: boolean; screen: boolean; quota: boolean; apiCost: boolean
  ownProviders: boolean // models come from /api/model-providers
  rewind: 'yes' | 'fresh' | 'no'
}
export declare const ENGINE_CAPABILITIES: Record<z.infer<typeof EngineSchema>, EngineCapabilities> // a constant (2.5), never sent
// AgentSummary gains `engine` (null: a removed engine); `runtime` stays for one release
export const ModelProviderSchema = z.object({
  id: z.string().regex(/^(?!.*-origin$)[a-z0-9]+(?:-[a-z0-9]+)*$/).max(32),
  kind: z.enum(['openai-compatible', 'anthropic', 'openai', 'google']),
  label: z.string().min(1).max(80), baseUrl: z.url(), local: z.boolean(), pricing: z.enum(['list', 'person', 'free', 'none']),
  key: z.object({ source: z.enum(['stored', 'environment']), last4: z.string().length(4) }).nullable(),
})
export const KeyReaderSchema = z.object({ agentId: AgentIdSchema, name: z.string(), engine: EngineSchema }) // named on the key screen
export const PutModelKeyRequestSchema = z.strictObject({ // the only new schema with a whole key, and it is a request
  key: z.string().min(16).max(512), password: z.string(),
  acceptReaders: z.array(AgentIdSchema), // must equal the current readers, else 409 with the new list
})
export const ModelChoiceSchema = z.object({ providerId: z.string(), model: z.string().min(1).max(200) })
const ProfileText = z.object({ text: z.string(), revision: z.int().nonnegative() })
export const AgentProfileSchema = z.object({ // Score agents; Codex and Hermes agents keep their own routes
  id: AgentIdSchema, name: z.string(), role: z.string(), persona: ProfileText, instructions: ProfileText,
  model: ModelChoiceSchema, effort: EffortWordSchema.nullable(), fallbacks: z.array(ModelChoiceSchema).max(3),
  sandbox: z.enum(['docker', 'local']), network: z.boolean(), workspace: z.string().nullable(),
})
export const PutProfileTextRequestSchema = z.strictObject({ text: z.string(), baseRevision: z.int().nonnegative() })
// Changing the engine: `packages/contract/src/engine-change.ts`
export const PriceStatusSchema = z.object({
  updateDaily: z.boolean(), source: z.string(), fetchedAt: z.iso.datetime(), stale: z.boolean(),
  held: z.int().nonnegative(), lastProblem: z.string().nullable(),
})
export const WorkspaceBaseSchema = z.object({ base: z.string(), source: z.enum(['environment', 'setting', 'default']) })
// ApprovalSchema.origin gains 'score-agent', and an optional `sandbox: { kind, network, folder }`. CostSourceSchema gains 'score'.
```
Routes (all writes need the paired browser): `GET/POST/PATCH/DELETE /api/model-providers`, `GET /api/model-providers/key-readers`, `PUT/DELETE /api/model-providers/:id/key`, `GET/PATCH /api/agents/:id/profile`, `PUT /api/agents/:id/profile/:section`, `GET/PUT /api/settings/prices`, `POST /api/settings/prices/check`, `GET/PUT /api/settings/workspaces`; in R3 `GET/PUT /api/agents/:id/engine`. Today's `/api/settings/providers/:id/key` keeps meaning Hermes until R7.

## 13. Invariants
These are planned proofs. Each row moves to `docs/invariants/v2-runtime.md`, with a real status, in the task that builds it.

| # | Invariant | Proof | Task |
|---|---|---|---|
| 1 | Every runtime value ever stored still parses | Test over every value that any CHECK in the migrations ever allowed | E1 |
| 2 | No Claude Code or Antigravity process starts, probes and usage lookups included | Test on the function that builds the command, through every entry route | E1 |
| 3 | Stop, decisions and answers go to the engine stored on the run, also after the agent changed engine | Property test: random engine changes and calls | R1b |
| 4 | Coding recovery never touches a Score run, nor the reverse | Test with one open run per runtime | R1b |
| 5 | A turn is admitted at most once, and a turn without a place survives a restart | Database: `score_turn_id` UNIQUE; test with 9 turns and a restart | R2 |
| 6 | A finished run never changes state | Existing guarded update; property test on the loop | R2 |
| 7 | No step is retried after visible text or a tool run | Property test: random events and errors | R2 |
| 8 | In every request, a tool call has exactly one result, also after a crash or `reset-history` | Property test on the request builder: cut the loop at every event, then build | R3 |
| 9 | No tool that needs a decision runs without a committed one for the same digest | Property test: random decisions, expiry, restarts; the fake tool records starts | R3 |
| 10 | A decided Score approval never changes | Database: trigger in `score_approvals`; delivery `approval_id` UNIQUE (`0005:54`) | R3 |
| 11 | A Score approval has run, request, digest and expiry, and never "always" | Database: CHECKs in `score_approvals` | R3 |
| 12 | An unknown tool, bad arguments or a failed check never run and never make a card; without a sandbox nothing runs | Exhaustive test of the gate table; types: a switch without default | R3 |
| 13 | The container options are exactly the fixed list | Property test: random folders and commands | R3 |
| 14 | A file tool can't leave the workspace through a link | Test with real links; static check that the server opens no workspace file for a tool | R3 |
| 15 | No registered key in a response, event, log, prompt, transcript, child environment or fixture, also before its first use | Property test: plant random keys from both sources, run routes and a turn, search all output | R2 |
| 16 | A key goes only to the provider and address it was given for | Property test for both sources: `sealer` contexts; environment keys with random address changes | R2 |
| 17 | **No agent on this machine can read a key** | Score and Codex: canary probe. **COUNTEREXAMPLE (OPEN): Hermes until R7, and Codex, which isn't confined (decision 198)** | R2, R3 |
| 18 | The address connected to is the address checked, and `web_fetch` reaches only public unicast addresses | Test with a resolver that changes its answer; property test over random addresses, mapped ones included | R3 |
| 19 | Unknown cost is never a number, and a report never shows a known part as the whole | Database: CHECKs on `model_calls`; exhaustive test over outcome × cost kind, a run without calls included; property test on run totals and the report function | R2 |
| 20 | A price update never changes a past run; a refused table or an odd price is never used | Property test: random versions between calls | R2 |
| 21 | Rewind then continue gives the same context as if the undone turns never happened | Property test: random turns, compactions, rewinds | R4 |
| 22 | Compaction never deletes, and neither it nor leaving out old turns splits a tool call from its result | Property test | R2, R4 |
| 23 | Fake mode opens no connection | Test with network functions that throw | R2 |
| 24 | The move changes no text of a finished job and leaves the source home as it was, with Hermes' plugin running against the new one | Test on a generated home with a bridge client: counts and hashes | RT.M |
| 25 | The copy from Hermes never writes to Hermes | Types: it gets a read-only part of the port | R7 |
| 26 | No id whose engine isn't Hermes reaches the Hermes port, as an argument, in a list or in a task body | Property test over every port method with random agents of each engine | R1b |
| 27 | An agent has exactly one engine, and only `engineOf` decides it | Types: one function; static check on comparisons and lookups | R1b |
| 28 | v2 never migrates a home that is neither new, nor marked by v2, nor accepted by its path | Exhaustive test over the kinds of home; the old file's hash is unchanged | R2 |
| 29 | Every model call has a stored row before it is sent | Property test: cut before, during and after each call; the fake provider compares | R2 |
| 30 | A reply that was cut off, or had an error part, is never stored as complete, and none of its tools run | Property test: cut every recorded stream at every event, for every adapter | R2 |
| 31 | Removing keys changes nothing else: text without a key stays byte for byte, and the write tool never adds `[redacted]` | Property test over source files and random text | R2, R3 |
| 32 | Every card that can be approved shows the whole call; no hidden part holds shell syntax | Property test: random commands with secrets in them | R3 |
| 33 | Score's rows never block deleting a room or an old orchestration | Test of both paths with a finished Score step and a grant | R2, R3 |
| 34 | After `confirm-copy`, `reset-history` and a start, nothing is held | Test in exactly that order | RT.M |

## 14. Open risks
| # | Risk | What we do |
|---|---|---|
| 1 | Hermes agents can read keys until R7 (5.3) | Accepted by the owner; the key screen names them |
| 2 | Codex doesn't work inside bwrap (linked worktrees; decision 198) | A stated exception on the key screen |
| 3 | The provider packages release often, with a new major about every six months, and were tested only with made-up replies | Exact versions, recorded fixtures, a live check in R2; the vendors' SDKs fit behind the same types |
| 4 | A hole in the kernel, bwrap or Docker breaks the sandbox | Accepted; said in Settings |
| 5 | A command plants files the person runs later (git hooks, package scripts) | Warning on the workspace page (RT.R3-16). An existing `.git/hooks` is covered in the sandbox and the file tools change nothing in `.git`, but a command can still set `core.hooksPath` |
| 6 | Text an agent reads persuades it to send workspace content out through an allowed host or MCP tool | Network off, a new host asks. Not fully solvable |
| 7 | The ported detector misses something or drifts from Hermes | Test list of commands; it isn't the wall |
| 8 | A new container per command may be slow **(unverified)** | Measure in R3; if needed one container per turn with the same options |
| 9 | 3.x ships a migration 0114 | The rule in 11.1 and a check in the release steps |
| 10 | Docker or the image is missing | Clear state in Settings; the image is pulled once, with the owner's OK |
| 11 | models.dev changes its format or terms | The strict parser refuses it; the old table and the bundled snapshot stay |
| 12 | With the network on, a sandboxed command reaches ports on this machine (5.3) | Off by default for Score agents, and the setting names the risk; always on for Codex, and its access text says so |
| 13 | A secret without a known shape reaches the provider and the transcript (8.1) | Said in Settings and the backup text |
| 14 | A system update changes bwrap or its AppArmor profile | The probe runs at every start; a failure turns `local` off |

## 15. What each task builds
| Task | Builds from this note |
|---|---|
| E1 | 2.4: known and offered lists, the refusal where commands are built |
| R1a | Moves only: `readRun`, `runDraft`, `runLifecycle` (3.6) and the approval rules leave `hermes/`; the audit of dead code |
| R1b | 2.2 without `agent_profiles`: `engineOf`, the registry, the guard, `isCodingRuntime`, the capability table (its screens are R1c); coding recovery narrowed; section 10 |
| R1c | After U1-7, web only: `ENGINE_CAPABILITIES` drives what is drawn; the web's engine comparisons are replaced |
| Before the R2 brief | The Codex checks of 5.3 |
| R2 | The home check (11.1) **first**; 0114–0117; `runtimes/confine/` with its probe (Codex stays outside it, decision 198); keys (5.1, 5.2, the key screen); the `fetch` wrapper; four providers (4); the text-only loop with places, `started` rows and recovery (3); leaving out old turns (8.2); `redactKeys`; costs, reports and the price job (6); profiles; delete and prune (8.3) |
| R3 | `score_approvals`; `score_tools` for tool starts, container ids and local sandbox processes (3.5, 7.3); `mcp_servers`; gate and card (7); Docker and local sandbox; the pinned client and `web_fetch`; MCP over http; hand-offs; leading; changing between Codex and Score (2.3) |
| R4, R5, R6 | Rewind, compaction, memory, skills and subagents; schedules and tasks; screens |
| RT.M | The move (11), with the `reset-history` fix |
| R7 | The copy from Hermes (9), then Hermes removed |

## 16. Working rules
Every brief repeats these and every review checks them (AGENTS.md, CLAUDE.md, decision 194).
1. Files stay under 450 lines, one job per file. One function per file where the repository says so. (AGENTS.md and CLAUDE.md don't say it for any folder today.)
2. The code map (`docs/CODEMAP.md`) is changed in the same change as the files.
3. Every bug ever fixed becomes a property test, or a named regression test where there is no input space. It is shown to fail without the fix and gets a row in `docs/bugs/v2.md`. Existing ones are never weakened.
4. Every implicit invariant is found and written down as a type, a constraint, an assertion or a property test, and is proven or given a counterexample, in `docs/invariants/v2-runtime.md`.
5. No persona names in code, fixtures, tests or screenshots; the neutral agents are `lead`, `builder`, `reviewer` and `designer`.
6. Dependencies are MIT, Apache-2.0, BSD or ISC only, with exact versions.

## Review log
Findings of `docs/reviews/2026-12-22-RT-runtime-adversarial.md`. All 42 are accepted; the ruling says how.

| # | Level | Ruling | Where |
|---|---|---|---|
| 1 | P0 | Accepted. Real text minus registered keys and strict key shapes; the write tool refuses new `[redacted]`. Shapes are stricter than `redact`'s, which also hit code | 8.1, 0117, inv. 15, 31 |
| 2 | P1 | Accepted. Home check in R2 before 0114; the service changes hands in the move | 11.1, 11.2, 11.4, inv. 28 |
| 3 | P1 | Accepted. What isn't fully shown can't be approved | 7.1, inv. 32 |
| 4 | P1 | Accepted. The provider test's rules are the rule; `interrupted` is incomplete; `length` runs no tools | 4.1, 4.2, inv. 30 |
| 5 | P1 | Accepted, `_ORIGIN` variant; address change refused while an environment key is set | 5.2, 0115, inv. 16 |
| 6 | P1 | Accepted. `service install` skips `SCORE_KEY_*` and says so; confinement is an allow list | 5.2, 5.3 |
| 7 | P1 | Accepted. One guard before the Hermes port; rules stored first | 2.2, 7.1, inv. 26 |
| 8 | P1 | Accepted. No foreign key on `model_calls`; prune deletes grants, entries and empty sessions | 8.3, 0117, inv. 33 |
| 9 | P1 | Accepted, and stricter: usage may be null; only an `ok` call can have a cost | 4.1, 6.1, 0117, inv. 19 |
| 10 | P1 | Accepted. One report function: known sum and number of unknown runs | 6.1, inv. 19 |
| 11 | P1 | Accepted, in the move's own task. `reset-history` archives the marker; the journal folder is named | 11.1, 11.2, inv. 34 |
| 12 | P2 | Accepted. `started` row before each request | 3.1, 3.5, inv. 29 |
| 13 | P2 | Accepted. R2 leaves out the oldest whole turns and says so; compaction stays in R4 | 8.1, 8.2 |
| 14 | P2 | Accepted. Hermes starts with the new home; the move is its own task before R7 | 11, inv. 24 |
| 15 | P2 | Accepted. No actions and no capability in R2; `actions.ts` in R3 | 3.1, 7.5 |
| 16 | P2 | Accepted. R1b reads only `coding_agents`; other runtimes there mean no engine | 2.2 |
| 17 | P2 | Accepted. One `engineOf`; the test covers lookups and the web | 2.1, 2.2, inv. 27 |
| 18 | P2 | Accepted. Preview of what the new engine can't do; refused until solved | 2.3, 9 |
| 19 | P2 | Accepted. The continuation ends in the same transaction. Built with the first engine change, not in R2 | 2.3 |
| 20 | P2 | Accepted. Place first, then admit; a waiting turn gives its place back | 3.1, 3.2, inv. 5 |
| 21 | P2 | Accepted. A check of its own; the turn ends with a notice | 6.3 |
| 22 | P2 | Accepted. Called `rejected`, because `refused` is a finish reason and an error code | 3.3, 6.1, 0117 |
| 23 | P2 | Accepted. A redirect to another host ends the call | 5.4 |
| 24 | P2 | Accepted. Public unicast only, after unmapping | 5.4, inv. 18 |
| 25 | P2 | Accepted. Create, commit, start | 7.3 |
| 26 | P2 | Accepted. `-i`, standard input, `HOME=/tmp`, `bridge`, empty `DOCKER_CONFIG`; no command-line MCP servers in R3 | 7.3, 7.5 |
| 27 | P2 | Accepted. Always an error result, never a card | 7.2, inv. 12 |
| 28 | P2 | Answered by measuring: systemd's options hide nothing here, bwrap works. Canary probe | 5.3, inv. 17 |
| 29 | P2 | Accepted. Every key registered at start and on save; two new shapes | 5.1, inv. 15 |
| 30 | P2 | Accepted. Gateway and repeating jobs paused first, as a separate step | 9 |
| 31 | P2 | Accepted. The request builder adds missing results; recovery saves the shown text | 3.1, 3.5, inv. 8 |
| 32 | P2 | Settled by cutting steer | 1, 3.4 |
| 33 | P2 | Accepted, all six rows | 2.4, 7.1, inv. 1, 2, 10, 16, 19, 24 |
| 34 | P3 | Accepted. `secretBody: true` on the key routes | 5.1 |
| 35 | P3 | Accepted. `failed`, `step_limit`, a sentence of its own | 3.2 |
| 36 | P3 | Accepted. All lists named; leads use the stored runtime | 6.1 |
| 37 | P3 | Accepted. Everything takes the registry and the guarded port | 2.1, 2.2 |
| 38 | P3 | Accepted. No such section; old chats open from search and links | 11.3 |
| 39 | P3 | Accepted. The current price is defined; odd prices are held per model | 6.2, 0114, inv. 20 |
| 40 | P3 | Accepted. Rehearsal on a copy of the journal folder too, never live | 11.2 |
| 41 | P3 | Accepted. (a) unknown effect named, (b) `durableTx`, (c) reply attached at admission | 3.1, 7.1 |
| 42 | P3 | Accepted, all four points | 5.4, 7.2, 3.5, 7.1 |

**What the review proposed to cut**

| Cut | Ruling | Where |
|---|---|---|
| 1. Codex agents in `agent_profiles` | Cut: no rows are copied. A profile row exists only after a change of engine, which happens in place | 2.3, 9, 0116 |
| 2. The `xai` kind | Cut; a preset of `openai-compatible` | 4.2 |
| 3. LiteLLM and the accept screen | Cut | 6.2 |
| 4. Capabilities on the wire | Cut; a constant in `packages/contract` | 2.5, 12.2 |
| 5. The local shell | Kept: bwrap works | 5.3, 7.4 |
| 6. Command-line MCP servers in R3 | Cut for R3 | 7.5 |
| 7. Steer | Cut | 1 |
| 8. The `node:https` client in R2 | Moved to R3 with invariant 18 | 5.4 |
| 9. Markdown export and old revisions | Cut: the prototype shows neither | 9 |
| 10. Recovery's step for missing results | Cut; the request builder does it | 3.5 |
