# RT.R3-1 - Foundation: tool types, contract, migrations 0118-0120

Read `RT.R3-0-overview.md` first, then RT-runtime 7.1, 12.1. **Written by the lead. Review: full** (migrations, approvals). Paths are under `apps/server/src/`.
**Order:** part A lands on `v2` now and lets 2-6 and 10 start. Part B is rehearsed now on its own branch and lands after R2-1, because `loadMigrations` refuses a gap in the numbers and `score_grants` points at a table of 0117. Part C lands with B.

## Part A: types, now (`runtimes/score/tools/`)

**1. `types.ts`**
```ts
export interface Place { sandbox: 'docker' | 'local'; network: boolean; folder: string } // folder: real path
export interface AskedCall { requestId: string; runId: string; step: number; call: number; name: string; args: unknown }
export type CheckedCall =
  | { tool: 'shell'; command: string; timeoutMs: number }
  | { tool: 'read_file'; path: string; offset: number; limit: number }
  | { tool: 'search_files'; pattern: string; path: string }
  | { tool: 'write_file'; path: string; text: string }
  | { tool: 'edit_file'; path: string; old: string; new: string }
  | { tool: 'web_fetch'; url: string }
  | { tool: 'mcp'; serverId: string; origin: string; name: string; toolDigest: string; args: Record<string, unknown> } // toolDigest: of the tool the model was shown
  | { tool: 'own'; name: string; args: Record<string, unknown> }
export interface ToolResult { state: 'ok' | 'error' | 'unknown'; text: string } // unknown: started, and nobody can say whether it was done
export interface ToolRunner { run(allowed: Allowed, signal: AbortSignal): Promise<ToolResult> }
```
`requestId` is `<runId>:<step>:<call>`. A `switch` over `tool` has no default, so a new kind fails to compile until each place handles it.

**2. `allowed.ts`**, the only door:
```ts
export interface Allowed { readonly call: CheckedCall; readonly place: Place; readonly digest: string; readonly requestId: string; readonly runId: string; readonly agentId: string }
export function allow(facts: …): Allowed           // only runtimes/score/gate.ts may import it
export function take(allowed: Allowed): CheckedCall // every runner's first line
```
`Allowed` carries a private symbol, so an object literal doesn't compile. `allow` freezes a deep copy and puts it in a `WeakSet`. `take` throws when the object isn't in the set, and removes it: one permission, one run. The call that runs is the copy, never the caller's object.

**3. `sandbox.ts`**, types only:
```ts
export type SandboxProgram = { kind: 'shell'; command: string } | { kind: 'files'; request: FileRequest }
export type SandboxEnd = { kind: 'exited'; code: number; out: Buffer; err: Buffer; cut: boolean }
  | { kind: 'timeout' | 'stopped'; out: Buffer; err: Buffer } | { kind: 'unavailable' }
export interface Sandbox { run(req: { requestId: string; runId: string; agentId: string; place: Place; program: SandboxProgram
  timeoutMs: number; signal: AbortSignal }): Promise<SandboxEnd> }
```
**Shared pieces, so that 2, 3, 5 and 6 don't wait for each other:** `file-request-types.ts` (`FileRequest`, `FileAnswer` and `FileErrorCode` as in `RT.R3-5-file-tools.md`); `domain/engine/command-check/types.ts` (`CommandCheck` as in `RT.R3-3-command-check.md`); `host-key.ts`: `hostKeyOf(url: string): string | null`, scheme, lower-case punycode host and port, null for anything but http and https.
**4. `names.ts`**: `modelName(name)` turns `orch.start` into `orch_start` and an MCP tool into `mcp_<server>_<tool>`, only `[A-Za-z0-9_-]`, at most 64 characters; `nameTable(names)` maps back and gives a second tool that would get the same name a suffix from its hash. A name outside the table is an unknown tool. The table holds each MCP tool with its address and digest as they were when the model was shown it, and gives them back.
**5. `limits.ts`**: 50 steps, 16 calls per step, shell 120 s and at most 600 s, result 65,536 bytes, card 2048 bytes, approval 1 h, web 5 MB and 30 s, arguments 256 KB.

A static test: `allow` is imported by `gate.ts` alone, which may call it and neither export it nor hand it on; the first statement of every `run` of a `ToolRunner` is an unconditional `take(<its parameter>)`.

## Part B: migrations, rehearsed now

**`0118_score_approvals.sql`**: the SQL of design 12.1, unchanged unless the rehearsal shows a fault; then fix the design text and the file together.

**`0119_score_tools.sql`**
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
CREATE TABLE score_sandboxes ( -- a container or a local process, until it is known to be gone
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id), agent_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('docker', 'local')),
  container_id TEXT, pid INTEGER, process_start TEXT, -- start time from /proc, so a reused pid isn't ours
  created_at TEXT NOT NULL, gone_at TEXT,
  CHECK ((kind = 'docker') = (container_id IS NOT NULL)), CHECK ((pid IS NULL) = (process_start IS NULL))
) STRICT;
CREATE INDEX score_sandboxes_open ON score_sandboxes(agent_id) WHERE gone_at IS NULL;
```
**`0120_mcp_servers.sql`**: `mcp_servers(id, label, url, origin, auth 'none'|'bearer'|'header', header_name, secret_sealed, created_at, updated_at, removed_at)`; `mcp_server_tools(server_id, name, description, input_schema, digest, level 'run'|'ask'|'off' DEFAULT 'ask', seen_at, gone_at)`, key (server, name); `mcp_server_agents(server_id, agent_id)`. CHECK: a sealed secret exists exactly when `auth` isn't `none`; `header_name` exactly for `header`.

**The rehearsal** (`apps/server/test/db-score-approvals.test.ts`, no real database, no copy of one): build 0001-0113 in memory, fill `approvals` with a row for every pair of origin and target kind the old CHECKs allow, links between rows, deliveries in every state and `kanban_history_id`. Until R2-1 lands, the test creates empty stand-ins for `score_sessions`; then it runs the real chain. Compare before and after:
- `SELECT *` of `approvals` and `approval_deliveries` equal, column order included; the eight index definitions equal as text; `foreign_key_check` empty; the time for 100,000 rows reported.
- Each new CHECK refuses its bad row. The trigger: a decided `score-agent` row can't change choice or decider; the other origins still can.
- A row that ended without a choice can't get one (review, finding 2). `place` (JSON: kind, network, folder) and `grant_text` are required for `score-agent` and fixed with the decision (finding 4); an older row has neither.

## Part C: contract (doc first, then `packages/contract`)
- An older tab skips an approval it can't read, counts it and offers a reload; the same when the server's `contract` is higher (finding 6).
- `ApprovalSchema`: `origin` gains `score-agent`; optional `sandbox: { kind: 'docker' | 'local' | null, network: boolean, folder: string | null }`, `grant: string | null` (what "for this session" would cover, in words) and `expiresAt` when it isn't there yet.
- `PatchAgentProfileRequest` gains `sandbox?`, `network?`, `workspace?`, `password?`; `password` is needed for `sandbox: 'local'` and for `network: true`.
- `EngineChangePreviewSchema` (12.2) plus `instructions: { text, bytes, limit } | null`; `PutEngineRequest = strictObject({ engine: 'score' | 'codex', model?, confirm: z.literal(true), password? })`; the answer `EngineChanged { engine, reset, taken }`.
- `McpServerSchema`, `McpToolSchema`, create, patch and test requests; the secret is only in a request, and answers carry `hasSecret`. The password is needed for a secret, a new address and `local: true`.
- `SandboxStatusSchema { docker: { ready, reason }, local: { ready, reason } }`, `GET /api/settings/sandbox`. Raise `CONTRACT_VERSION`.

## Tests
Part A: an object made by hand, by spread, by JSON and by `structuredClone` is refused by `take`; a second `take` is refused; changing the caller's arguments after `allow` changes nothing. **Property:** `nameTable` is one to one over random names and always valid. Part B: above; extend `db-constraints.invariants.test.ts` and `db-schema.invariants.test.ts` with the new kinds and tables, weaken nothing. Part C: schema cases, no secret in any answer schema.

## Invariants
13 #10 and #11 (PROVEN (database)). `R3-1a`: only the gate can make a permission, and one permission runs one tool (PROVEN (static check), with the runtime test). `R3-1b`: a single approval starts at most one tool (PROVEN (database)). `R3-1c`: the rebuild loses no row, column or index (PROPERTY-TESTED). `server-contract.md` rows 62 and 63 are extended, not replaced.

## Bugs that could come back
A CHECK that lacks a new value, and the rebuild for it (`fixed-bugs-4` #81); a value the database accepts and the code can't read (`docs/bugs/v2.md` row 31); applied-migration checksums: a landed file never changes again.

## Out of scope
Any behaviour: no gate, no route, no runner.

**Done when** 2-6 and 10 compile against part A, and 0118 passes the rehearsal on the full chain.

**Rules:** the block at the end of `RT.R3-0-overview.md`, word for word.
