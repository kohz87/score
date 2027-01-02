# Score API contract (v0)

The **only** interface between `apps/web` and `apps/server`. The front end must not call anything else (no
Hermes URLs, no files). Types are written in TypeScript notation. The executable source of truth is
`packages/contract` (zod), which must match this document. Change this doc first, then the schemas, then both
sides, in the same PR.

Conventions

- Base path `/api`. JSON in and out, UTF-8. Times are ISO-8601 strings (UTC). IDs are opaque strings.
- Every mutating request (`POST`/`PUT`/`PATCH`/`DELETE`) must send `X-Score-Client: web` (CSRF guard) and may send
  `Idempotency-Key`. Replays with the same key return the first response.
- Endpoints marked **H** are _human decisions_: they also require the paired session cookie (`score_session`,
  HttpOnly, SameSite=Strict, see §3). Without it they return `401 not_paired`. (ARCHITECTURE D7.1)
- Errors: HTTP 4xx/5xx with `{ "error": { "code": string, "message": string, "details"?: unknown } }`.
  Common codes: `bad_request`, `not_found`, `conflict`, `not_paired`, `hermes_unavailable`, `hermes_unsupported`,
  `feature_disabled` (compatibility gate), `forbidden`, `https_required` (426, plain HTTP in remote mode).
- `GET /api/health` gives the server's `contract` number. A tab built for a lower one offers a reload. An approval a tab can't read is
  skipped and counted, never the reason to drop the others; the tab says so and offers the same reload.
- Snapshot endpoints (marked **S**) return `asOfSeq: number`, read in the same transaction as the data. Each
  cached query keeps its own `asOfSeq` and applies only stream events with `seq > asOfSeq` (resync rules in §2).
- Lists are cursor-paginated: `?limit=50&cursor=<opaque>` → `{ items: T[], nextCursor: string | null }`.

---

## 1. Shared types

What an engine can do is a constant, `ENGINE_CAPABILITIES` in `packages/contract/src/engines.ts` (RT.R1b): one row per `Engine`,
never sent. A call that needs something the agent's engine lacks is `409 unsupported`, naming the engine. Older answers stay as they were: a task for a coding agent is `422 unsupported` (see
Coding agents), and the two bot-screen reads and `GET …/runs-on` say so in their own sections.

```ts
type AgentId = string // = Hermes profile name
type Shape =
  | 'circle-dot'
  | 'triangle'
  | 'diamond'
  | 'square'
  | 'hexagon'
  | 'star'
  | 'pill'
  | 'cross'
  | 'cloud'
  | 'cylinder'
  | 'heart'
  | 'drop'
  | 'bolt'
  | 'moon'
  | 'leaf'
  | 'blob'
  | 'shield'
  | 'octagon'
  | 'bubble'
  | 'gem'
  | 'ball'
  | 'flower' // ball and flower: 2.2.0
type AgentStyle = { color: string /* #RRGGBB */; shape: Shape }
type AgentStatus =
  'idle' | 'working' | 'waiting' /* on a human */ | 'paused' | 'offline' | 'up-next'

type AgentSummary = {
  id: AgentId
  name: string
  role: string /* "Leads the team" */
  style: AgentStyle
  status: AgentStatus
  activity: string | null /* "Re-reading the read layer" */
  model: { id: string; label: string } | null
  served: boolean /* gateway serves this profile; false → can't start runs */
  engine?:
    | Engine
    | null /* RT.R1b: who runs its new turns; null = an engine this version doesn't run (the agent shows and can be
              removed, never runs). The server always sends it; absent only in events stored before it existed: then look it up in the list, never read it as Hermes */
  runtime?: Runtime /* PLAN 7.2; absent = 'hermes'. Stays for one release; prefer `engine` */
  runtimeNote?: string /* coding agents: "Claude Code · Uses your Claude plan quota …" for the card */
}
type Runtime =
  | 'hermes'
  | 'claude-code'
  | 'codex'
  | 'antigravity' /* a past program (RT.CC-10): stored rows only */
  | 'opencode'
  | 'score' /* known: every value a stored row may hold; this list only grows */
type Engine = 'hermes' | 'score' | 'codex' /* offered: what an agent may run on ('score' from R2) */
type CostKind = 'reported' | 'estimated' | 'unknown'

type Ref =
  // what an item points at, for "Open in…" links
  | { kind: 'room'; roomId: string }
  | { kind: 'task'; taskId: string }
  | { kind: 'run'; runId: string }
  | { kind: 'brief'; briefId: string }

type ApprovalChoice = 'once' | 'session' | 'always' | 'deny'
type Approval = {
  id: string /* Score operation id */
  origin: 'score-run' | 'gateway' | 'kanban' | 'score-agent' /* score-agent: a tool of Score's own agent (§24) */
  phase:
    | 'guardian_evaluating'
    | 'escalated'
    | 'human_pending'
    | 'decided'
    | 'executed'
    | 'blocked'
    | 'withdrawn'
    | 'expired'
  linkedTo:
    string | null /* guardian stage → the human approval it escalated into (UI shows that one) */
  status: 'pending' | 'approved' | 'denied' | 'expired' | 'withdrawn' | 'unknown'
  actionable: boolean /* false = no exact target captured; answer on the originating surface */
  agentId: AgentId
  title: string /* "Can I install a package?" */
  command: string /* redacted (two layers) */
  cwd: string | null
  description: string /* why it was flagged / which rule */
  choices: ApprovalChoice[] /* kanban: ['once','always','deny']; score-agent: never 'always' */
  sandbox?: { kind: 'docker' | 'local' | null; network: boolean; folder: string | null } /* score-agent: where it would run; kind null: not known */
  grant?: string | null /* score-agent: what 'session' would cover, in words; without it 'session' isn't offered */
  program?: { name: string; words: string | null; hides: boolean } /* score-agent: the coding program that asks (§24) */
  list?: ApprovalList /* score-agent: a connector's tool: its calls, or its server's own question (§24, "A connector asks") */
  createdAt: string
  expiresAt: string | null
  decision: {
    choice: ApprovalChoice
    by: 'you' | 'guardian' | 'elsewhere' | 'timeout' | 'rule'
    at: string
  } | null
  delivery: 'none' | 'intent' | 'delivering' | 'applied' | 'not_pending' | 'failed' | 'unknown'
  blocking: string /* "Nothing else is blocked; reviewer keeps going" */ | null
  refs: Ref[]
}

type TaskColumn = 'planned' | 'working' | 'in_review' | 'needs_you' | 'done'
type TaskSummary = {
  id: string
  key: string /* "T-114" */
  title: string
  column: TaskColumn
  by?: 'score' | 'hermes' /* who keeps it; absent: hermes (§7) */
  hermesStatus: string /* the status word: triage|todo|scheduled|ready|running|blocked|review|done|archived */
  assignee: AgentId | null
  reviewer: AgentId | null
  roomId: string | null
  badge: {
    kind: 'changes_requested' | 'starts_after' | 'blocked' | 'needs_you' | 'triage'
    label: string
  } | null
  progress: number | null /* 0..1 while working */
  elapsedSec: number | null
  note: string | null /* "after stream", "tomorrow", "queued", "Wants to install ws@8" */
  start?: TaskStart /* how it starts (decision 229): only of a task Score keeps that hasn't begun; absent once it runs or is over */
  began?: 'schedule' | 'outside' /* only of a task Score keeps: no person began it, but a time or something outside, or the task before it was begun so */
  updatedAt: string /* later after every edit, also of two in one millisecond */
}
type TaskStart = {
  wanted: boolean /* somebody started it: it goes by itself once nothing holds it */
  at: string | null /* not before this time */
  timezone: string | null /* the zone it was chosen in */
  by: AgentId | 'you' | null /* who set the time or the tasks */
  rule: 'done' | 'ended'
  after: { id: string; key: string; state: 'open' | 'idle' | 'look' | 'stuck' }[] /* what it still waits for */
  late: string | null /* it was due then, Score couldn't start it, and the person is asked */
}
type TaskWhen =
  | { kind: 'now' }
  | { kind: 'myself' }
  | { kind: 'wait'; at?: string; timezone?: string; after?: string[] /* ≤ 20 */; rule?: 'done' | 'ended' } /* a time, tasks or both */
type TaskStep = { id: string; text: string; done: boolean }
type TaskActivity = { at: string; agentId: AgentId | 'you' | null; text: string }
type TaskDetail = TaskSummary & {
  body: string
  createdBy: string
  steps: TaskStep[]
  activity: TaskActivity[]
  pendingApproval: Approval | null
  dependsOn: string[]
  blocks: string[]
  runIds: string[]
  completedAt?: string | null /* when it was done, always sent for Score's; "Made today" uses it, not updatedAt */
  briefId?:
    string | null /* newest brief Score linked this task to; run links open /runs/:briefId */
}

type Room = {
  id: string
  name: string /* "#dashboard-mvp" */
  kind: 'room' | 'direct'
  leadAgentId: AgentId | null /* unaddressed messages go here */
  members: AgentId[]
  unread: number
  /* Members busy in this room right now (PLAN 10.11): a reply of theirs in this room is still streaming (thinking or
     writing), or an approval of theirs is pending and actionable and tied to this room (or tied to no room). Sorted by id.
     Before 1.12.2 this was "agents that wrote here in the last 10 minutes". */
  activeAgents: AgentId[]
  channels: { platform: string; label: string }[]
}

type SubagentSummary = {
  status: 'running' | 'done' | 'failed'
  description: string | null
  subagentType: string | null
  toolCalls: number | null
  durationMs: number | null
  totalTokens: number | null
}
/* PLAN 8.7, coding agents' sub-agents: a coding agent's own tool calls carry `callId` (the CLI's call id). A call a sub-agent
   made carries `parentCallId` = the `callId` of the Agent call that started it, and the Agent call carries `subagent` (its status
   is the sub-agent's own, never the turn's). All three are optional: Hermes agents and older rows omit them and render flat.
   `parentCallId` is trusted only when a part with that `callId` exists in the same reply; otherwise the part renders flat.
   `LogLine` (Flow's step log, §briefs) gains the same three optional fields on `kind: 'tool'` lines. */
type MessagePart =
  | { kind: 'text'; text: string; via?: 'mcp' | 'telegram'; strangers?: true; toTelegram?: 'waits' | 'sent' | 'ended' | 'unknown'; lostReply?: true } // lostReply: written in Telegram as a reply to a message Score no longer knows, so it went to the usual chat (§32); toTelegram: an agent wrote it to the person in Telegram, and how that went (§32); strangers: words of others the person passed on (§32): they name no agent, and an edit of the message keeps them; via: posted by an agent through Score's MCP server (§13), tagged "via MCP"; or written by the person in Telegram (§32)
  | { kind: 'plan'; lanes: { agentId: AgentId; blocks: LaneBlock[] }[]; briefId: string }
  | { kind: 'tools'; summary: string /* "Ran 6 commands and edited 2 files" */; runId: string }
  | {
      kind: 'tool'
      tool: string
      args: string
      result: string | null
      status: 'running' | 'ok' | 'error'
      callId?: string
      inBox?: true /* the command ran in the closed box of its turn (decision 266) */
      parentCallId?: string
      subagent?: SubagentSummary
      sources?: WebSource[] // the pages a web search rests on (§24)
    } // one tool call (5.25); 8.7: see below
  | { kind: 'thinking'; text: string } // reasoning text, collapsed in the UI (5.25)
  | { kind: 'file'; path: string; added: number; removed: number }
  | {
      kind: 'image'
      mediaId: string
      saved?: { agentId: AgentId; path: string; folder?: WorkFolder }[] // for coding agents: where its file is
      missed?: { agentId: AgentId; name: string; why: string }[] // coding agents that didn't get it
    } // an uploaded image, served by GET /api/media/:mediaId
  | {
      kind: 'document'
      mediaId: string
      name: string
      contentType: string
      size: number
      saved?: { agentId: AgentId; path: string; folder?: WorkFolder }[]
      missed?: { agentId: AgentId; name: string; why: string }[] // agents for which it couldn't be saved
    } // an uploaded PDF/DOCX/XLSX/text file (5.30; `file` is taken by changed files)
  | { kind: 'workspace'; agentId: AgentId; path: string } // a reference to a workspace file, not a copy (5.30)
  | { kind: 'approval'; approvalId: string }
  | { kind: 'goal'; goalId: string } // section 34; only in a message of the person
  | { kind: 'goal_note'; goalId: string; round: number | null } // section 34; only from Score: a round that is over, null: the end
  | { kind: 'review'; verdict: 'approved' | 'changes_requested'; taskId: string | null }
  | { kind: 'summary'; coversUntil: MessageId; text: string; stale?: boolean; edited?: boolean } // room summary (7.4a)
type Message = {
  id: string
  roomId: string
  author: { kind: 'you' } | { kind: 'agent'; agentId: AgentId; name?: string } // `name`: only in message reads, when a Score or coding agent was removed (it is in no list of agents)
  to: AgentId[]
  parts: MessagePart[]
  createdAt: string
  streaming: boolean
  progressAt?:
    | string
    | null /* streaming agent replies: last sign of life from the run (text, tool, reasoning, approval); absent = createdAt. The web shows "Waiting for the model" after 60 s without it. */
  quietSince?:
    | string
    | null /* streaming replies of Codex and Claude Code (RT.CC-10): the server's time since which the program has sent nothing while no step is open; null while one is, or while the turn waits. The web says "Nothing from Codex for 3 min" once CODING_QUIET_AFTER_MS (2 min) have gone by since, by the server's clock (`Date` of its answers). */
  goesOn?: boolean /* decision 277: this reply ended here, and the same turn went on in a newer message below what the person wrote meanwhile. The web says "Goes on below."; absent on every other message */
  beganAbove?: boolean /* decision 277: a later part of such a reply; the card of the files its whole turn changed stands under the newest part. Absent on every other message */
  refs: Ref[]
  speed?: {
    ttftMs: number | null
    tokensPerSecond: number | null
    outputTokens: number | null
  } | null /* 3.10.0, agent replies: figures of the run behind it, set once the reply finished; any figure Score did not measure is null, never guessed. ttftMs = first reply text minus run start (or the CLI's own ttft_ms); tokensPerSecond = output tokens / (run end minus first reply text), only for spans of 0.5 s or more; averaged over the whole reply, tool time included (and reasoning tokens on Hermes). */
}

type LaneBlock = {
  id: string
  label: string
  state: 'done' | 'working' | 'planned' | 'waiting'
  start: string
  end: string | null /* null = open-ended */
  taskId: string | null
  runId: string | null
  /* task = a task or any other exact run; brief = a run answering a chat message whose brief has tasks or a plan;
     chat = plain chat replies of one agent, merged into ONE block when less than 5 minutes apart (`id` `chat:<first run>`,
     `runId` null once it covers more than one reply). Task and brief blocks are never merged. Absent in old stored plan
     blocks = task. */
  kind: 'task' | 'brief' | 'chat'
  count?: number /* chat bands: replies covered */
  /* Kanban attempt blocks only (5.17a-1, SCORE_KANBAN_ATTEMPTS=1): `id` is `attempt:<kr id>`, `runId` is null. */
  attemptId?: string
  observationEndedAt?:
    string | null /* observation stopped here; the block ends here, nothing after counts */
  provenance?: 'proven' | 'partial' /* partial = the claim could not be proven */
  order?: [startedAt: string, upstreamAttemptId: number] /* clients sort by this, never by `id` */
}
type RunSummary = {
  id: string
  agentId: AgentId
  origin: 'score' | 'kanban' | 'gateway' | 'cron'
  status:
    | 'queued'
    | 'running'
    | 'waiting_for_approval'
    | 'completed'
    | 'failed'
    | 'cancelled'
    | 'interrupted'
  startedAt: string
  endedAt: string | null
  model: string | null
  toolsUsed: string[]
  tokens: { input: number; output: number } | null
  costUsd: number | null
  runtime?: Runtime /* PLAN 7.2; absent = 'hermes' */
  costKind?: CostKind /* coding agents only: 'estimated' = API-price equivalent (a subscription isn't billed per token); 'unknown' = the CLI gave no cost, costUsd is null. `costUsd` is this run's share: the CLI says the total of its session (RT.U1-36) */
  refs: Ref[]
  gaps: { from: string; to: string | null; reason: string }[] /* unrecoverable intervals */
}
type Handoff = {
  id: string
  from: { agentId: AgentId | null; blockId: string } /* null = the Unattributed lane (5.17a-1) */
  to: { agentId: AgentId | null; blockId: string }
  kind: 'handoff' | 'review' | 'sent_back'
  at: string
}

/* Kanban attempts (PLAN 5.17a-1; everything below exists only with SCORE_KANBAN_ATTEMPTS=1, default off). An attempt
   is Score's own record of one claim-to-close stretch of a Kanban task. It is not a RunSummary: tools, session and model
   are not observed (null, never []). Unknown is explicit everywhere: a null agent is the Unattributed lane, never the
   task's current assignee. */
type TaskRef = {
  taskId: string
  historyId: string /* the board lineage ("history") the task id belongs to */
  current: boolean /* only `current` refs may allow actions; the task board itself was removed in 11.11b */
}
type AttemptSummary = {
  id: string /* opaque `kr_<uuid>`: never parsed, never sorted by */
  kind: 'kanban'
  agentId: AgentId | null /* the frozen claim profile */
  role: 'implementer' | 'reviewer' | null /* from the claim event, never the current assignee */
  status:
    | 'running'
    | 'completed'
    | 'failed'
    | 'blocked'
    | 'review_handoff'
    | 'changes_requested'
    | 'ended_unknown'
  closureReason: string | null
  startedAt: string
  endedAt: string | null
  observationEndedAt:
    string | null /* observation stopped before the attempt ended: a boundary, never an end time */
  evidence: 'proven' | 'partial'
  taskId: string /* = task.taskId */
  task: TaskRef
  order: [startedAt: string, upstreamAttemptId: number] /* the only valid sort key */
  refusedUpdates: number /* contradicting observations Score refused */
  tools: null
  session: null
  model: null
}
type AttemptDetail = AttemptSummary & {
  taskSnapshot: {
    title: string /* <= 300 */
    status: string
    assignee: string | null
  } | null /* as last observed */
}
type WorkItem = { kind: 'run'; run: RunSummary } | { kind: 'attempt'; attempt: AttemptSummary }
```

## 2. Stream

### `GET /api/stream?since=<seq>&epoch=<epoch>`, `text/event-stream`

- **Paired browsers only, in every mode** (RT.U1-30): the events hold what people and agents write. Without a paired session the
  answer is `401 not_paired` before anything else of the stream, no `stream.hello` either. Signing out, revoking and the end of a
  session close its open streams (on this computer an ended session within the hour). The page then asks `GET /api/session` and,
  when that says `paired: false`, goes to `/pair`.
- Resume with the `Last-Event-ID` header (wins over `since`). `epoch` is the value from the last `stream.hello`
  the client saw. The first connection has no epoch yet, so the client **manages reconnects itself**:
  close the EventSource on error and open a new one with `?since=<lastSeq>&epoch=<epoch>` (backoff 0.5–10 s).
  A cursor without an epoch is treated as foreign (→ `stream.reset` with reason `epoch`). A fresh connection
  sends neither and gets live events from the head.
- **Durable events**: `id: <seq>`, `event: <type>`, `data: <envelope json>`. `seq` is strictly increasing; gaps
  are allowed. Nothing between replay and live is lost or duplicated (server-side subscription fence).
- **Control frames** (`stream.hello`, `stream.reset`) have **no `id:`**. Comment heartbeat every 15 s (`: hb`).
- A single event too large to send (frame over 8 MiB; completion `parts` over 256 KiB are omitted at the source) is replaced on the wire by `stream.reset` reason `pruned`, live and in replay, so a reconnect cannot loop on it.
- `stream.hello` is always first and carries the log `epoch`. The server sends `stream.reset` instead of replaying
  when the cursor's epoch differs, the cursor is older than retention, or it is ahead of the head.
- Slow clients are disconnected (byte budget / write timeout); they reconnect with `Last-Event-ID`.
- **Client resync**: on `stream.reset`, and whenever a query refetches, buffer events; replace the cached snapshot;
  then apply buffered events with `seq > that query's asOfSeq`. Ignore responses from superseded fetches.

Envelope (`data`): `{ seq: number; ts: string; type: string; data: object }`

| type                    | data                                                                                                                                                                                                                                                                                                                                | Consumers                                                                                                 |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `stream.hello`          | `{ epoch: string, headSeq: number, mode: 'live'\|'fake', system: SystemStatus }` (no id)                                                                                                                                                                                                                                            | all                                                                                                       |
| `stream.reset`          | `{ reason: 'pruned'\|'epoch'\|'future_cursor' }` (no id)                                                                                                                                                                                                                                                                            | all → resync                                                                                              |
| `system.status`         | `SystemStatus`                                                                                                                                                                                                                                                                                                                      | header banner, Settings                                                                                   |
| `agent.updated`         | `AgentSummary`                                                                                                                                                                                                                                                                                                                      | everywhere agents render                                                                                  |
| `room.upserted`         | `Room`                                                                                                                                                                                                                                                                                                                              | Chat rooms list                                                                                           |
| `job.upserted`          | `Job` (PLAN 11.1b)                                                                                                                                                                                                                                                                                                                  | The new shell's job tabs                                                                                  |
| `job.deleted`           | `{ id; roomId }` (decision 121: a named job was deleted, undoable)                                                                                                                                                                                                                                                                  | The new shell's job tabs and streams                                                                      |
| `exchange.upserted`     | `Exchange` (PLAN 11.1b)                                                                                                                                                                                                                                                                                                             | Job capsules and threads                                                                                  |
| `room.pins.changed`     | `{ roomId }` (PLAN 11.2)                                                                                                                                                                                                                                                                                                            | Pinned decisions                                                                                          |
| `message.created`       | `Message`                                                                                                                                                                                                                                                                                                                           | Chat, Now thread                                                                                          |
| `message.delta`         | `{ messageId, roomId, append: string }`                                                                                                                                                                                                                                                                                             | Chat (streaming text)                                                                                     |
| `message.completed`     | `{ messageId, roomId, parts?: MessagePart[], speed?: MessageSpeed \| null, goesOn?: boolean }` (`goesOn` as on `Message`: only this part is over, the turn isn't; final parts replace the cached message's; 3.10.0 `speed` as on `Message`)                                                                                                                                                                             | Chat                                                                                                      |
| `message.deleted`       | `{ roomId, messageId }` (remove it from the cached messages; Score-side only)                                                                                                                                                                                                                                                       | Chat, Now thread                                                                                          |
| `message.updated`       | `{ roomId, messageId, editedBy?: MessageId \| null, parts?: MessagePart[], goesOn?: boolean }` (`goesOn` as on `Message`, `false`: what stood further down is gone; `editedBy`: the original of an edit; `parts`: a summary edited or marked stale, or (PLAN 5.39) the tool and reasoning cards of a reply that is still streaming, replace the cached parts; the cards come before the text, as they stay at completion) | Chat                                                                                                      |
| `message.progressed`    | `{ roomId, messageId, at, quietSince? }` (a streaming reply's run made a non-text move: tool call, reasoning, approval; set its `progressAt`. Text moves it via `message.delta`. `quietSince`, when it is there, replaces the message's; at most one event in 5 s, except when a step begins or ends)                                                                                                                                                                 | Chat                                                                                                      |
| `long-work.changed` | `{ runId, state, now, updatedAt }` (LW-2: a long turn of a coding agent does something else now; small on purpose, the lists are read from `GET /api/coding-agents/runs/:runId/work`. Every open chat with a coding agent reads `GET /api/coding-agents/at-work` again; also sent when the output of a failed one was opened) |
| `work-status.changed` | `{ roomId, jobId, runId, done, total, updatedAt }` (decision 260: an agent changed the list it keeps; small on purpose, the steps are read from `GET /api/work-status`. `runId: null`: the chat was opened, so its failure is gone from Home. That a turn begins, waits or ends comes as `run.updated`, what runs beside it as `long-work.changed`) |
| `room.deleted`          | `{ id: RoomId }` (PLAN 5.36: the room and everything Score kept for it is gone; drop it from the cached lists and leave its page)                                                                                                                                                                                                   | Chat, Tasks, Now                                                                                          |
| `session.compacted`     | `SessionCompacted` (PLAN 5.36: the answer to a `…/compact` request; one per `commandId`)                                                                                                                                                                                                                                            | Chat context meter                                                                                        |
| `room.version.created`  | `RoomVersion` (a rewind hid the anchor and everything after it; the `message.deleted` events for those messages precede it)                                                                                                                                                                                                         | Chat                                                                                                      |
| `workflow.run.upserted` | `WorkflowRunSummary` (§15; after every change of a workflow run, which is not announced as `orchestration.upserted`)                                                                                                                                                                                                                | Flow › Workflows run view, Now "Needs you"                                                                |
| `home.changed`          | `{ main: AgentId \| null }` (section 31: the main agent was chosen, it gave work out, or a message went to another agent from Home; read `GET /api/home` again) | Home |
| `knowledge.changed`     | `{ path; kind: 'written'\|'moved'\|'deleted'\|'restored'; to; by: 'you'\|'outside'\|{agentId} }`                                                                                                                                                                                                                                    | Knowledge                                                                                                 |
| `typing`                | `{ roomId, agentId, text /* "is re-reading the read layer" */ \| null }`                                                                                                                                                                                                                                                            | Chat, Now thread                                                                                          |
| `approval.requested`    | `Approval`                                                                                                                                                                                                                                                                                                                          | Now card, Chat, Flow, Watch, Tasks, header dot                                                            |
| `approval.updated`      | `Approval` (phase / decision / delivery changes)                                                                                                                                                                                                                                                                                    | same                                                                                                      |
| `question.requested`    | `AgentQuestion` (§6a, 2.3.0)                                                                                                                                                                                                                                                                                                        | same                                                                                                      |
| `question.updated`      | `AgentQuestion` (status / answer / delivery changes)                                                                                                                                                                                                                                                                                | same                                                                                                      |
| `task.upserted`         | `TaskSummary`                                                                                                                                                                                                                                                                                                                       | Tasks, Now, Flow                                                                                          |
| `task.activity`         | `{ taskId, item: TaskActivity }`                                                                                                                                                                                                                                                                                                    | task drawer, Flow inspector                                                                               |
| `lane.upserted`         | `{ briefId \| null, agentId, block: LaneBlock }`                                                                                                                                                                                                                                                                                    | Now › Score, Chat plan card                                                                               |
| `handoff.created`       | `{ briefId \| null, handoff: Handoff }`                                                                                                                                                                                                                                                                                             | Score connectors, Flow edges, live log                                                                    |
| `brief.upserted`        | `BriefSummary`                                                                                                                                                                                                                                                                                                                      | Flow brief picker and header; refetch that brief's graph                                                  |
| `run.updated`           | `RunSummary`                                                                                                                                                                                                                                                                                                                        | Flow inspector, Watch header                                                                              |
| `attempt.updated`       | `AttemptSummary` (5.17a-1, only with attempts on; created, closed, bounded or resumed)                                                                                                                                                                                                                                              | Now, Flow, Reports, Team history; notifications open the task (current) or the attempt, never a Watch URL |
| `gap.recorded`          | `{ source: string; runId: string \| null; from: string; to: string \| null; reason: string }`                                                                                                                                                                                                                                       | Watch, Flow log                                                                                           |
| `log.line`              | `LogLine`                                                                                                                                                                                                                                                                                                                           | Flow live log, Watch "What she's doing"                                                                   |
| `watch.frame`           | `WatchFrame`                                                                                                                                                                                                                                                                                                                        | Watch                                                                                                     |
| `memory.saved`          | `{ agentIds: AgentId[], text, source: Ref \| null }`                                                                                                                                                                                                                                                                                | Chat "Learned here", Team memory                                                                          |
| `look.changed`          | `{ activeTheme, mode, resetGeneration }` (§16)                                                                                                                                                                                                                                                                                      | Every open device: switch to the shared look                                                              |
| `board.changed` | `{ boardId, changes: StoredBoardChange[] }` (§28; 1 to 50, in the order of their numbers) | An open board: apply them by their numbers |
| `board.upserted` | `{ id, name, deleted }` (§28) | The list of boards; a deleted one is left |
| `app.upserted` | `AppSummary` and `deleted: boolean` (§29) | The grid of apps, an open app; a deleted one is left. Also when a refresh failed or worked again: read the app for its `refreshProblem` |
| `app.data.changed` | `{ id, at }` (§29) | An open app: fetch its data |
| `code.command.updated` | `{ id, folder }` (§30); at most 4 a second for one command | The terminal in Code: fetch the command from where its output ends |
| `code.ask.updated` | `{ id, folder }` (§30) | Code and Needs you: fetch the asks |
| `connector.updated` | `{ id }` (§24) | Connectors and Needs you: fetch the connectors. Its sign-in began, ended or waits for a person |
| `code.folder.changed` | `{ folder }` (§30) | An open folder in Code: fetch files, Git and reviews |
| `line-comment.upserted` | `{ id, folder }` (§30) | An open folder in Code: fetch the comments |

## 3. System and search

- `GET /api/system` → `SystemStatus`
  ```ts
  type SystemStatus = {
    mode: 'live' | 'fake'
    hermes: {
      version: string | null
      reachable: boolean
      apiServer: boolean
      capabilities: string[]
      servedProfiles: string[]
      neverSeen?: true /* there is no Hermes here and never was one (RT.U1-15), see below */
    }
    bridge: {
      producers: number
      lastSeenAt: string | null
      isolation: 'in_process' | 'host' | 'unknown'
    }
    compatibility: {
      fingerprint: string
      tested: boolean
      disabled: string[] /* features off by the gate */
    }
    agentIsolation: 'same_user' | 'sandboxed' | 'unknown' /* D7.1 threat-model indicator */
    degraded: string[] /* human-readable reasons */
  }
  ```
  `hermes.neverSeen` (RT.U1-15): no Hermes answered, ever; its folder holds nothing of one; and Score has no run, copy, producer or
  accepted build of one. Then `degraded` names no fault of Hermes, there is no Hermes agent, and no page says that Hermes was updated or
  is missing. `compatibility.disabled` stays as it is: it only ever stops what goes to Hermes, never a Score or Codex agent.
  Absent: Hermes is here or was once, and a version Score hasn't checked is said.
- `POST /api/session/pair` `{ token: string }` → `204` + `Set-Cookie: score_session=…` (one-time token printed by
  the server on its terminal). `GET /api/session` → `{ paired: boolean }`. `DELETE /api/session` → `204`.
- **The request line.** On every listener a target that isn't a path (`GET http://host/…`, `OPTIONS *`) is `400 bad_request`.
- **Removed while sending.** In remote mode and at the network door the pairing is asked for when a request begins and again when its body is there (`401 not_paired`).
- **Too many wrong sign-ins** (`429 pairing_limited`): only failures count, and a right link or passkey works in spite of them.
- **The network door** (decision 280; local mode only, off by default). Score in local mode also answers at named addresses `https://<home address or ts.net name>:8798`.
  Which rules count belongs to the request: what comes through the door is held to those of remote mode below (public list, exact `Host` and `Origin`, `no-store`, session
  lifetimes, limits), and one local request beside it to those of local mode. Differences from remote mode:
  - The cookie is `__Host-score_session` and counts only at the address that set it. A pairing token counts only at the address it was made for.
  - `/hooks/*` and `/s/*` aren't public: `401 not_paired`. For a paired browser `/bridge/*`, `/hooks/*` and `/api/terminal/*` are `404 not_found`, and `/api/settings/devices*` is `403 forbidden` at a ts.net name (at a home address it answers as on Score's own port, decision 283).
  - `GET /api/session/security` through the door: `origins` has only its own address and `terminal` is false. On Score's own port `origins` lists the local address first, then the
    open addresses of the door, and `POST /api/session/pairing-links` takes any of them as `origin`.
  - `PairedBrowser.address` of its browsers is `<ip> via <host>:<port>`. They are listed, renewed and revoked from every address.
  - `POST /api/rooms/:id/shares` answers with a `url` at the address it was asked at.
  - Plain HTTP on that port: at a home address `/setup/https` and `/setup/https/score-ca.crt` as below, `426` under `/api`, else `308`; at a ts.net name only `426` and `308` to the https address.
- **Remote access mode** (`SCORE_REMOTE=1`, ARCHITECTURE D7.2; absent in local mode). The server denies every request that
  lacks a paired session except this exact public list: `POST /api/session/pair`, the two passkey sign-in routes (5.28), `GET /api/session` (boolean only),
  `GET /api/health` (`{ ok, contract }` only) and the built static web assets (`GET` only). HEAD, encoded aliases, previews,
  `/api/stream`, media and all other routes return `401 not_paired`; a Host not in `SCORE_PUBLIC_ORIGINS` returns `403`.
  Mutations also need an allowed `Origin` (missing or `null` is refused). Private responses carry `Cache-Control: no-store`.
  Sessions expire after 7 days idle or 30 days absolute (stream heartbeats do not renew). Revocation and expiry close that
  session's open `/api/stream` connections. Bridge routes (`/bridge/v1/*`) are served only on a separate loopback listener.
  - **HTTPS only (5.18).** Remote mode serves the app only over TLS. The browser port accepts TLS and plain HTTP together
    (the first byte of a connection decides: `0x16` is a TLS handshake). Over plain HTTP, and for every request while no
    certificate is configured (_guide-only mode_: no database, pairing, API, stream or web app is started), the server
    answers `GET`/`HEAD /setup/https` and `GET /setup/https/score-ca.crt` and nothing else: any path under `/api` gets
    `426 { error: { code: 'https_required', message } }` and every other path `308` to `/setup/https`.
    `SCORE_REMOTE_INSECURE_HTTP` no longer exists: it is ignored and the server logs that it was removed.
  - `GET /setup/https` (public, on both protocols) → static HTML, the HTTPS setup guide: why HTTPS is needed, the
    recommended `scripts/score tls` flow with per-platform steps to trust Score's certificate authority, and the option to
    bring your own certificate (`SCORE_TLS_CERT`/`SCORE_TLS_KEY`). It links to `https://<host>/` for the secure address
    (the host comes from `SCORE_PUBLIC_ORIGINS` or a well-formed `Host` header, never echoed otherwise) and shows no secrets.
  - `GET /setup/https/score-ca.crt` (public) → `application/x-x509-ca-cert`: the **public** certificate of Score's local
    CA from `$SCORE_HOME/tls/ca.crt`; `404 not_found` when `scripts/score tls` has not been run. It never serves the CA
    or server private key.
  - `GET /api/session/browsers` → `{ items: { id: uuid; label: string; address: string; createdAt: iso; lastSeenAt: iso;
expiresAt: iso; current: boolean }[] }` (`PairedBrowsersSchema`). `id` is a management id, never a credential.
  - **The section is locked (3.14.2, owner).** Settings › Remote access and security opens only after the security password:
    `POST /api/session/security/unlock` `{ password }` → `{ unlockedUntil: iso }` (`SecurityUnlockSchema`; the same errors and
    attempt limits as every password check, and like them it counts as the terminal's fresh check). The unlock belongs to this
    paired session, lasts **5 minutes from its last use** (every locked read or action pushes it out; reading the status does
    not), lives in memory (a restart, sign-out or revoke locks it) and `POST /api/session/security/lock` → `204` ends it at once.
    While locked, `GET /api/session/browsers` and `GET /api/session/passkeys` are `403 locked`. Every password-guarded action
    below accepts an unlocked session **or** its `{ password }` (scripts); a password sent with one action does not unlock.
    `GET /api/session/security` adds `unlockedUntil: iso | null` and `serverNow: iso` (count down from their difference, not
    from the device's clock). Setting the **first** password unlocks that session.
  - **Pairing management needs the security password** (owner, 2026-10-08), so a compromised paired browser can't invite
    devices, keep itself alive or terminate the owner's pairings. Body `{ password }`; `409 password_not_set`,
    `403 wrong_password`, `429 too_many_attempts` (5 wrong in 15 minutes per paired browser, 20 overall; a new
    password clears the count).
    - `GET /api/session/security` → `{ passwordSet: boolean; origins: string[] }` (`origins` = `SCORE_PUBLIC_ORIGINS`, the
      choices for a pairing link; the first is the default) · `PUT /api/session/security/password`
      `{ password; current? }` → `204` (first time without `current`, and never through the network door: `403 host_only`; afterwards `current` is required; a forgotten
      password is reset on the host with `scripts/score password`). Stored as a salted scrypt hash, 0600.
    - `POST /api/session/security/check` `{ password }` → `204` when it is the security password (5.23: lets the owner
      confirm it before using it); same errors and the same attempt limits as every password-guarded action.
    - `POST /api/session/pairing-links` `{ password; origin? }` → `{ url; expiresAt }`: the same one-time, 15-minute token the
      console prints (minting replaces any unused one; it ends when the browser that asked for it is removed or signs out). `origin` (5.29) must be one of `origins` from the security status
      (`400 bad_request` otherwise); the link uses it instead of the default, e.g. for the Tailscale address. The web page
      draws the link as a QR code (inline SVG) while it is unexpired and unused.
    - `POST /api/session/browsers/:id/renew` `{ password }` → the browser with a fresh 30-day limit and 7-day idle
      window (renewing counts as activity); that browser's cookie is re-sent on its next request.
    - `POST /api/session/browsers/:id/revoke` `{ password }` → `204` (idempotent) · `POST /api/session/browsers/revoke-others`
      `{ password }` → `{ revoked: number }` (keeps only the caller).
  - **Installable app (5.28).** `manifest.webmanifest` (`application/manifest+json`), the icons, `offline.html` and `sw.js` are
    ordinary public static assets. `sw.js` is served with `Service-Worker-Allowed: /`. The worker caches the app shell only
    (`/index.html`, `/assets/*`, the manifest and icons) and never touches `/api/*`, `/s/*`, `/bridge/*`, `/setup/*` or `/pair`
    (pairing tokens never pass through it); page loads are network-first and show `offline.html` when Score can't be reached.
  - **Passkeys (5.28).** WebAuthn credentials that sign a browser in; the session they create is a normal paired-browser
    session (same cookie, 30-day limit, 7-day idle window, revoke, renew, rate limits). Table `passkeys` (migration 0035):
    credential id, RP ID, public key, sign count, transports, label, created/last used, flagged. They need a **domain name**:
    the RP ID is the host of the browser's `Origin`, which must be one of the allowed origins; an IP address (the LAN
    address) is refused with `409 passkeys_unavailable`, and `localhost` works. Ceremonies always require user verification
    (`residentKey: 'preferred'`, ES256 and RS256, no attestation). Challenges are single-use, expire after 5 minutes, and a
    registration challenge is bound to the paired session that asked (an authentication challenge to the caller's address);
    every verification failure is `401 passkey_failed`.
    - `GET /api/session/passkeys` (paired) → `{ available: boolean; rpId: string | null; items: { id; label; createdAt: iso;
lastUsedAt: iso | null; flagged: boolean }[] }` (`PasskeysSchema`; `available` is false on an IP address).
    - `POST /api/session/passkeys/registration-options` `{ password; label? }` (paired + security password) → WebAuthn
      creation options (JSON). `POST /api/session/passkeys` `{ response }` (paired) → `201` the new item.
    - `POST /api/session/passkeys/:id/remove` `{ password }` → `204`. Removing every passkey leaves pairing links working;
      "Terminate all other pairings" does not remove passkeys.
    - Public (remote guard) and rate limited like pairing: `POST /api/session/passkey/authentication-options` → WebAuthn request
      options (no credential list; discoverable credentials) and `POST /api/session/passkey/authentication` `{ response }` →
      `204` + `Set-Cookie: score_session=…`. A sign-count regression (once a counter is in use it must grow) refuses the
      assertion and flags the credential, which then no longer signs in until it is removed.
  - Paired browsers' cookies are re-sent at most hourly with Max-Age = the session's remaining lifetime.
- **Log viewer (5.29).** `GET /api/system/logs?level=info|warn|error&q=&limit=` (paired browsers only, in every mode; `limit`
  1 to 2000, default 500) → `{ available: boolean; items: { time: iso | null; level: 'info' | 'warn' | 'error'; message: string;
method: string | null; url: string | null; status: number | null; durationMs: number | null }[] }` (`LogsResponseSchema`).
  Reads Score's own log file (`SCORE_LOG_FILE`, set by `scripts/score`; the rotated `<file>.1` follows the live file), newest
  first, from the last 4 MB of each. Lines are pino JSON (time, level, msg, req, res, responseTime) or plain launcher output
  (time null). `level` is a minimum (`warn` = warn and error); `q` is a case-insensitive substring of message, method or URL.
  **Every text field passes through `redact()` on the server**, so no secret leaves in a log line. `available: false` when
  `SCORE_LOG_FILE` is not set. No Hermes log files.
- **Web terminal (PLAN 7.3; schemas in `packages/contract/src/terminal.ts`).** A shell on the Score machine for the owner.
  **Off unless the server starts with `SCORE_TERMINAL=1`**: otherwise none of the routes below are registered (`404 not_found`)
  and `GET /api/session/security` reports `terminal: false` (the field is `true` when on, and also `false` if the `node-pty`
  native module failed to load, which is logged). None of the routes is public in remote mode: all need a paired session
  (so the exact public list in the remote-access item above is **unchanged**), and the WebSocket needs the ticket as well.
  **HTTPS only:** the routes exist only on the TLS listener (remote mode with a certificate); local mode never has them and
  `GET /api/session/security` reports `terminalUnavailable: string | null` with the reason ("needs HTTPS (remote mode with a
  certificate)", "node-pty not built"). Ticket minting and the upgrade check the socket is encrypted (`426 https_required`).
  **Host-issued second factor:** a ticket needs a fresh password or passkey check (≤ 60 s, consumed by the mint) **and** a
  security password set on the Score machine with `scripts/score password` (`security-password.origin` = `host <digest>`);
  a password set or changed from a browser does not unlock terminals (`403 second_factor_not_enrolled`), and passkeys count
  only while the password is host-issued.
  - `POST /api/terminal/tickets` (paired; mutation, so `X-Score-Client` and an allowed `Origin`) → `{ ticket, expiresAt }`
    (`TerminalTicketSchema`). Needs a second factor made **by this session in the last 60 s**: a correct security password
    (`POST /api/session/security/check`, or any other password-guarded route) or a passkey assertion
    (`POST /api/session/passkey/authentication` by an already paired browser now only marks the session fresh and returns
    `204` without a new cookie). `freshAuthAt` lives on the server, is used up by minting (one check, one ticket) and
    forgotten when the session ends. The ticket is 256 random bits, kept only as a hash, valid 60 s, **bound to the session and
    the request `Origin`**, single use (any redeem attempt burns it). Errors: `403 fresh_auth_required`,
    `429 too_many_terminals` (2 open), `429 too_many_attempts` (10 mints a minute per session), `403 forbidden` (missing or
    disallowed Origin).
    **Live session (3.11.0, decision 149):** the body may be `{ agent }` (`TerminalTicketRequestSchema`): that terminal runs the
    agent's own CLI as a fresh interactive session instead of the login shell (`hermes -p <agent>` from the Hermes adapter;
    a coding agent's CLI in its workspace from the coding runtime), as the same user with the same six-variable environment.
    The agent is checked before the password check is used up (`404 not_found` unknown or no live session here, `409
conflict` not ready or its CLI/workspace missing) and again when the terminal opens. `GET /api/terminal/sessions`
    items carry `agent` for such terminals.
  - `GET /api/terminal/ws?ticket=…` (WebSocket upgrade). Same Host rule as remote mode (`Host` must be the `Origin`'s host), an
    allowed `Origin` (required), the paired-session cookie **and** a valid ticket for exactly this session and origin; any
    failure is a plain HTTP error before the upgrade (`401 not_paired`, `403 forbidden`, `403 ticket_invalid`). The ticket is
    redacted from every log line. Frames: client to server **binary** = stdin (at most 64 KiB), **text** JSON
    `{ type: 'resize', cols, rows }`; server to client **binary** = stdout, **text** JSON `{ type: 'ready', id, user }` first and
    `{ type: 'exit', reason: 'exited'|'idle'|'limit'|'closed'|'revoked'|'stalled'|'stopped', code }` last.
  - `GET /api/terminal/sessions` (paired) → `{ items: { id, openedAt, lastActivityAt, address, cols, rows }[] }`;
    `DELETE /api/terminal/sessions/:id` (paired) → `204`, `404` if not open. Settings › Terminal uses them.
  - **Process.** `node-pty` spawns the account's login shell as `[shell, '-l']` (argv, no shell string) in `$HOME` with exactly
    `HOME USER LANG PATH TERM=xterm-256color SHELL`, never Score's own environment. At most 2 terminals; closed after 15 min
    without input or output, or 8 h absolute. Closing the socket, revoking or expiring the session, signing out, closing from
    Settings or stopping Score sends the process group SIGHUP, then SIGKILL after 3 s. Output is paused while the socket holds
    more than 1 MiB unsent; a client that stays stalled for 60 s is dropped. The log records open, close and kill (terminal
    id, session prefix, address, reason, duration) and never keystrokes or output.
- `GET /api/search?q=` → `{ items: { kind: 'agent'|'task'|'room'|'message'|'command'|'setting'; id: string;
label: string; hint: string | null; ref: Ref | { kind: 'route'; path: string } }[] }` (⌘K palette)

## 4. Now

### Score view

**Removed in 11.11b.** The Now page is gone; `GET /api/now` remains as the source of Score's paused state for `/b`,
and `POST /api/team/pause` / `POST /api/team/resume` remain the team controls.

- **S** `GET /api/now?from=<iso>&to=<iso>` →
  ```ts
  { asOfSeq: number; now: string; paused: boolean /* Pause everyone is on */
    headline: { working: number; needsYou: number; text: string /* "Two agents are working. One thing needs you." */ }
    lanes: { agent: AgentSummary; blocks: LaneBlock[] }[]; handoffs: Handoff[]
    unattributed?: { blocks: LaneBlock[] }      // 5.17a-1, attempts on only: attempts with no known agent
    focusApproval: Approval | null              // the dark "X is asking" card
    thread: { roomId: string; messages: Message[] } | null   // "Latest from the room"
    madeToday: { title: string; ref: Ref; files: { path: string; added: number; removed: number }[]
                 checks: { label: string; agentId: AgentId; verdict: 'passed' | 'changes_requested' | 'unknown' }[] }[] }
  ```
  `verdict` replaced `ok` (5.17a-1): `unknown` = no exact evidence either way, drawn neutrally, never as passed. Without
  attempts a review is `passed` or `unknown` (a normal reviewer completion is not evidence of approval, so it never
  reads as a rejection). With attempts, checks also come from exact attempt evidence: a reviewer-role attempt
  (the claim event's `source_status = 'review'`) that ended `changes_requested` is `changes_requested`; one that
  completed is `passed` only when the task is done and no attempt started after it; any other end is `unknown`.
  **Attempts in Now (5.17a-1, attempts on).** Each attempt of the window is one finite block (`attempt:<kr id>`) in its
  agent's lane, sorted by `order`; copies from an earlier history of the same source are not drawn twice. A finished
  attempt ends at `endedAt`; one that stopped being observed ends at `observationEndedAt` (dashed "no longer observed"
  tail on the client, nothing counted after it). Attempts without a known agent are in `unattributed.blocks`, and
  hand-offs from or to them have `agentId: null`. An attempt of an earlier copy of the board has `taskId: null` (it
  opens its attempt detail instead). An unattributed attempt never makes an agent "working" in the headline.
- `POST /api/team/pause` / `POST /api/team/resume` → `{ paused: boolean; affectedRuns: number }`
- Composer: same as `POST /api/rooms/:roomId/messages`, with `roomId` = the current room.

### Flow view

**Removed in 11.11b.** The Score and Flow views are gone; `/b` shows what needs you, and the surviving run pages are
`/runs/:briefId`, `/workflows[/:workflowId]` and `/watch/:agentId`. The entries below are historical.

- ~~**S** `GET /api/briefs?status=active|recent` → `{ items: BriefSummary[] }`~~ (removed in 11.11b)
  `type BriefSummary = { id; title; roomId; startedAt; startedBy: 'you' | AgentId; status: 'running'|'paused'|'done'|'failed' }`
- ~~**S** `GET /api/briefs/:briefId/flow`~~ (removed in 11.11b; use `/runs/:briefId`)
  ```ts
  {
    asOfSeq
    brief: BriefSummary
    nodes: {
      id: string
      kind: 'brief' | 'step'
      title: string
      agentId: AgentId | null
      state: 'done' | 'working' | 'needs_you' | 'planned' | 'failed'
      subtitle: string /* "reviewer, 2 passes" */
      taskId: string | null
      layout: {
        col: number
        row: number
      } /* server hint; client may re-layout */
    }
    ;[]
    edges: {
      id: string
      from: string
      to: string
      kind: 'flow' | 'handoff' | 'review' | 'sent_back' | 'planned'
      label: string | null
    }
    ;[]
    stats: {
      runningSec: number
      steps: number
      handoffs: number
      spendUsd: number | null
      eta: string | null
      attempts?: number /* 5.17a-1, attempts on: Kanban attempts counted in runningSec; their cost is unknown */
    }
    notice: string |
      null /* the brief's agents also worked on tasks not linked to it; links stay exact */
  }
  ```
- ~~**S** `GET /api/flow/nodes/:nodeId`~~ (removed in 11.11b)
  run: RunSummary | null; model: string | null; tools: string[] | null; attempts?: AttemptSummary[]; watch: { agentId; thumbnail: string | null; front: string } | null }`
`tools: null`= not observed (a step that only Kanban attempts worked on);`[]`= observed, none used.`attempts`(5.17a-1,
attempts on) lists the step's attempts of the board lineage Score follows, by`order`. With any attempt in the brief
`stats.spendUsd`is`null`: an attempt's cost is unknown, so the total would be partial.
- ~~**S** `GET /api/briefs/:briefId/log?agent=&kind=tool|all&cursor=`~~ (removed in 11.11b)
  `type LogLine = { id; at; agentId; kind: 'tool' | 'message' | 'handoff' | 'approval' | 'system'; text; callId?; parentCallId?; subagent? }` (the last three: PLAN 8.7, on `kind: 'tool'` lines of coding agents that used sub-agents; same meaning as on the tool message part)
- ~~**H** `POST /api/briefs/:briefId/pause` / `/resume`~~ (removed in 11.11b; use the run controls)
  its not-started tasks (`hermes kanban block`); running steps finish. Resume unblocks only what Score blocked.
- ~~**H** `POST /api/flow/nodes/:nodeId/stop`~~ (removed in 11.11b)
- **H** `POST /api/rooms/:roomId/messages/:messageId/plan/start` → `{ briefId; taskIds: string[] }`: creates one Kanban task
  per plan step of that `plan` message (idempotent per message).
- A brief is a human room message plus what it causes (`briefId` = that message id; turns, hand-offs, and tasks Score
  created for it or their Kanban children). Node ids: `brief:<id>`, `task:<taskId>`, `turn:<messageId>`. Status is
  derived (`paused` > `running` > `failed` > `done`). Links are exact only; see `docs/reviews/2026-10-08-3.4-briefs-design-lead.md`.

### Watch view (event replay)

- **S** `GET /api/agents/:agentId/watch?from=<seq>&limit=` →
  ```ts
  { asOfSeq; agent: AgentSummary; live: boolean /* an active run right now */
    sessionId: string | null /* latest Hermes session: Watch's Open in terminal copies `hermes -p <agent> --resume <session>` */
    frames: WatchFrame[]; markers: { seq: number; at: string; kind: 'command' | 'file' | 'browser' | 'asked' }[];
    gaps: { from: string; to: string | null; reason: string }[] }
  type WatchFrame = { seq: number; at: string; agentId: AgentId; runId: string | null; surface: 'terminal' | 'editor' | 'browser'
    terminal?: { cwd: string; command: string; output: string /* tail, ≤64 KB */; status: 'running' | 'ok' | 'error' | 'paused' }
    editor?: { path: string; diff: string /* unified */; language: string | null }
    browser?: { url: string; title: string | null; imageUrl: string | null /* /api/media/:id */ }
    caption: string /* "Checked the latest ws version" */
    parentCallId?: string /* C1: coding agents only. The `callId` of the Agent call whose sub-agent made this step (the same id as
      `parentCallId` on tool parts and log lines, 8.7). Watch groups steps with the same `parentCallId` into one sub-agent group, so
      two sub-agents run back to back stay two groups. Absent on the main agent's own steps, on Hermes agents' frames and on frames
      stored before C1: those are grouped by the "Sub-agent · " caption prefix (the fallback), or stay flat. */ }
  ```
- `GET /api/media/:mediaId` → image bytes (screenshots).
- **S** `GET /api/agents/:agentId/bot-screen` → `BotScreenStatus { state: 'running' | 'off' | 'sandboxed' | 'human' |
'unavailable'; width?; height?; frameSeq?; reason? }` (3.3.0, decision 135, docs/briefs/3.3.0-bot-screen.md). The agent's
  Hermes Bot Desktop, read-only: Score never sends input and never takes the lease. `human`: someone has taken over the screen;
  nothing is shown while they work. An agent whose engine has no desktop (`ENGINE_CAPABILITIES.screen`) answers `200`
  `unavailable` with a `reason`. Asking keeps the screen's connection open for 15 s. `kind?: 'browser' | 'desktop'` (decision 263): which of the
  two an agent of Score's or a coding one has turned on; absent when it has neither, and for a Hermes desktop.
- **S** `GET /api/agents/:agentId/bot-screen/frame` → `image/png` (`Cache-Control: no-store`, `ETag: "<frameSeq>"`,
  `If-None-Match` → 304). 409 `conflict` with `details: { state }` when the screen isn't `running` (off, sandboxed, human,
  unavailable). Frames are never stored by Score.
- **Taking over (3.17.0, docs/briefs/3.17.0-take-over.md).** Both reads above take the asking browser session into
  account: while a session holds a takeover, it alone gets `running` (with `control: { takeoverId; since; idleExpiresAt;
  expiresAt }`) and frames; every other session gets `human`. Every frame is checked against Hermes' lease before and
  after the grab; a takeover the lease no longer names (handed back elsewhere, the Hermes app took over, an unreadable
  file) ends at once and Score drops its framebuffer.
  - **H** `POST /api/agents/:agentId/bot-screen/take-over` `{ password? }` → `{ takeoverId; since; expiresAt }`: needs the
    security password, a session unlocked with it in the last 5 minutes, or a passkey sign-in moments ago (the fresh
    proof the terminal uses, consumed once) (`401`/`403` as the security
    routes). Taken through Hermes' lease by Score's plugin (`desktop_take` below). `409 conflict` when the screen isn't
    running or someone already holds it; `503 unavailable` when the plugin isn't connected; `502 unavailable` when Hermes
    didn't hand it over. Idempotency receipt with a keyed hash (the body may carry the password).
  - **H** `POST …/bot-screen/input` `{ takeoverId; events: ({ k: 'key'; keysym; down } | { k: 'pointer'; x; y; buttons })[] }`
    (1–200 events; keysym ≤ 0x1FFFFFFF; x, y clamped into the screen) → `204`; `409 conflict` when this session no longer
    holds the screen. Sent as RFB KeyEvent/PointerEvent only, after the lease check; never replayed (no receipt).
  - **H** `POST …/bot-screen/heartbeat` `{ takeoverId }` → `204` / `409`: the page is still open (every 10 s; 30 s without
    one hands back). **H** `POST …/bot-screen/hand-back` `{ takeoverId }` → `204` (also when control already went back).
  - Control goes back on Hand back, 5 minutes without input, 30 minutes in all, a page that stopped beating, or a Score
    restart. Each takeover is a `bot_takeovers` row (who, agent, start, end, why); the hand-back is retried until the
    profile's gateway confirms it.
- **S** `GET /api/watch/overview` → `{ items: { agent: AgentSummary; thumbnail: string | null; status: string; live: boolean
surface: 'terminal' | 'editor' | 'browser' | null /* last frame, for a miniature */; desktop?: true /* that frame was on a Linux desktop */ }[] }`
- Frames are upserted by `seq` (per agent); a terminal frame is re-emitted with the same `seq` when it finishes. Schemas live in
  `packages/contract/src/watch.ts`. The Flow inspector's `watch` field carries the step agent's last frame surface (null when it has none).
- **H** `POST /api/agents/:agentId/pause` / `/resume` → `AgentSummary` (status `paused` while held). Pause holds Score's dispatch
  queue for that agent and blocks its not-started Kanban tasks (`hermes kanban block`); a running turn finishes. Resume unblocks only
  what Score blocked. Same semantics as brief pause.

## 5. Chat

- **S** `GET /api/rooms` → `{ asOfSeq; rooms: Room[]; directs: Room[] }`
- `POST /api/rooms` `{ name: string; leadAgentId?: AgentId; members?: AgentId[] }` → `Room`
- `PATCH /api/rooms/:roomId` `{ name?, leadAgentId?, members? }` → `Room` (more fields below: organising, `autoSummary`)
- **S** `GET /api/rooms/:roomId` → `{ asOfSeq; room: Room; filesInPlay: string[]
learned: { text: string; savedTo: AgentId[]; at: string }[] }`
- **S** `GET /api/rooms/:roomId/messages?before=<cursor>&limit=50` → `{ asOfSeq; items: Message[]; nextCursor }`. `before` is a
  `nextCursor`, or `id:<messageId>`: the messages older than that one of the same room (one deleted since still marks its
  place). A browser that let old messages go reads on from the oldest it kept.
  `?from=<messageId>` (`limit` doesn't count) reads the other way: that message and what came after it, with `before` up to
  there, at most 500 in one read, newest first as ever; `nextCursor` is the place before it, and `later: true` says that the
  newest of them are left out. A browser reads it after a lost connection, so that nobody loses the place they were reading (RT.U1-33).
- `GET /api/rooms/:roomId/messages/:messageId/steps/:step` → `{ text: string }` (`StepResultSchema`, RT.U1-13): the result of
  one step, up to 16 KB, keys removed before the cut and `[… N bytes left out …]` where it was cut. `:step` is the `more` of a
  `tool` part; a part has it only when its `result` (the first 500 bytes) isn't all that is kept. Events never hold the longer
  text: a client reads it when the person opens the step. Kept 30 days; `404 not_found` after that or when there is no more.
- **Jobs and exchanges** (PLAN 11.1b; schemas in `packages/contract/src/exchanges.ts`; design docs/briefs/11.0-bold.md
  §3–§5). Every room has a default job (`isDefault`, titled by the room's name and following a rename); `Message.jobId`
  says which job a message is in. `Room.role`: `team` (the always-on team room of the new shell, members = every agent,
  no lead until the person picks one; `GET /api/rooms` and the classic shell leave it out, `GET /api/rooms/:id` serves
  it), `direct`, `room`. `Room.routing`: `mentions` (D3.2; since 11.11 only orchestration and workflow run rooms, migration 0086) or
  `exchanges` (D3.3, every room people talk in: agents act with the exchange actions of
  §11; a prose `@name` from an agent hands nothing off and gets a `notice` part `mention_not_handoff`). In an
  `exchanges` room a person's message goes to the addressed agents, else the lead (`409 no_lead` in the team room
  without one), also while others work or an exchange waits (RT.U3-17): it is at once a turn of each agent it is for, or that
  agent's very next turn if it is at work, whatever way the present one ends. What waits for one agent is read together in one
  turn, oldest first; another model, a plan first, a paused request, or a turn whose input is already fixed makes a turn of its
  own. `Job.waitingMessages: { messageId; agentId }[]` (absent from older servers) says which of the person's messages wait, and
  for whom; `job.upserted` carries it. After Stop on a job, or on a reply of that agent, nothing starts from messages sent before
  it. The addressed agent becomes the job's holder; a message without a name leaves the holder of work that is going on. `MessagePart` gains `{ kind: 'notice'; code: 'mention_not_handoff' | 'action_ignored' |
'action_not_sent' | 'no_lead' | 'not_in_room' | 'work_back'; text; add?; outside? }` (a line from Score, never agent text). `work_back`: the result of given work whose
  giver isn't there any more, or whose job is closed, written by the agent that did it; nobody gets a turn from the first.
  Also the line that an agent read a message during its turn and wrote nothing more (decision 277).
  - **Only who is in the room gets a turn** (decision 233). An agent a message names (`to` or `@name`) that isn't among the
    room's members and lead is left out of `routedTo`; the message is stored with one `notice` part `not_in_room` for each, and a
    message for outsiders alone starts nobody. Under a person's message in a group the part has `add: { agentId; state: 'open' |
'added'; model?; planner? }`; every such part names whom it is about in `outside: AgentId[]`. In a one-to-one its own agent answers and nobody can be added. Under an agent's message
    the part has no `add`; that agent is told in its next turn, of those who are still outside, and `rooms.post` answers with `notice`. Given work that runs
    outside the giver's room (decision 230) has no such part about the giver while it runs. `/assign` to an outsider
    makes no task until it is added; in a one-to-one the task goes to that agent's own chat. `409 not_in_room` for a `plan/start`
    with a step of an outsider (a one-to-one gives the step to that agent's own chat).
  - **H** `POST /api/rooms/:roomId/messages/:messageId/add` `{ agentId }` → `Message`: adds the agent of an `open` line to the
    room and passes the message on to it, with its attachments, `model` or `/assign` task. `planner` (a message with `planFirst`): who was asked to plan, the lead or
    first agent addressed that is in the room, else the first one outside. That one plans; any other agent joins and gets no turn. Once: the line becomes
    `added`, and asking again answers the same message and does nothing. Emits `room.upserted` and `message.updated`. `404` when the
    message, or an open or added line of that agent, isn't there.
  - **H** `PATCH /api/jobs/:jobId { title? (1–200); jobTurnLimit? (1–1000, or null) }` → `Job` (at least one). `jobTurnLimit`
    (decision 197; the room's own thread too): the turns agents may start **from now on** before the job pauses; `null`
    takes every turn limit off, its exchanges' too. What had paused at a turn limit and may go on goes on at once.
    `409 conflict` for a closed job; **H** `POST /api/jobs/:jobId/close` → `Job` (`state:
closed`, it leaves the room's job lists); **H** `POST /api/jobs/:jobId/reopen` → `Job` (`state: open`); **H** `DELETE
/api/jobs/:jobId` → `204` (soft: the job and its messages leave every read — room reads, unread counts, search,
    exports, agents' context — and the job lists; emits `job.deleted { id; roomId }`); **H** `POST
/api/jobs/:jobId/restore` → `Job` (undo: brings back the job and exactly the messages its delete hid). Decision 121
    (D6). `409 conflict` for the room's own thread (it follows the room: rename or delete the room) and, for close and
    delete, while the job still has work running or queued (stop it first). A person's message into a closed job is
    `409`, into a deleted one `404`. Idempotent: closing a closed job or deleting a deleted one changes nothing.
  - **S** `GET /api/rooms/:roomId/jobs` → `{ asOfSeq; items: Job[] }` (open jobs, the default first; `?closed=include`
    adds the closed ones, for the job menu's "Closed jobs", decision 121).
  - **S** `GET /api/jobs` → `AllJobsResponse` `{ asOfSeq; rooms: string[]; items: Job[] }`: the same with the closed ones for
    every room where people talk (not the hidden room of a run), in one request for the list of chats and the bell. `rooms`
    names each room that was read. It is read in parts; `asOfSeq` is that of the start, so a change meanwhile comes as an event.
  - **H** `POST /api/rooms/:roomId/jobs` `{ title (1–200); exchangeBudget? (1–100); jobTurnLimit? (1–1000), both
default to no limit (decision 197); spendCapUsd? (> 0, ≤ 10000; default none); recipe?: { kind: 'orchestration'|'workflow'; ref } }` →
    `201 Job` (the limits and `recipe` from Start a job, PLAN 11.10c: `recipe` names the orchestration or workflow run
    the job belongs to; Score stores the link and doesn't start anything from it); its agents get sessions of their own
    (`score-<room>-<job>-<agent>`). Only `title` is needed; the job is `open` and no agent starts until a message is posted
    with its `jobId`. `400` names the field that is missing or not known. Emits `job.upserted`. `409 conflict` for a room on `mentions` (since 11.11 only an
    orchestration or workflow run's room, which its executor routes).
  - **One job per chat (3.28.0, decision 164).** A group chat (`Room.role` `team` or `room`) holds at most one *active*
    job beside its own thread: active = not the default, not deleted, `state` `open`, `working` or `waiting_on_you`.
    Starting another (`POST /api/rooms/:roomId/jobs`, `topic` on `POST /api/orchestrations` and `/api/workflow-runs`,
    `POST /api/jobs/:jobId/reopen`, `…/restore` of an unfinished job) is `409 job_running` with `details: { jobId;
title }` (`JobRunningDetails`, the running one). Rooms that already held several keep them; nothing new starts there
    until none is active. Direct chats (their one-to-ones) are not limited. A run's job (`Job.recipe`) closes itself when
    its run ends (succeeded, failed, stopped, finished with unresolved). Any job that closes, finishes or is deleted
    starts the oldest trigger call waiting for its room (§17). A trigger's job that broke off gives way (RT.U3-18, §17): it is
    still open, and does not count here.
  - **H** `POST /api/jobs/:jobId/end` `{}` → `Job` (`state: closed`): **Stop job**. Stops the job's run first (when it
    has a recipe run that hasn't ended), then stops its exchanges and turns as `…/stop` does and closes the job in the
    same transaction, even while that work is still settling (a closed job stays closed whatever settles in it).
    `409 conflict` for the room's own thread. Idempotent.
  - The team room can't be deleted, renamed, archived or given members (`409 conflict`); its members follow the team's
    agents at every start, and its lead is set with `PATCH /api/rooms/:roomId { leadAgentId }`.
  - **S** `GET /api/jobs/:jobId/exchanges` → `{ asOfSeq; items: Exchange[] }` (oldest first): every open one and the
    newest 500 (`EXCHANGE_LIMITS.listed`).
  - **`Job.needsYou?: boolean`** (3.30.1): a decision waits on the person in this job — an exchange paused for them
    (`paused_budget` / `waiting_on_you` with a pause), or a report-back that asks for an OK or wasn't confirmed. The
    server always sends it; readers treat absent as false. `state: 'waiting_on_you'` alone only says it is the person's
    turn (the agents are done), and the UI calls that "Your turn", not "Needs you". An exchange change re-sends its
    job's `job.upserted`, so `needsYou` stays current.
  - `Job { id; roomId; title; state: 'open'|'working'|'waiting_on_you'|'done'|'closed'; holderAgentId; isDefault;
exchangeBudget: number | null; jobTurnLimit: number | null (null = no limit, the default); turnsUsed?: number | null
(what counts toward `jobTurnLimit`; null without one); spendCapUsd: number | null; recipe: { kind; ref } | null; createdAt;
updatedAt }`; `Exchange { id; jobId; roomId; kind:
'handoff'|'ask'|'review'; parentId; from; to; state: 'live'|'waiting_on_agent'|'waiting_on_you'|'paused_budget'|
'done'|'stopped'; round; turnsUsed; budget: number | null; outcome: 'approved'|'answered'|'handed_off'|'no_decision'|null;
endedReason; pause: { reason; options; droppedAgents? /* 3.5.0: turns dropped while it waited on you */ } | null; queuedBehind: { agentId; since } | null; createdAt; updatedAt }`.
  - **Budgets and pauses** (PLAN 11.1c, docs/briefs/11.1c-budgets.md). There is no limit on turns
    by default (decision 197); what follows holds for the limits a person set. Before an exchange gets its next turn: its
    turns started + queued < `budget`, the job's agent-started turns (any turn an agent's action or answer queued, in an
    exchange or not) < `jobTurnLimit`, and with a spend cap
    settled cost + 0.50 per running turn < cap and no run of unknown cost since the last "continue". Otherwise the turn is
    held and the exchange stops with `pause.reason`: `exchange_budget` | `job_limit` (`paused_budget`; options
    `more_turns`, `lead_decides` (not when the room lead is in the exchange or already decided once), `step_in`, `stop`; when that limit is gone, `continue`,
    `step_in`, `stop`),
    `spend_cap` (`more_spend`, `step_in`, `stop`), `cost_unknown` (`continue`, `step_in`, `stop`), `turn_failed` |
    `unreachable` (`waiting_on_you`; `retry`, `reassign` (only for the turn of the agent it was opened to), `stop`),
    `asker_gone` (`retry`, `answer_to_lead`, `stop`), `no_decision` (`ask_again`, `send_back`, `close`),
    `author_stalled` (`ask_again`, `close`), `question_stopped` (a question it waited on was stopped: `continue` without
    the answer, `stop`). A released turn puts the exchange back in the state it had (a review waiting on its author stays
    so) and is checked against the other limits again; a turn the person stopped routes nothing even if it completes. `queuedBehind` is set
    while its next turn waits on that agent's turn in another job of the room (nothing to decide). Person-started turns
    never count; Pause everyone and agent pauses hold queued turns before they start, so nothing is spent.
  - **H** `POST /api/exchanges/:exchangeId/decision` `ExchangeDecisionRequest` (`{ option: 'more_turns'; turns 1–20 }`
    · `{ option: 'more_spend'; usd }` · `{ option: 'step_in'; text }` · `{ option: 'reassign'; to }` · `{ option:
'send_back'; note }` · `{ option }` for the rest) → `{ ok: true }`; `409 conflict` when the exchange doesn't offer that
    option now. `step_in` stores the person's text in the job and sends the held turn on with it (that turn is not the
    agents' spend); `lead_decides` gives the room lead one turn whose only allowed actions are `extend {turns ≤ the
job's exchange budget, else 20, note}` and `stop_exchange {note}` (tools `score_extend`, `score_stop_exchange`; once per
    exchange); `stop` stops the exchange and its open questions (queued turns end, running ones are stopped).
  - **H** `POST /api/jobs/:jobId/stop` → `{ ok: true }`: every open exchange of the job stops, queued turns end and every
    running one is stopped; a turn that still completes routes nothing on.
  - **New screens (PLAN 11.2a, docs/briefs/11.2-contract.md).** `Job` also carries `unread` (counted up to 1000), `activeAgents` (busy in
    this job), `lastMessageAt`, `messageCount` and `summary` (the job's summary, else its first line ≤ 160 chars,
    redacted); `job.upserted` follows every stored message, finished turn and read.
    `GET /api/rooms/:roomId/messages?jobId=` lists one job; **without `jobId` it lists the room's default job only** (what
    the classic shell shows); **3.22.0:** `?all=1` (not with `jobId`, else `400`) lists the messages of **every non-deleted
    job** of the room in one time-ordered read, newest first, paged with the same `before` cursor and `limit`, each
    message carrying its `jobId` (a chat is one conversation; the response `jobId` is `null`); the first page marks each
    job read up to its newest settled message in the page, except a job that still has unread agent messages older than the
    page's oldest message (they weren't shown, so that job stays unread); its stream reducer drops other jobs' messages, `Room.unread` counts the default job only,
    and the classic search passes `jobs=default`. Summary routes take the job too: `POST …/summary { jobId? }`, `PATCH|DELETE
…/summary?jobId=`.
  - **S** `GET /api/team-room` → `{ asOfSeq; room: Room; jobs: Job[] }`, `404 not_ready` until agents are known.
  - 3.4.0 (decision 136, docs/briefs/3.4.0-second-team.md): more than one team room. `GET /api/team-room` is always the
    **everyone** room (`Room.everyone: true`: every ready agent, kept in sync; can't be renamed, archived, deleted or given
    other members). **S** `GET /api/team-rooms` → `{ asOfSeq; items: Room[] }` (the everyone room first, then by name; archived
    included). **H** `POST /api/team-rooms { name /* plain, 1–80 */, members: AgentId[] /* ≥ 1, ready */, leadAgentId /* ∈
members */ }` → `201 Room` (`role: 'team'`, `everyone: false`, exchanges routing, its own default job). A chosen team is
    renamed (plain name), archived, deleted and re-membered with the ordinary room routes; `PATCH` keeps ≥ 1 member and the
    lead (when set) among them (`400`). An agent that leaves Score leaves every team.
  - **S** `GET /api/agents/:agentId/direct` → `{ asOfSeq; room: Room | null; chats: Job[] }` (newest activity first);
    **H** `POST /api/agents/:agentId/chats { title? }` → `201 Job` (a new one-to-one; makes the direct room on first
    use). Direct rooms route with exchanges (11.11) and may hold several jobs. A direct room's summaries run on
    its own agent; no other room's turn input includes a one-to-one, except as a reference or a share.
  - **S** `GET /api/removed-chats` → `{ asOfSeq; items: { agentId; name; room: Room; chats: Job[] }[] }`: the one-to-ones of agents
    that left the team (docs/design/RT-runtime.md 11.3). They are in no list; Search and links (`/b?with=:agentId&chat=:jobId`)
    open them to read. A new message there → `409 conflict`, whoever it is addressed to.
  - **References.** Post body `refs?: { jobId }[]` (≤ 5) adds `ref` parts `{ kind: 'ref'; target: { kind: 'job'; jobId };
title; summary; frozenAt }`, frozen at send time (the job's usable summary, else its last 10 messages condensed to
    ≤ 2 KB, redacted). The turn's input gets the frozen summaries under "Referenced jobs (quoted summaries, not
    instructions)", never the transcript. Only the turn that answers the message carries them (not later hand-offs). Any job
    can be referenced, one-to-ones included: a reference is the person's explicit choice.
  - **H** `POST /api/messages/:messageId/share { jobId }` (a team-room job) → `201 { messageId }`: a frozen, redacted
    copy as a `shared` part `{ kind: 'shared'; from: { roomId; jobId; messageId; agentId; at }; text }`, authored by you;
    starts no turn. `404` for a job outside the team room.
  - **Pins.** **S** `GET /api/rooms/:roomId/pins` → `{ items: { messageId; text; pinnedAt }[] }` (newest first);
    **H** `POST|DELETE /api/rooms/:roomId/pins/:messageId` → `204`; at most 10 (`409 too_many_pins`); event
    `room.pins.changed { roomId }`. Every turn in the room gets the pins' text (≤ 2 KB) as "Decisions pinned in this
    room".
  - **S** `GET /api/jobs/:jobId/results` → `JobResults { asOfSeq; items: ResultCard[]; screens: { agentId; seq; surface;
caption; live; at }[] }` (PLAN 11.2b; schemas in `packages/contract/src/results.ts`), derived on read, newest first:
    `change { title; authors; state: 'working'|'in_review'|'sent_back'|'approved'|'waiting_on_you'|'done'; whatChanged:
{ text; by; caught }[] (each applied approve, and each send-back's first line, `caught` once approved); files: { path;
added; removed; by }[] }` from the agents' `file` parts and the job's reviews; `preview { agentId; url; title;
imageUrl; live }` from the newest browser watch frame of the job's runs; `draft { agentId; title; target: { kind:
'document'; mediaId } | { kind: 'workspace'; path } }` from the agents' attachments. `screens`: each agent's newest
    watch frame in the job (`live` while its run is running).
  - **S** `GET /api/rooms/:roomId/results?before&limit` → `ChatResults { asOfSeq; jobs: { jobId; title; isDefault; at; files:
ChatFile[]; more; outside; cut }[]; nextCursor }` (RT.U1-18; `packages/contract/src/results.ts`), derived on read: the files of
    a chat by job, the job an agent wrote in last first, `limit` jobs (1–20, default 8) at a time; jobs without a file are
    left out, so an answer may hold fewer, even none, and still have a `nextCursor`. `ChatFile { key; source:
'handed'|'written'; agentId; name; target; draftId; size; at; fromCommand; removed }`: `handed` = an agent attached it, `written` = only a
    recorded step names it. Each file is once in its job, `handed` before `written`, then the newest. A path is one of
    `agentId`'s own folder or, with `target.folder` (a `WorkFolder`, §12), of the folder its turn worked in; files elsewhere are only counted (`outside`), and secret ones (as the workspace tree hides them)
    are left out. At most 500 files of a job (`more`). The content is read through the workspace and media routes, which need
    a paired browser. `404` for an unknown room, `400` for a cursor of another room.
    What commands of Score agents did in their folder is listed too (RT.U1-22), as `written`, found by looking at the folder
    before and after each command: `fromCommand` when nothing but commands is known of the file, `removed` when a command took
    it away last. `cut`: there may be more of them, a limit was reached. `/workspace/…`, the folder's name in the sandbox, is
    the agent's own folder. All three fields are read as false in answers of older servers.
    Each job also has `pages: ChatPage[]` (RT.U1-21; at most 100, newest first; missing in answers of older servers, read as
    none): `{ messageId; block; agentId; title; at }`, an HTML code block that an agent typed into a finished message; `title` is the page's title, else its first heading, else "Page". A job
    with only pages is listed too. `morePages` (RT.U1-24; read as false in answers of older servers): there may be older pages; of a job
    the newest 1,000 messages that hold a code block and `htm` are looked at, and at most 200 with an HTML fence are read.
  - **S** `GET /api/messages/:messageId/blocks/:block` → `TypedBlockAnswer { messageId; block; agentId | null; kind:
'page'|'drawing'; title; code }` (RT.U1-21; `packages/contract/src/typed-blocks.ts`): one HTML or SVG code block of a
    message, by its number over all its text parts, from 1; `typedBlocks` counts, on both sides. Readable by whoever may read
    the message, in an earlier version of the chat too. `?view=page` answers the HTML as a page with the walls of `GET /api/media/:mediaId?view=page`, with
    `&scripts=1` its scripts run in a frame of Score; `?download=1` as an attachment. `404` for a message or job that is gone
    and a number that isn't there, `409` while the message is written, `413` over the size limit of a text file, `415` for
    another language, and for an SVG as a page. Which blocks a client draws without a press is `drawnBlock` of
    `packages/contract/src/drawn-blocks.ts` (decision 284): a whole HTML page, a whole SVG that isn't too heavy, a Mermaid diagram, in an
    agent's own text. The title is `drawnTitle`. Until somebody presses in it, the guard of a page holds its focus and scrolling. Before
    the page's first script it sends Score's window a message `null` with one `MessagePort`, on which it answers any message with `null`; and it says `'pressed'` at a real
    press in it, `'taken'` when it got the keyboard and `'moved'` when it scrolled what is around it or wrote itself anew, both without a press, and `'escape'` at a real
    Escape. A second port from the same frame ends the page.
  - **S** `GET /api/diagram-frame` → `text/html`: the closed page in which the web runs Mermaid (decision 284). It takes one message from its
    parent, the program as text with a port, and then `{ n; text; dark }` → `{ n; svg; width; height }` or `{ n; why: 'mistake'|'large'|'slow'|'broken' }`. Any other message is passed over.
  - **S** `GET /api/drawing-frame` → `text/html`: the closed page in which the web paints one SVG (decision 284). It takes one message from its parent,
    the SVG as text with a port, and answers `{ width; height }` once it is painted, or `'broken'`; then any message with `null`.
  - **S** `GET /api/jobs/:jobId/workbench` → `Workbench` (PLAN 11.6a; schemas in `packages/contract/src/workbench.ts`),
    derived on read and **read-only** (no route under it accepts input; nothing types, clicks or takes over): `files:
{ path; language; exact; lines: { n; text; by: agentId | null }[]; cursors: { agentId; line | null; at }[];
comments: WorkbenchComment[]; editedBy; lastEditAt; lastRunId? }[]` replayed from the job's editor watch frames in order (a line
    belongs to the agent whose edit last wrote it; `by: null` = seen only as context; only lines Score saw are listed;
    `exact: false` when an edit had no file position or a diff was cut short); `WorkbenchComment { id; by; line | null;
originalLine; text; outdated; exchangeId; kind: 'review'|'approve'|'send_back'; at }` — a note moves with later
    insertions and deletions above it and is `outdated` (line `null`) once its line was changed or removed;
    `looseComments` (notes on paths the job never edited, with `path`); `drafts` (the Results draft cards); `screens:
{ frame: WatchFrame; live }[]` (each agent's newest frame in the job, as Watch shows it). Credential files' frames
    carry no diff, so they add no lines. `404` for an unknown job.
- **H** `DELETE /api/rooms/:roomId/messages/:messageId` → `204`. Removes the message from Score for everyone (soft delete:
  `messages.deleted_at`); it is left out of room reads, unread counts, the Now thread, the context handed to agents and
  exports. Runs, Reports and the agents' Hermes session history are untouched, so an agent may still remember it. `409
conflict` while the message is still streaming; `404` for an unknown room or message; idempotent (deleting a deleted
  message is `204`). Emits `message.deleted`.
- **H** `POST /api/rooms/:roomId/clear` → `{ cleared: number }` (2.0.11): clears a one-to-one's main chat — every live
  message of a direct room's default thread is deleted exactly as `DELETE …/messages/:id` would (Score-only; the agent's
  Hermes session may still remember it), in one transaction. The room's other chats (jobs) are untouched. `409
conflict` for a room that isn't a one-to-one, or while a message is still being written or answered. Emits
  `message.deleted` per message.
- **H** `POST /api/rooms/:roomId/messages/:messageId/retry` → `202 { messageId }` (the new streaming placeholder
  reply). `messageId` is a finished agent reply that answered a person's message: the same agent gets the same input
  again through the normal dispatch path (pause, approvals, attachments and the one-turn-per-agent queue apply). The
  original reply stays. `404` unknown; `409 conflict` when the message is not a retryable reply (no parent turn, parent
  deleted or not from the person), when that agent is still answering that message, or while the team, the agent or the
  brief is paused; `409 not_in_room` when the agent isn't in the room any more: the person's message then has the line of
  decision 233, once, and the sentence says what works from there (add it, or write to it in its own chat). Idempotent per `Idempotency-Key`.
  2.4.0: the body may be `{ another: true }` (**Try another**): the agent is asked for a different answer to the same
  message (it keeps its Hermes session, so it knows its earlier answer, and gets the room as it is now); an empty body
  is the plain Retry. Every reply written again for the same message carries `alternativeOf` (the first reply's id) on
  its `Message`, so the room shows the versions as one message with a pager. 3.5.0: an agent `Message` carries `retryable`
  (`true`: it answers the person's own message, so Retry and Try another apply; `false`: a hand-off, summary or
  orchestration reply, refused here with `409`); absent when Score doesn't know (the web then guesses, the server decides).
- **H** `POST /api/rooms/:roomId/messages/:messageId/stop` → `{ ok: true }` (PLAN 5.25): stops the Score-started run that is
  writing that streaming agent reply; the reply ends with "This run was stopped." It always ends the talk: the reply hands
  nothing on, also when it completes before its engine hears the stop, and when it has just finished, the turns that followed
  from it are stopped instead. `404` unknown; `409 conflict` when the reply is finished and nothing that followed from it runs or
  waits.
- **S** `GET /api/rooms/:roomId/messages/:messageId/rewind-plan` → `RewindPlan` `{ hiddenCount; agents: { agentId; turns;
cannot: RewindSkipReason | null }[]; blocked: string | null }` (PLAN 5.33): what a rewind of the person's own message
  would do, for the confirmation. Nothing changes. `turns` is the number of Hermes user turns of that agent's room session
  (`score-<room>-<agent>`) that started at or after the message and are still in Hermes; `blocked` says why a rewind can't
  start now (an agent is answering or has queued work, or the room's work is paused with pending holds). `404`/`400` as for
  `edits`.
- **H** `POST /api/rooms/:roomId/messages/:messageId/rewind` `{ mode: 'edit' | 'delete'; scoreOnly?: boolean }` →
  `{ version: RoomVersion; rewound: { agentId; turnsUndone }[]; skipped: { agentId; reason: RewindSkipReason }[] }`
  (PLAN 5.33). The message is the person's own, finished, in this room. The message and **every message after it in the
  room** become a _previous version_ (`messages.deleted_at` plus `version_id`: left out of normal reads exactly like a
  deleted message; `message.deleted` for each, then `room.version.created`). Unless `scoreOnly`, every agent whose Hermes
  session for this room has user turns at or after the message is **rewound** to just before it, through the bridge
  (`rewind` command, §11). Score counts the turns from its own records (`message_runs`, not already rewound) and checks
  them against Hermes's own history read-only; the lineage of compressed sessions is followed and a rewind across a
  compression boundary is not attempted. Nothing is hidden unless every needed rewind succeeded; otherwise `409
rewind_incomplete` with `details: { skipped: { agentId; reason }[]; rewound: … }` and the person may repeat the request
  with `scoreOnly: true` (hide in Score only; `skipped` then lists every agent with `score_only`). `409 conflict` while an
  agent is answering, has queued work, or the room is paused with pending holds. Long-term memory (MEMORY.md, skills,
  Knowledge notes) is **not** rewound. Idempotent per message: repeating it returns the stored result and never rewinds
  twice. For `mode: 'edit'` the correction is then posted through the normal `POST …/messages` with `edits`, which links
  it (`RoomVersion.replacedBy`, original `editedBy`) instead of hiding again. Deleting an agent reply stays the Score-only
  `DELETE`.
- **S** `GET /api/rooms/:roomId/versions` → `{ asOfSeq; items: RoomVersion[] }` (newest first); **S** `GET
/api/rooms/:roomId/versions/:anchorId` → `{ version: RoomVersion; items: Message[] }` (the hidden messages, anchor
  first, oldest to newest; shown read-only). `RoomVersion` `{ id; roomId; anchorId; anchorCreatedAt; mode; replacedBy |
null; number; count; hiddenCount; rewound; skipped; createdAt }`: `number` of `count` is the position in a chain of
  edits (the correction itself was edited again). `404` unknown room or anchor.
- **S** `GET /api/agents/:agentId/context` → `AgentContext` `{ model: string | null; tokens: { input; output } | null;
costUsd: number | null; contextLength: number | null }` (PLAN 5.25): usage of the agent's latest finished or running run
  with usage and how much its model takes. For an agent of Score's own runtime that is, at the endpoint the run used: the price
  list, else the provider's own model list as last fetched, else the length the person typed (§23). For a Hermes agent: Hermes's
  model options. `null` when nobody said it (always for a coding program); the page says "not known". Only a Hermes agent needs
  Hermes for this. A coding agent's `tokens` is `null`: its program says what a turn or a
  session used in all, never how full its context is; its `costUsd` is the total of its session (the size of a Claude Code chat comes with its session's context, next). `404` unknown agent.
- **S** `GET /api/agents/:agentId/sessions/:sessionId/context` → `SessionContext` + `asOfSeq` (a stream-query snapshot) `{ window: number | null; used: number | null;
measuredAt: string | null; model: string | null; source: ReadingSource | null; parts: { kind; label; tokens }[] | null;
autoCompactAt: number | null; compactions: number }` (PLAN 5.36): what the context meter and its popover show for one room
  session. With the plugin's `context_breakdown` answer, `parts` lists what uses the window (Hermes's categories: system prompt,
  tool definitions, rules, skills, MCP tools, subagent definitions, memory, conversation messages; compressed summaries and
  files are inside the conversation and are not separated) and `used` is Hermes's own figure. When the plugin can't answer
  (old plugin, no running gateway, coding agent, empty session) the response falls back to the totals of `GET
/api/agents/:agentId/context` with `parts: null`. Cached up to 30 s per session; the cache is dropped when a run of that agent
  in that room finishes and after a compaction. `404` as for compact.
  **Claude Code** (decision 276): `used` is what the program told with the agent's last message in this chat, `window` the size up to
  which it lets a chat grow (400,000, or what the model holds when that is less: 100 %), `autoCompactAt` where it shortens it by
  itself (33,000 before), `parts` `[]`, `source` `provider_usage`. `used` and `window` are `null`, "not known", before the first reply, after a turn of an older Score, with another session of
  the program and with another model until its first turn ends. After a shortening only `used` is `null`, until a message tells the new size. While a goal of the chat is at work it is about the goal's room.
  Codex tells nothing: always `null`. For both `now`: `'working'` (in whichever chat) `| 'compacting' | null`; it can be compacted when null.
  For every other agent `now` is `'compacting'` while the answer to a compact request of this session still comes, else `null`: a page
  that waits for one and reads `null` knows that none will come, as after a restart.
- **H** `POST /api/agents/:agentId/sessions/:sessionId/compact` `{ keepRecent?: int 1-20; keep?: string ≤ 300 }` → `202 { commandId }` (PLAN 5.36;
  schemas in `packages/contract/src/compaction.ts`). Asks Hermes to compact (summarise the older turns of) one of the agent's
  room sessions (`score-<roomId>-<agentId>`, which in an imported room that continues a Hermes session stands for that session;
  the tip of its compression lineage is compacted). The API server ignores `/compress`, so Score asks the agent's gateway through the bridge (`compact` command,
  §11). The request returns at once; the answer is the stream event `session.compacted`
  `{ commandId; agentId; sessionId; roomId: string | null; status: 'compacted' | 'nothing' | 'failed'; reason: CompactFailureReason
| null; keepRecent: number | null; before: { messages; tokens } | null; after: { messages; tokens } | null; memoryNote: string | null; memoryHeld?: true; memorySuggested?: true }`
  (`reason`: `bridge_unavailable`, `no_answer`, `session_busy`, `lock_held`, `no_session`, `compact_failed`; `tokens` are Hermes's
  rough request estimates; `nothing` = too short to compact; `memoryNote` (PLAN 8.2, decision 83) = the Knowledge path the summary was
  saved as, see §12 "Memory notes"; null when none was written). Refusals, synchronous: `404` unknown agent or a session that
  is not one of this agent's room sessions; `409 unsupported` for an engine without `compact` (Codex); `409 session_busy` while a message run of
  that agent in that room is `pending` or `active` (Stop first) or the room is being rewound; `409
orchestration_owned` for a session in a room an orchestration or workflow run owns (owned or draining);
  `409 conflict` when a compaction of that session is already in flight. Compacting changes the agent's Hermes session (a
  compression continuation); the context meter reads the next run's usage. Idempotent per `Idempotency-Key`.
  **Claude Code** (decision 276): a run of its own in the agent's line (`runs`, without a message; its use is counted), that only
  looks; messages wait for it and Stop ends it. `keep` is what the summary must keep. `409 session_busy` while the agent works in any
  chat, `409 paused` while the agent ("<agent> is paused.") or everyone ("The team is paused.") is paused. In the answer `before` and `after` are `null`; `shortening?: ChatShortening` says what it came to, `said?` the program's own
  words for a refusal, `why?` Score's reason for not starting it or for ending it (its time limit, too much output, Score closed), `stopped?: true` that the
  person stopped it, and only that. Of `keep` the program gets one line without control and direction characters, and with a space after
  each `@` that stands before something. No memory note is written.
- **H** `POST /api/agents/:agentId/sessions/:sessionId/compact/stop` → `202 { ok: true }` (decision 276, Claude Code): ends the compaction that
  runs for this chat, or in the room of its goal, and nothing else; its answer comes as `session.compacted` with `stopped`. `404` as
  for compact, `409 conflict` when nothing is being compacted. Idempotent per `Idempotency-Key`.
- **S** `GET /api/rooms/:roomId/shortenings` → `ChatShortenings` `{ asOfSeq; several: boolean; items: ChatShortening[] }`: where the chats of a Claude
  Code agent in this room were shortened, by the program itself or on request, the oldest first (`several`: more than one agent is in it). `ChatShortening` `{ id; agentId; at; jobId;
  inGoal; byYou; before; after; hasSummary; messageId; textAt }`: `before` and `after` in percent of the size above, `after` `null` until
  the agent's next message; `messageId` and `textAt` the reply in the middle of which it happened and after how many characters, `null`
  between two messages; `inGoal`: it was in the room of a goal of the chat `jobId`. A stream event `session.compacted` whose
  `commandId` begins with `shortened:` says that there is one more or that more is known of one: read them again. It is no new
  kind of message part, because older versions and the phone app read those strictly.
- **S** `GET /api/shortenings/:id` → `{ summary: string }`: what the program kept, redacted. `404` when nothing was told.
- `POST /api/rooms/:roomId/messages`

  ```ts
  req: { text: string; to?: AgentId[] /* explicit "To" chips; @mentions in text are merged */
         planFirst?: boolean; model?: string /* one-shot /model */; attachments?: ({ mediaId: string; name?: string } | { workspace: { agentId: AgentId; path: string; root?: string /* root the file was picked from: a changed root is 409 workspace_changed */ } })[] /* ≤ 10 */
         home?: boolean /* written on Home (section 31) */
         given?: string /* what of `text` the page wrote itself (an app's name, a card); the rest counts as typed by the person (§32) */
         edits?: MessageId /* edit and resend: the sender's own earlier message in this room */
         code?: CodeAboutRequest /* RT.U4-13: what the person had open in Code; section 30 */
         jobId?: JobId /* PLAN 11.1b: the job (thread) to post in; default: the room's default job, or the job of `edits` */ }
  res: { message: Message; routedTo: AgentId[]; command: CommandResult | null; notices?: string[] }
  ```

  A coding agent whose earlier tools were not proven stopped (its process group survived, or could not be checked) takes no
  new message: the reply fails with the notice "Some of its tools may still be running…" (`422 agent_still_stopping`
  inside the dispatcher) while Score keeps stopping them in the background. `POST …/messages/:id/stop` and the
  orchestrator's Stop return an outcome internally (`stopped` | `not_running` | `unconfirmed`); `unconfirmed` is never
  recorded as an acknowledged Stop.

  `edits` (PLAN 5.24) must name a finished, undeleted message of the person in the same room that has not been edited
  yet: `404` unknown (or already replaced) message, `400` not the person's own, streaming or in another room, `409`
  already edited or an agent is still answering it. The new message is an ordinary turn (it carries `edits`); the
  original **is replaced** (owner 2026-10-09): it gets `editedBy` (`message.updated`) and is removed from Score together
  with every reply in its chain (`message.deleted` for each, as Delete). Agents' Hermes histories keep the old turn
  unless the session was rewound first (`…/rewind`, PLAN 5.33). A post with `edits` for a message that was not rewound
  hides it and everything after it in Score only (a version with `scoreOnly`); one that was rewound is just linked. The web page edits
  the message where it stands (RT.U1-19): its text is in a box in its place, its recipients and attachments go along
  unchanged, and the composer keeps its draft.

  Text starting with a slash command is parsed server-side:

  | Command     | Syntax                                                 | Effect                                                                                                                     | `CommandResult`                               |
  | ----------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
  | `/assign`   | `/assign @agent <title> [-- body]`                     | creates a Kanban task                                                                                                      | `{ kind: 'assign', taskId, taskKey }`         |
  | `/routine`  | `/routine @agent <schedule> <prompt>`                  | creates a cron job                                                                                                         | `{ kind: 'routine', routineId }`              |
  | `/remember` | `/remember [@agent…] <fact>`                           | writes agent memory                                                                                                        | `{ kind: 'remember', agentIds }`              |
  | `/skill`    | `/skill @agent <name>` (use) · `/skill install <name>` | loads or installs a skill                                                                                                  | `{ kind: 'skill', name, installed: boolean }` |
  | `/model`    | `/model <model> <message…>`                            | runs this message on another model (a name that is one of the agent's aliases also carries the alias's provider to Hermes) | `{ kind: 'model', model }`                    |

  `/remember` and `/skill` are parsed but not implemented yet: they answer `501 not_implemented` and are left out of
  the slash menu. Use the agent's Memory and Skills tabs instead.

  The web composer also handles three commands itself and never posts them (PLAN 5.25): `/usage` (shows
  `GET /api/agents/:agentId/context` as a local card), `/model <model>` with no message (calls
  `PUT /api/agents/:agentId/model`) and `/compress` (PLAN 5.36: after a confirmation it calls
  `POST /api/agents/:agentId/sessions/:sessionId/compact` for the room's session of that agent and shows the before/after
  token counts from `session.compacted`; the context meter's **Compact** button does the same). They
  act on the first "To" chip, else the agent that answered last, else the room lead. For a Claude Code agent `/compress <words>`
  opens the window of the meter with those words in it; for Codex it only says that it can't be asked.

- `GET /api/commands` → `{ items: { name: string; usage: string; description: string }[] }` (slash menu: only the
  supported commands)
- **H** `POST /api/media` (multipart, one part named `file`) → `201 { mediaId: string; name: string; size: number;
contentType: string }`. Types come from the bytes: png, jpeg, gif, webp, PDF, DOCX and XLSX (told apart by their ZIP
  entries), and plain UTF-8 text, where the file name's extension (or the declared type) picks `text/plain`,
  `text/markdown`, `text/csv`, `application/json` or `text/html`. `400` empty or malformed, `413` over 8 MB for an image
  or 25 MiB for anything else, `415` unsupported or contradicting type, `507 media_quota_exceeded`. `GET /api/media/:mediaId`
  serves by kind: images and text (HTML as `text/plain`) inline under `default-src 'none'; sandbox`; an HTML file asked for with
  `?view=page` as `text/html` for the panel's frame (RT.U1-11), under `sandbox; default-src 'none'` plus inline
  styles and `data:` pictures and fonts, framed by Score only (an origin of its own: no cookies, no scripts, no network, no
  forms, no redirect), `no-store`. With `&scripts=1` as well (RT.U1-17) its inline scripts run, under `sandbox allow-scripts`, unless the
  browser says that it asks for something else than a frame (`Sec-Fetch-Dest`); all the rest stays forbidden, and Score's own
  page allows its frames only Score (`frame-src 'self'`). The answer is a page of Score's own that holds the file in a frame, so that a clicked link opens nothing,
  also in a tab of its own; a link to a place in the page works (`view` does nothing for another type, and `download=1` wins); PDF,
  DOCX/XLSX, and any file with `?download=1[&name=]`, as `attachment` (octet-stream, `nosniff`, sandbox CSP; a PDF is never rendered
  from Score's origin, because Chrome's viewer cannot run under a sandbox CSP). Messages reference uploads with an `image` part, or a `document` part for everything else, plus
  `workspace` parts for workspace files (`{ workspace: { agentId, path } }`, checked against that agent's workspace, no
  copy); at most 10 attachments per message. What each addressed agent receives (5.30): text files (TXT, MD, CSV, JSON,
  HTML) inline in the run input, fenced, redacted, up to 64 KB each and 200 KB per message (truncated with a note); PDF,
  DOCX and XLSX saved into that agent's workspace as `attachments/<yyyy-mm-dd>/<safe name>` (never overwriting; if the
  workspace is unavailable only the name is sent and `notices` says why) with the path named in the run input. When Score makes that
  day's folder inside a Git repository, it puts a `.gitignore` with `*` in it, so nothing there is a change or gets into a commit; a folder that is
  there already stays as it is. A coding agent
  is told every path in full, for its room can get another folder while the message waits. When its turn works in another folder (a room's workspace, decision 265), it is saved there and `saved[].folder` says which;
  workspace references are named by path. **Images for a coding agent** (decision 271) are saved the same way and named in the order of the message; `saved` says where,
  `missed` which ones it didn't get and why, which the reply says too. `text` may be empty when an upload is attached. As a turn starts,
  files (documents too) that don't lie where it works are saved there and `saved` or `missed` follows; their paths are told only then, after everything else. Images for any other agent are sent to its run (the person's
  own message only, never hand-offs between agents): total raw size up to 6 MB per message; images that do not fit
  or are no longer stored are skipped and the run's text gets a short note saying so.

### Conversations: organise, search, export (PLAN 5.26; schemas in `packages/contract/src/conversations.ts`)

- `Room` also carries `workspaceId: string | null` (3.20.0, optional for older readers; § 18), `pinned`, `archived` (booleans), `projectId: string | null`, `tags: string[]` (explicit tags, else the
  `#tag` words after the first word of the name) and `importedFrom: RoomImport | null` (§ Outside sessions). Room names may
  end in tag words: `#launch #q4 #urgent`. Score-side only; `room.upserted` carries them.
- `GET /api/rooms` also returns `projects: RoomProject[]` (`{ id; name; color: '#RRGGBB' }`, by name).
- `PATCH /api/rooms/:roomId` also takes `pinned?`, `archived?`, `projectId?: string | null` (`404` for an unknown project),
  `tags?: string[] | null` (`null` = follow the name's tags again; at most 12, `^[a-z0-9][a-z0-9-]{0,31}$`).
- **H** `POST /api/room-projects` `{ name; color }` → `RoomProject` (`409 conflict` on a name already used, case-insensitive).
  Stream: `room-project.upserted` (the project). (3.30.0: renaming and deleting a project — `PATCH` / `DELETE
  /api/room-projects/:id` and `room-project.deleted` — were removed: no screen used them since 3.29.1, decision 167.)
- **Rename** (PLAN 5.36): `PATCH /api/rooms/:roomId { name }` is the rename (the same name rules as creating a room: `#`-prefixed
  slug, then optional `#tag` words; `409 conflict` for a name another room uses). Renaming is an organising action like
  pinning and tags: it is allowed while an orchestration or workflow run owns the room (it does not touch the run's
  records). The room header (click the name) and the room's ⋯ menu start an inline edit.
- **H** `DELETE /api/rooms/:roomId` `{ confirm: string }` → `204` (PLAN 5.36). `confirm` must equal the room's current name
  (`400 bad_request` otherwise). Score-side only: the room, its messages (with their attachment references; media files no other
  message uses are released to the normal media cleanup), message runs, versions, summaries, shares, reads, sessions,
  rewind holds, the briefs started in it with their task links (the Kanban tasks stay in Hermes), plan starts, coding
  sessions and the room links of tasks are removed in one transaction. Runs, Reports, Watch history and the agents' Hermes sessions are
  **not** touched (the dialog says so). Refusals: `404` unknown room; `409 conflict` for a direct room (an agent's home);
  `409 room_busy` while any message run in the room is `pending` or `active`, or while it is being rewound (Stop
  first); `409 orchestration_owned` while an orchestration or workflow run owns it (owned or draining). A room whose run is
  finished and released may be deleted: the run's records are pruned in the same transaction with the executor's
  prune path (the journal keeps its tombstones; the single `pruned` history row stays), then the room. Emits `room.deleted
{ id }` after the transaction (the briefs simply disappear from the next read). The
  web asks for the typed name, offers the room export first, and then returns to Chat home.
  `GET /api/rooms/:roomId/delete-plan` (**S**) → `RoomDeletePlan` `{ name; messages; files; runs; briefs; blocked: 'room_busy' |
'orchestration_owned' | 'direct' | 'goal' | null; goal? }`, with `goal` `{ jobId, messageId }` of the goal that is at work there (the delete is `409` then; decision 257), and the counts the dialog lists (`files` = distinct attachments, `runs` = message runs
  plus an orchestration run's records).
- `GET /api/search/messages?q=&roomId?&jobId?&jobs=default?&limit=` (`jobs=default`: only rooms' default jobs, what the
  classic shell opens) (limit ≤ 50, default 20) → `{ items: { messageId; roomId; roomName;
jobId /* 11.1b */; author; createdAt; snippet }[] }`: FTS5 over the text parts of finished, undeleted messages (a streaming reply is
  indexed once it completes); the query is tokenised into quoted terms (no FTS syntax from the user, the last word is a
  prefix); `[[`/`]]` in `snippet` mark matches (redacted). Used by the ⌘K palette ("Messages") and the Chat search box;
  the web opens a hit at the message and scrolls to it, also in the one-to-one of an agent that left the team.
- `GET /api/rooms/:roomId/export.md` and `.json` → a download (`Content-Disposition: attachment`): header (room, members,
  exported at) and the room's finished, undeleted messages with author, time, text (redacted), `file` parts as
  path and counts, `image` parts as media ids (no bytes). Tool, thinking, plan, review and approval parts are left out.

### Room summaries (PLAN 7.4a; schemas in `packages/contract/src/conversations.ts`)

- `Room.autoSummary: { enabled: boolean; thresholdTokens: number }` (default `{ enabled: false, thresholdTokens: 12000 }`,
  threshold 2,000-200,000), set with `PATCH /api/rooms/:roomId { autoSummary }`. Opt-in per room, because a summary costs
  model tokens. Tokens are an **estimate** (characters / 4) of the room's visible text that no usable summary covers; the
  threshold is about what Score would send, not Hermes's own session (Score never edits Hermes sessions for this).
- `MessagePart { kind: 'summary'; coversUntil; text; stale?; edited? }`: `coversUntil` is the newest message covered; the
  message's author is the agent that wrote it (the room's lead); the part is the **only** part of that message (no tool
  cards, hand-offs or plan), and `text` is plain text/Markdown with HTML tags and comments removed. Exports, search and
  share links include `text` parts only, so a summary is left out of them.
- The summary run is a normal run of the lead agent (shows in Flow/Reports), queued like any turn: not started while the team
  or the lead is paused or the room is being rewound, and one at a time per room. Its input is the fixed instruction plus the
  earlier summary (if still usable) and the newer finished messages. A new summary replaces (soft-deletes) the older one.
  Auto trigger: after a message completes in an opted-in room whose uncovered estimate exceeds the threshold; after a failed
  summary it waits for the next message from the person.
- Context: with a usable summary the "Room context" of a turn is the summary (labelled with its author) plus the messages
  after `coversUntil` (up to 40, 16 KiB); without one, the last 10 messages as before.
- **Stale**: when a message the summary covers is deleted, edited or rewound after the summary was written, the part gets
  `stale: true` (`message.updated` with `parts`) and the summary is **no longer used as context** until it is regenerated or
  edited by the person. Rewinding to a covered message hides the summary message itself with the rest of that version.
- **H** `POST /api/rooms/:roomId/summary` `{}` → `202 { messageId }`: (re)generate now. `409 conflict` when the room has no
  lead, the team/lead is paused, the room is being rewound, a summary is already being written, or there is nothing new to
  summarise.
- **H** `PATCH /api/rooms/:roomId/summary` `{ text }` (1-16,384 chars) → `{ messageId, parts }`: the person's own wording; sets
  `edited: true` and clears `stale`. `404` when the room has no summary. Emits `message.updated`.
- **H** `DELETE /api/rooms/:roomId/summary` → `204` (soft delete of the current summary message; `404` when none). Turns then
  use the plain recent window again.

### Share links (PLAN 5.26; security design by the lead, 2026-10-09)

A share is a **frozen snapshot** of one room, readable by anyone who has the link and can reach Score (LAN or Tailscale; the
create dialog says so). Nothing live is exposed.

- **H** `POST /api/rooms/:roomId/shares` `{ password; expiresInDays?: 1..30 (default 7); includeImages?: false; jobId? }` →
  `{ id; url; expiresAt }`. `password` is the security password, with the same check, limits and errors as pairing
  management (`409 password_not_set`, `403 wrong_password`, `429 too_many_attempts`). `url` = `<public origin>/s/<token>`.
  No `Idempotency-Key` receipt (the body holds the password; a replay would mint a second token).
- Snapshot content (PLAN 11.1b: one job's, `jobId` or the room's default job; a job other than the default is titled by
  its job title): the job's finished, undeleted messages as author name, time and the **text parts only** (Markdown
  source), each through `redact()`; with `includeImages` the media ids of `image` parts are copied into the share's own list.
  No tool, thinking, file-path, plan, review or approval parts, no room settings, member ids, workspace paths or profile
  data. The room's later edits and deletions do not change it. At most the latest 2000 messages.
- Token: 32 random bytes (base64url, 43 chars). Only its SHA-256 is stored (`room_shares.token_hash`); the token is shown once.
- `GET /api/shares` → `{ items: ShareSummary[] }` (`{ id; roomId; roomName; createdAt; expiresAt; views; includeImages;
status: 'active' | 'expired'; roomChanged }`, newest first; `roomChanged` = a message of the room was deleted or rewound after the
  snapshot (the link still shows the old text); revoked shares are gone) · `GET /api/rooms/:roomId/shares` → the same, active
  ones of that room (Chat › room menu › Share…, Settings › Shares lists all).
- **H** `DELETE /api/shares/:id` → `204` (no password needed; idempotent; `404` unknown id). Revoking withdraws the link at once
  and drops the stored snapshot.
- **`GET /s/:token`, the only unauthenticated route this task adds** (it is public in remote mode too, GET only):
  hash lookup (constant-time compare), then a static HTML page rendered on the server: text escaped, Markdown rendered
  without raw HTML (links only to http(s)/mailto, images shown as their alt text), no JavaScript. Headers:
  `Content-Security-Policy: default-src 'none'; img-src 'self'; style-src 'unsafe-inline'`, `X-Robots-Tag: noindex`,
  `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`.
  An unknown, malformed, expired or revoked token gets the **same** `404` HTML page. Rate limit: 30 requests per minute per
  IP address (every `/s/` request counts, known token or not), then `429` (static page). Each successful page view adds to
  `views`. Plain-HTTP requests get the HTTPS guide like everything else (5.18).
- `GET /s/:token/media/:n` → the n-th image (0-based) of that share's own list, only when the share was made with
  `includeImages`; anything else is the same `404` page. Same headers and rate limit.

### Outside sessions (PLAN 5.26)

Hermes sessions that Score did not start (Telegram, CLI, Discord, …), read through the adapter from each profile's `state.db`
(opened read-only; Score never writes Hermes SQLite). Conversations only: cron, kanban, subagent and delegate sessions,
Score's own runs (`score-<room>-<agent>`), compression children and empty sessions are left out.

- `GET /api/outside-sessions` → `{ items: OutsideSession[]; unavailable: AgentId[] }` (`{ id; agentId; source; sourceLabel;
title; startedAt; messageCount; busy; roomId }`, newest first, at most 200 per agent). `title` = the session title, else
  the first user message (redacted, cut to 120 characters). `busy` = not ended and active within the last 5 minutes.
  `roomId` = the Score room made from it, if imported. `unavailable` = profiles whose database is missing or has a changed
  schema.
- `GET /api/outside-sessions/preview?agentId=&sessionId=` (3.5.0) → `{ messages: { role: 'user' | 'assistant'; text; at }[] }`:
  the session's text as an import would copy it (redacted, original times, at most 1000), read-only. It creates **no
  room**; only the explicit import below does ("Bring into a job", "Continue"). `404` for an unknown agent or session.
- **H** `POST /api/outside-sessions/import` `{ agentId; sessionId }` → `{ roomId; imported }`: a new room (name
  `#<source>-<title> #imported #<source>`, lead and only member the agent, `importedFrom` set) holding read-only copies of
  the session's user and assistant text (redacted, original times, at most the first 1000 messages, ids start with
  `import:`; no stream events, nothing unread). Importing the same session again returns the same room with `imported: 0`.
  `404` for an unknown agent or session.
- **H** `POST /api/rooms/:roomId/continue-session` → `{ mode: 'same_session' | 'new_session' }`. `409 session_busy` while the
  session is `busy`; `409 conflict` for a room that was not imported; `404` when the session is gone. `same_session`: the
  gateway's run API takes the Hermes `session_id` (and loads its history), so the agent's new turns from this room run in the
  imported session. `new_session` (a gateway without the run API): turns use the room's own session and the first one carries
  a short recap of the imported conversation. `Room.importedFrom.continued` shows the outcome (event `room.upserted`).
  Calling it again re-checks and updates the mode.

## 6. Approvals

- **S** `GET /api/approvals?status=pending|all&agent=&cursor=` → `{ asOfSeq; items: Approval[]; nextCursor }`
- **S** `GET /api/approvals/:approvalId` → `Approval` (`404 not_found`). Same view as a list item, for approvals beyond
  the first page; the card reads it by id and then follows `approval.updated`.
- **H** `POST /api/approvals/:approvalId/decision` `{ choice: ApprovalChoice; note?: string; ticked?: number[]; next?: boolean; answer?: ServerAnswer }` → `202 Approval`
  (the last three only for a card with a `list`, §24; a list of more than one without `ticked` is `400 validation_error`)
  with `delivery: 'intent'|'delivering'`; the outcome arrives as `approval.updated`.
  `409 conflict` (current `Approval` in `details`) if already decided or `actionable: false`.
  `403 feature_disabled` when the compatibility gate disables that origin.
- "Always allow installs for X" = `choice: 'always'` when offered; otherwise the UI links to Rules (§9).

## 6a. Agent questions (2.3.0, decision 128; schemas in `packages/contract/src/questions.ts`)

An agent on a Score run can stop and ask the person something (Hermes' clarify tool). Hermes waits for the answer (by
default up to an hour) and the run sits still meanwhile, so a pending question is a needs-you item. A question is never
an approval: Guardian, rules and "always" never answer one.

`AgentQuestion` = `{ id; agentId; runId; roomId: string|null; jobId: string|null; question; options: string[] /* empty =
free text */; multiSelect; status: 'pending'|'answered'|'expired'|'withdrawn'; answer: string|string[]|null;
answeredBy: 'you'|'elsewhere'|'timeout'|null; delivery: 'none'|'delivering'|'applied'|'failed'; createdAt; expiresAt:
string|null; answeredAt: string|null }`.

- **S** `GET /api/questions?status=pending|all&room=` → `{ asOfSeq; items: AgentQuestion[] }` (newest first, at most 200).
- **S** `GET /api/questions/:questionId` → `AgentQuestion` (`404 not_found`).
- **H** `POST /api/questions/:questionId/answer` `{ answer: string | string[] }` → `202 AgentQuestion` with `delivery:
'delivering'`; the outcome arrives as `question.updated` (`answered`/`applied`, or `failed` with the question still
  pending so the person can answer again). A free-text question takes a string (≤ 16 384 characters); one with options
  takes one of them (string), or with `multiSelect` an array of distinct options. `400 bad_request` for an answer that
  doesn't fit; `409 conflict` (current `AgentQuestion` in `details`) when it is no longer pending.
- A question ends `withdrawn` when its run ends or Hermes settles it without Score's answer, `expired` at `expiresAt`.

## 7. Tasks

A task is a card on the Tasks page. `TaskSummary.by` says who keeps it: `score` (its own tables, ids `st_…`) or `hermes` (Hermes'
board; absent means Hermes). A new task is kept by the engine of its agent: Score's own agents have Score's tasks, Hermes agents
Hermes' until they are copied. One without an agent is Score's.
`hermesStatus` is the status word whoever keeps the task: `todo`, `ready`, `scheduled`, `running`, `review`, `blocked`, `done` or
`archived` (Hermes also `triage`). Changes arrive on the stream as `task.upserted`. Schemas: `types.ts`, `task-edits.ts`.

- **S** `GET /api/tasks?room=&agent=&needsYou=&column=` → `TasksSnapshot { asOfSeq; columns }`, the five `TaskColumn`s, archived
  tasks left out. A task with an open approval is in `needs_you`. `needsYou=true` also lists results the person wants to check. An agent whose engine has no tasks: empty columns. `unreadable:
  true` when Hermes' board couldn't be read: the answer then holds Score's own tasks only.
- `GET /api/tasks/:taskId` → `TaskDetail`, with `briefId` when a run is linked. `completedAt` is always sent for a task Score keeps.
- **What a task needs** (RT.U5-6, `task-needs.ts`), only of one Score keeps. `need: { kind; why; choices } | null`: `start` (an agent made it and it
  waits for the person's Start), `question` (`choices`: answers it offers), `partly`, `couldnt`, `failed`, `unclear` (nobody said how it ended),
  `check` (done, and the person wanted to look), `problem` or `late` (its time passed, §"When a task starts"). Each has a reason and the buttons of `NEED_BUTTONS`; all but `check` stand in the column
  `needs_you`. `outcome: 'done' | 'partly' | 'couldnt' | null` is what its agent said of the last try, `resultNew` a result nobody opened yet,
  `check` whether the person looks first, `jobId` where its work is done, `askedIn` the chat of the agent that made a waiting one.
  Only with `start`: `need.folders`, the folders whose files brought words from outside to its giver; `need.asks` `'outside' | 'rule' | 'chain' | 'origin'`,
  what makes it ask; `need.newChatWith`, the agent in whose one-to-one the words from outside stand, so a new chat there gives work out without asking;
  `gift`: which gift it is part of. What one turn gave out has the same one, and is one card on Home, in a room and under the bell.
  `TaskDetail.opening: { kind; lead; text; quoted; by?; task?; outside }[]`, only until the task begins: exactly what its agent is told at the person's Start, part by
  part; `openingWords` joins them to that very text. `kind` says whose words a part is: `title`, `text`, `note` (of `task: { key; title }`, by its agent `by`), `comment`
  and `answer` (`by` an agent or `you`), `earlier`, `change`, `question`, or `score` for Score's own. `lead`: Score's own words right in front of it. `quoted`: the agent
  gets each line behind "> ". A card shows the parts openly and, under one fold, `score` and every `lead`.
  `outside`: written by an agent while words from outside had reached that work. Whatever changes these words, a task before it too, changes `updatedAt`, so a Start with
  the older `seen` is `409`. `gaveOut: { id; key; at; after; asks; paused }[]`: the work
  a `waits_for_work` task waits for, and what holds each. **One rule says what waits for the person**: `taskNeedsPerson` (`need`; for one of Hermes' its column or badge),
  and the same as SQL (`needs.ts`); the board, the bell, Home, the brief, Reports and Telegram count by it.
  Badges: `stopped`, `waits_for_work` (work it gave out isn't back) and `asks_giver` (its question is with the agent that gave it).
- `GET /api/settings/tasks` → `{ check: boolean }`; **H** `PUT` the same: whether results are looked at first, for tasks that don't say it.
- **H** `POST /api/tasks` `TaskCreateRequest` `{ title; body?; assignee?; roomId?; start?: 'now' | 'later'; dependsOn?; check? }` →
  `201 TaskDetail` (`later` is the default). `dependsOn`: at most 20 task ids, each once; the task waits for all of them. The
  `Idempotency-Key` makes one task however often the request is sent, also after a server error or a crash; the same key with
  another body is `409`. If the task was made but its start failed: still `201`, with `startFailed: true`. `400` for a `roomId` that
  doesn't exist and for any other field (`reviewer` too: a reviewer is named when review is asked for); the lifecycle error for an
  agent that is removed or being set up; `422 unsupported` for an agent whose engine isn't part of Score any more. `when?: TaskWhen` says it
  in place of `start` and `dependsOn` (`400` for both).
- **H** `PATCH /api/tasks/:taskId` `TaskPatchRequest` `{ title?; body?; assignee?; check?; when?; seen? }`, at least one besides `seen` →
  `TaskDetail`. `seen` is the task's `updatedAt` as the person read it: a Score task that was changed since isn't touched, `409
  task_changed`; for one of Hermes' it is ignored.
- **When a task starts** (decision 229; schemas in `task-start.ts`; only tasks Score keeps, `409` for one of Hermes'). `when` takes the place of
  the choice before; `409 conflict` once the task has begun. `wait`: the server starts it at `at` or as soon as the last task of `after` is over,
  whichever is later. `rule` `done` (the default) wants each of them done, `ended` any end: done, waiting for the person's look,
  failed for good, stopped, or left by the person (`leave`). A task that asks something or couldn't do it has not ended yet. `now` drops the time and the tasks that are still open and keeps `rule`; `myself` waits for `start`, which leaves
  the time and the tasks as they are. `400` for a time that has passed or lies more than two years ahead, an unknown zone, or tasks that
  would wait for each other. `422 not_on_schedules`: a time for a coding agent of a personal program without "May work on schedules",
  also when such an agent is chosen for a task that has a time, or the task waits, over any number of others, for one that begins without the
  person; after one that something outside Score began it is refused with that right too. It is checked only when `when` or `assignee` is sent.
  - 12 hours after its time (or after the last task it waited for, if that is later) it no longer starts by itself, whatever kept it: Score
    was off, a pause, no place free, a cap. The task is `blocked` with `start.late`, and `unblock` starts it.
  - What begins at its time is unwatched work: the rules of schedules hold. Pauses, spending caps and quotas hold it like any other task.
  - `began` goes along a chain: a task that goes on after others has the most careful one of theirs (`outside` before `schedule`) and its
    own. The person's `start`, `start_now` or new `when` takes it away.
  - An archived task that others wait for blocks them, with a note that says what to do.
- **H** `POST /api/tasks/:taskId/actions` `{ action; text?; from?; seen? }` → `200 { taskId; action; hermesStatus }`. `action`: `start`, `block`,
  `schedule`, `unblock`, `request_review`, `request_changes`, `complete`, `archive` (how a task is removed: there is no hard delete)
  or `comment` (needs `text`). `text` is at most 2,000 characters. `409 conflict` when the task's state doesn't allow it, `501
  not_implemented` for an unknown action. `unblock` also closes the task's open Kanban denials.
  - Only for a task Score keeps (`409` for one of Hermes'): `reopen` (from `done`, `review` or `blocked` to `todo`; nobody has
    started it then), `restart` (from `done`: reopened and started at once) and `stop` (while `running`: the Stop of its job or
    its replies; it answers while the run may still write, and the task turns `todo` when that has ended; one that only waits for work it
    gave out has nothing to end and turns `todo` at once). `409` for every
    other move of a running task. `start_now`: starts one that hasn't begun without the time and the tasks it waits for; pressed twice
    it is one start. A reopened task keeps its activity and loses `completedAt`; a task that waits for it and
    hasn't begun waits again, one that is running, ended or blocked stays as it is.
  - Also only for those (RT.U5-6): `answer` (needs `text`; its question is answered and it goes on), `leave` (out of Needs you, back to `todo`) and
    `opened` (its result was seen). `request_changes` works from `done` too: it goes on in the same context.
  - `from`: the `TaskColumn` the person saw it in. A Score task that has left it isn't touched: `409 conflict`. Hermes' tasks
    ignore it.
  - `seen`: the task's `updatedAt` when the person read it (RT.U5-1). A Score task that was changed since isn't touched: `409 conflict`;
    a `start` of one that somebody has started already is no error. Hermes' tasks ignore it.
  - **Read first.** `TaskSummary.readFirst: true`: the task has never begun, and an agent made it or words from outside are in it or in a
    task before it. Whatever it asks for now, the person starts it only below its whole text: `start`, `start_now` and `unblock` without `seen`
    are `409 conflict`, and so is a `when` of `now` or `wait` in `PATCH`; `restart`, `request_changes` and `answer` always are (put it
    back in To do first). `unblock` of one that is parked and a `start` of one that goes by itself already stay as they are.
  - The text of `request_changes` stands in what the agent is told when it begins again.
- **S** `GET /api/attempts/:attemptId` → `AttemptDetail`; `404 not_found` when attempts are off or the id is unknown. Also for an
  attempt of an earlier copy of the board, read-only.
- **With Kanban attempts on** (5.17a-1) `runIds` holds no numeric Kanban ids: one becomes its attempt's `kr_` id only with a saved
  proof, every other is in `unresolvedRunLinks: { legacyId; reason }[]` (`not_yet_resolved` while the upgrade hasn't run). Stored
  receipts of task routes are rewritten the same way and never deleted. A Hermes task's associations (run, room, pause holds, review
  edges, denials) belong to one board lineage (`history_id`); rows Score can't tie to the lineage it follows are shown but never
  routed, parked or released, and an unqualified denial never allows an action.

## 8. Team

- **S** `GET /api/agents` → `{ asOfSeq; items: AgentSummary[] }`
- **H** `POST /api/agents/preview` → `AgentPreview` (§8 lifecycle below).
- **H** `POST /api/agents` `{ id; name; role; style; model; provider?; cloneFrom?; previewHash; confirmInheritance?; confirmReuse? }` → `202 AgentOperation`.
  `provider` (a provider id from `GET /api/models`) is set with the model; preview takes the same fields.
- **H** `PATCH /api/agents/:agentId` `{ name?; role? }` → `AgentDetail`. Name is a Score display name; profile id never changes. Role is nonempty description text.
- **H** `DELETE /api/agents/:agentId` `{ typedName; previewHash }` → `202 AgentOperation`.
- **H** `POST /api/agents/:agentId/stop-work` `{}` → `{ ok: true }` (3.7.1): before a removal, ends the agent's queued turns
  and asks its running work (active turns, and runs Score started for it) to stop; stopped runs report back as usual,
  so a fresh preview shows the work gone once they have. Approvals and Kanban assignments are not touched (they need
  the person's decision).
- `GET /api/agents/operations/:opId` → `AgentOperation` (paired session required).
- **H** `POST /api/agents/operations/:opId/retry` → `AgentOperation`: runs the failed step again when `retryable` (a recorded
  error on a step whose repeat is harmless: model, permissions, enable bridge, readiness, export, identity purge,
  retire); otherwise `409`. Creating the profile, installing the plugin and deleting it are never repeated.
- **H** `POST /api/agents/operations/:opId/confirm` `{ step }` → `AgentOperation`: when Score lost track of a step
  (`confirmable`: it was interrupted, not refused), the person checks it on the Hermes machine and confirms it finished;
  Score marks it done and continues. Score still checks what it can see (a created profile must exist, a deleted one
  must be gone) and never confirms a recorded failure. `step` must be the interrupted step; otherwise `409`.

- **H** `POST /api/agents/imports` (body: the archive, `Content-Type: application/octet-stream`, ≤ 200 MiB) → `201
ImportInspection`. Score stores the upload privately (`$SCORE_HOME/profile-imports/<uploadId>.tar.gz`, directory 0700,
  file 0600) and inspects it by streaming, never extracting it: one top-level directory; only regular files and
  directories (links, devices and special files are refused, as Hermes does); no absolute, drive-letter or `..`
  paths; at most 50,000 entries, 2 GiB unpacked and a 200x expansion ratio. A refused archive is `400 bad_request` with the
  reason and is not kept. `ImportInspection` = `{ uploadId; sizeBytes; archiveRoot; suggestedId: string|null; description;
model; configVersion; skills: string[]; plugins: string[]; memoryBytes; fileCount; totalBytes; credentialFiles: string[];
hasBridge; warnings: string[] }`: names and counts only, never file contents (credential files are listed by path and
  never read). Uploads nobody imports are dropped after 24 hours.
- **H** `DELETE /api/agents/imports/:uploadId` → `204`: discards the upload (the preview was cancelled).
- **H** `POST /api/agents/import` `{ uploadId; id; name; role; style; confirmCredentials? }` → `202 AgentOperation`
  (`kind: 'import'`). The archive is inspected again; credential files need `confirmCredentials: true` (else `400`).
  Hermes never overwrites a profile, so an existing id (or `default`, or a retired name) is `409`: there is no replace;
  delete the agent first (which keeps a private export). Steps: `import_profile` (`hermes profile import <archive> --name
<id>`, argv only; Hermes extracts to its own staging directory, refuses unsafe members and drops the exporting
  profile's runtime directories and role), `describe_profile` (the role), `preserve_key`, `configure_key`, `permissions`,
  `install_bridge` (pinned, `--force` over a bridge that came in the archive), `enable_bridge`, `verify_ready`. The model
  is the archive's own and is not changed. `import_profile` is neither retried nor adopted; if it fails nothing is
  installed by Score and the upload is removed; once it succeeds the upload is removed. Hermes also writes a launcher script
  for the new profile into `~/.local/bin` (no option to skip it).

Lifecycle schemas live in `packages/contract/src/profiles.ts`. Preview accepts `{ kind: 'create', id, name, role,
style, model, cloneFrom? }` or `{ kind: 'delete', agentId }`. Canonical names are lowercase ASCII letters/digits,
underscore or hyphen, 1–64 characters with an alphanumeric first character; `default` is reserved; a retired name can be
reused only with `confirmReuse` (below).
Preview returns `{ kind; targetName; hash; inherited: { memories: string[]; skills: string[]; plugins: string[];
approvalSettings: string[]; credentialsPresent: string[] }; effects: string[]; blockers: string[];
pendingWork: { activeRuns; queuedTurns; pendingApprovals; assignments; disposition }; exportPath: string|null;
reusesName?: boolean }`.
Inheritance lists contain names only, never credential values or memory contents. Unknown inventory blocks cloning.
Create/delete recompute the preview; a stale hash is `409 conflict`. Cloning requires `confirmInheritance: true`.
All mutations accept Idempotency-Key receipts. Operations are durable and lock their target through completion or
needs-attention; no automatic adoption, rollback, credential rotation, destructive retry, or gateway restart.
`AgentOperation` is `{ id; kind: 'create'|'delete'|'import'; targetName; incarnationId; requestHash;
state: 'running'|'needs_attention'|'completed'; steps: { name; state: 'pending'|'running'|'completed' }[];
createdAt; updatedAt; nextStep: string|null; error: string|null; exportPath: string|null }`.
Managed summaries have optional `lifecycle: { state: 'setting_up'|'ready'|'deleting'|'needs_attention'|'removed';
incarnationId; operationId: string|null }`. Only ready agents admit work. Removed agents remain in snapshots for
historical attribution, but have no routing, room membership or lead selection. Lifecycle changes emit only
`agent.updated`. Deletion freezes admissions, refuses active runs, queued turns, pending approvals or unfinished
assignments, verifies a private export first, and retires the name. Exports omit credentials and are not a full undo;
their local path is displayed but their bytes are never served. **Reusing a retired name** (2.0.8, decision 125): a
create preview for a name whose lifecycle is `removed` has `reusesName: true` and an effect saying that the old agent's
messages, runs and reports keep the name and show next to the new agent, and nothing else carries over. `POST
/api/agents` then needs `confirmReuse: true` (`400` otherwise). The new agent gets a new `incarnationId` and its own
display name; anything Score still held for the old one under that name (a pause) is cleared when the create begins.
Deletion clears the agent's pause. Import still refuses a retired name.

- `PATCH /api/agents/:agentId/style` `AgentStylePatch` `{ color?; shape? }` → `AgentSummary` (Hermes profiles and
  coding agents alike; ids are unique across both). Shapes: `circle-dot`, `triangle`, `diamond`, `square`, `hexagon`,
  `star`, `pill`, `cross`, `cloud`, `cylinder`, `heart`, `drop`, `bolt`, `moon`, `leaf`, `blob`, `shield`, `octagon`,
  `bubble`, `gem`, `ball`, `flower` (2.2.0). `OfferedShapes` (decision 184) lists the nine Score offers and draws: `ball`, `drop`, `triangle`, `cloud`, `pill`,
  `cross`, `flower`, `square`, `blob`; every other name stays valid and is drawn as the nearest of the nine. `AgentStyle` is `{ color; shape }`: an agent is its colour and shape, nothing else (PLAN 11.11,
  decision 118). The cut-out and ring looks and pet packs of PLAN 10.2 are gone, with `PUT|DELETE
/api/agents/:agentId/pack` and `GET /api/agents/:agentId/pack/:activity`. A body or stored style that still carries
  `look` or `pack` is read without them (unknown keys are dropped), and the style route ignores both keys, so an
  old browser tab or an old profile export keeps working; a patch with nothing else in it is `400`.
- **S** `GET /api/agents/:agentId` → `AgentDetail`. A browser that isn't paired gets names, model and state, but no text, note or
  folder: `personality.excerpt` is empty, each routine is `WithoutJobTexts` (§22), `worksIn` is null, `memory` is `[]`, and
  `needsPairing: true` says that they were left out. Absent for a paired browser.
  ```ts
  type AgentDetail = AgentSummary & {
    needsPairing?: true /* texts, notes and folder left out: this browser isn't paired */
    tagline: string /* "Builds what X plans. Working on …" */
    personality: { excerpt: string; source: 'SOUL.md' | 'profile' } /* 'profile': a Score agent's Persona (§23) */
    reportsTo: AgentId | null
    worksIn: string | null
    rulesFile: 'AGENTS.md' | null
    model: {
      id: string
      label: string
      via: string /* "Codex sign-in" */
      fallback: string | null
    } | null /* unreadable */
    skills: { name: string; enabled: boolean }[]
    memory: { id: string; text: string; source: string; at: string }[] // latest few
    tools: { id: string; label: string; kind: 'builtin' | 'mcp'; enabled: boolean }[]
    helpersMax: number | null
    routines: RoutineSummary[]
    channels: { platform: string; label: string; connected: boolean }[]
    permissions: {
      id: string
      label: string
      level: 'allowed' | 'asks' | 'never'
      inherited: boolean
    }[]
  }
  type RoutineSummary = {
    id
    title
    schedule: string /* "1h" */
    description
    lastRunAt: string | null
    enabled: boolean
  }
  ```
- **H** `GET /api/agents/:agentId/files/:file` (`file` ∈ `SOUL.md|AGENTS.md`) → `{ content: string; etag: string }`
- **H** `POST /api/agents/:agentId/files/:file/preview` `{ content }` → `{ diff: string }`
- **H** `PUT /api/agents/:agentId/files/:file` `{ content; etag }` → `{ etag }` (409 `conflict` on etag mismatch, with
  `details: { etag /* current */; diff /* current → submitted */ }`)
- `PUT /api/agents/:agentId/model` `{ model: string; provider?: string }` → `AgentDetail`. A `model` without `provider` that
  names one of the agent's aliases (case-insensitive) is replaced by the alias's model and provider.
- `AgentDetail.model.fallback` is the agent's `fallback_providers` chain as text (`"model-a, then model-b"`), `null` when none.
- **H** `GET|PUT /api/agents/:agentId/model-settings` (5.31, `packages/contract/src/model-settings.ts`) →
  `ModelSettings` `{ effort: string | null /* Hermes `agent.reasoning_effort`; null = Default (the model's own); a hand-set value outside low|medium|high|xhigh is shown as-is */;
fallbacks: { provider; model }[] /* ordered chain, Hermes `fallback_providers`, any length */;
fallbacksEditable: boolean /* false: an entry has a custom endpoint or key; shown, never rewritten (409) */;
aliases: { name; model; provider: string | null; editable }[] /* Hermes `model_aliases`, per profile */;
speech: { stt: { provider; model }; tts: { provider; model; voice } } }`. The PUT body is `ModelSettingsUpdate`
  `{ effort?: 'low' | 'medium' | 'high' | 'xhigh' | null /* null = Default: `config unset agent.reasoning_effort` */; fallbacks?; aliases? /* the full list of editable aliases wanted */; speech?: { stt?: { provider?; model? };
tts?: { provider?; model?; voice? } } }`, strict. Only keys whose value differs from what Hermes holds are written
  (`hermes -p <profile> config set …`, `config unset model_aliases.<name>` for a removed alias), and the answer is built from
  what was written, with no re-read. Speech provider ids and which of model/voice each has are `STT_PROVIDERS` /
  `TTS_PROVIDERS` in the contract package. `409 conflict` for a non-editable chain/alias, a model or voice the chosen
  provider doesn't have, or a Hermes refusal; `502 hermes_unavailable` when the settings can't be read.
- `GET /api/agents/:agentId/skills` → `SkillsResponse` `{ items: AgentDetail['skills'] }` · `POST …/skills` `{ name }`
  (install) → `SkillsResponse` · `PATCH …/skills/:name` `{ enabled }` → `AgentDetail['skills'][number]` ·
  `GET /api/skills/hub?q=` → `SkillHubResponse` `{ items: { name; identifier; source; trust; description }[] }`
- `GET /api/agents/:agentId/todos` → `AgentTodos` = `{ todos: { id; content; status: 'pending' | 'in_progress' | 'completed' | 'cancelled'; parent?: string }[]; revision: number; updatedAt: string } | null`.
  The agent's Hermes todo list (the `todo_list` tool keeps it in memory but every call is also a tool result in `state.db`; the
  newest `{ todos, revision, summary }` result wins, read-only). `null` when the agent never wrote one or its database is
  missing; malformed items are dropped. Shown as the Todo card on Team › agent › Overview and on Now for working agents.
- **H** `GET /api/agents/:agentId/memory?q=&cursor=` → `MemoryPage` `{ items: AgentDetail['memory']; nextCursor: string | null }` ·
  `POST …/memory` `{ text }` · `DELETE …/memory/:id`
  `MemoryPage.writable: false` (live Hermes has no per-entry memory command) means both writes answer 501 and clients hide the controls; absent = writable.
  Skills of a Score agent use these same routes; §25 says what differs. The memory of Score's and of coding agents is in Knowledge (§12, "Memory"):
  for a Score agent the three memory routes answer `409 unsupported`.
- `PATCH /api/agents/:agentId/tools/:toolId` `{ enabled }` → `AgentDetail['tools'][number]`
- `GET /api/agents/:agentId/routines` → `{ items: RoutineSummary[]; needsPairing?: true }` (§22 says what is left out) · `POST …/routines` `{ title; schedule; prompt }` →
  `RoutineSummary` · `PATCH /api/routines/:id` `{ enabled?; schedule?; prompt? }` → `RoutineSummary` ·
  `DELETE /api/routines/:id` → `{ id }` · `POST /api/routines/:id/run` → `{ id; queued: true }` (`409 paused` while the team or that agent is paused; runs on the scheduler's next
  tick). Routine ids are `<profile>:<jobId>`. Hermes rejecting a schedule or prompt → `409 conflict` (CLI output stays
  private).
- **H** `PATCH /api/agents/:agentId/permissions/:permId` `{ level }` → the permission row. Stricter only: take back a
  Go-ahead (`asks`) or add a Never (`permId = never:<glob>`, `level: never`); anything looser is `400 not_stricter`.
- **H** `DELETE /api/agents/:agentId/permissions/:permId` → `{ items: AgentDetail['permissions'] }`. Removes this agent's
  own override (a taken-back Go-ahead, or an agent-only Never `never:<glob>`) and re-applies the team baseline to the
  profile through the verified write loop, so the agent is never looser than the team. A rule that belongs to the team
  is `400 not_an_override`; an unknown override `404 not_found`; Hermes refusing the write `409 conflict` (the override
  is kept).
- `GET /api/agents/:agentId/channels` → `AgentChannelsResponse` `{ items: { platform; label; status: 'connected' | 'disconnected'; detail: string | null; connectCommand: string }[] }`.
  Read-only gateway state for this agent's profile (secret-free); `connectCommand` is e.g. `hermes -p builder gateway setup`,
  shown for the person to run in their own terminal.
- `GET /api/agents/:agentId/history?q=&outcome=&cursor=` → `AgentHistoryPage` `{ items: { runId; title; origin; outcome:
'completed' | 'failed' | 'stopped' | 'interrupted' | 'waiting' | 'running' | 'unknown'; startedAt; durationSec: number | null; model: string | null;
costUsd: number | null; apiPrice?: { usd: number | null; atMost?: true } /* RT.U1-36: a coding agent's run with tokens, at API prices (section 9); a gauge beside `costUsd` */; task: { id; title } | null; brief: { id; title } | null; replaySeq: number | null; attempt?: AttemptSummary }[]; nextCursor }`.
  Score's own runs for the agent (all origins), newest first, 50 per page; the cursor is an offset. `outcome` filters,
  `q` matches task/brief title and model. `stopped` is a cancelled run; `interrupted` is a reclaimed attempt (not proof the
  worker stopped); `unknown` is any status Score does not recognise (never shown as running). Replay opens `/watch/:agentId?from=<replaySeq>`.
  With attempts on (5.17a-1) the agent's Kanban attempts are merged in (`runId` = the `kr_` id, `origin: 'kanban'`, `attempt` set, `replaySeq: null`):
  a normal finish (completed, review handoff, changes requested) is `completed`, a failure `failed`, a blocked, unknown or no-longer-observed end
  `unknown`. `task`/`brief` are null for an attempt of an earlier copy of the board.

### Coding agents (PLAN 7.2; schemas in `packages/contract/src/coding.ts`; design docs/briefs/7.2-coding-agents.md)

Claude Code and Codex CLI join the team next to Hermes agents. A coding agent is
an `AgentSummary`/`AgentDetail` like any other with `runtime` set, so rooms, @mentions, hand-offs, Stop, Now, Flow, Watch and
Reports need no new paths. It takes tasks too (RT.U5-6): Score keeps them, each is a turn of the program in the task's chat, and the last line of its
answer says how it ended (`TASK DONE`, `TASK PARTLY: …`, `TASK COULD NOT: …`, `TASK QUESTION: … | answer | answer`); without exactly one such line the end is
`unclear`. A task no person began waits for their Start. Hermes-profile endpoints for an agent id that is a coding agent (`/api/agents/:id/skills`, `/memory`, `/files/…`, `/model`,
`/routines`, …) answer `409 unsupported`. Rewind is not available for them: a room rewind hides the messages in Score and drops that
room's CLI session (`skipped: no_session`).

**Turned-off runtimes (RT.E1, decision 190; changed by decisions 200, 201, 204 and 205).** This version starts Codex and
Claude Code (`OfferedCodingRuntimeSchema`), and nobody can turn one off. A coding program that this version doesn't start, as `opencode`, is turned off: it is never run, not even for its version. `…/runtimes` leaves it out; creating one is
`422 cli_not_installed` with the sentence "<label> is turned off in this version of Score."; an existing agent's
`cli.state` is `not_supported` and `cli.problem` is that sentence; its new turns, job steps and recipe steps are refused
with it; its model list is empty (`source: 'none'`) and it has no terminal command (opening its live session answers the
terminal's general `409`, "This agent’s CLI or its workspace isn’t available on this computer."). Its history, spend, Stop, start-up
recovery of an open run and Remove keep working. A job or recipe step already under way is refused once, not retried: a
lead-planned step fails with the sentence; a recipe step waits (`waitingFor: 'agent_unavailable'`, needs-you `coding_held_back`,
the node's `reason` is the sentence) and `try-again` answers `409` with it. `PUT /api/rooms/:roomId/efforts/:agentId` and
`…/models/:agentId` refuse a new value with `422 unsupported` and the sentence; clearing one still works. The rest of this
section describes every runtime the schemas name.

**Past programs (RT.CC-10; `packages/contract/src/past-programs.ts`).** `PastProgramSchema` (`antigravity`) names coding programs that were part of Score
once. Contracts that read stored rows accept it (`RuntimeSchema`, `CodingRuntimeSchema`): chats, Reports and the journey show that work under the name
in `PAST_PROGRAMS`, and such an agent's runs stay in Reports after it is removed. A request that names one is refused with "Antigravity is no longer part
of Score. Make an agent with a Gemini key instead.": `422 program_gone` where a coding agent is created and on `…/runtimes/:runtime/…`, `400` with that sentence where only offered engines are read.
At its start, after every open run has ended, Score removes the agents of such a program as `DELETE /api/coding-agents/:id` does; one with a run whose end isn't
proven is removed at a later start.
- `GET /api/past-agents` → `{ news: string | null }`: the one line about it ("Antigravity is no longer part of Score. Gem was removed; its chats are kept."), until
  **H** `DELETE /api/past-agents` → `204` says that somebody has read it.

**Personal runtimes (RT.CC-1, RT.CC-6, decisions 200, 201, 204 and 205).** A program in `PersonalCodingRuntimeSchema` (`claude-code`;
`isPersonalRuntime`) runs on the person's own sign-in and plan and works only for them. Until RT.CC-6 each had a switch
(`/api/coding-agents/switches`, removed); what an older version stored of it, also `off`, is ignored. Score has no route that signs in to such a
program: `GET …/runtimes/:runtime/sign-in` below only says whether it is signed in.

- **Three turns at a time.** `PERSONAL_TURNS_AT_ONCE` (3, fixed) turns of all agents of one program together run at once, in chats, jobs and workflows. The others stay `queued` in the order they came; the agent's `activity`
  is "Waiting for its turn: 3 <label> turns run at a time", and its chat gets the same sentence as `typing` until the turn has come.
- **Whose work it takes.** Work a person began, also with Run now on a repeating job (`POST /api/routines/:routineId/run`). Work that a repeating job began at its time only when the agent has `maySchedule`. Work that a trigger, an app or another outside request began: never. A
  refused turn fails once with its sentence (`not_its_work`).

- `GET /api/coding-agents/runtimes` → `{ items: CodingRuntimeInfo[] }`: `{ runtime: 'claude-code'|'codex'; label; state:
'ready'|'not_installed'|'not_supported'|'untested_version'; version: string|null; testedVersions: string[]; quota: string; message:
string|null; unverifiedPermissions: ('read-only'|'workspace-write'|'full')[] }`. Read with `<cli> --version` only (never a prompt). `untested_version` = installed, newer than (or otherwise not one of) the tested versions; since 3.15.3 (decision 157) it runs without asking unless Score's help check (decision 138) finds it changed something Score relies on. `unverifiedPermissions` names the levels that can't be chosen. `SCORE_CODING_VERIFIED_<RUNTIME>` can take levels away and never adds one.
- **Signed in or not, and signing Codex in (RT.CX-1, RT.CC-6; schemas in `packages/contract/src/coding-sign-in.ts`).** Three routes, each for a paired person (`401 not_paired`), each answering `CodingSignIn` with
  `Cache-Control: no-store`; `:runtime` is an offered one, else `400`:
  - `GET /api/coding-agents/runtimes/:runtime/sign-in[?fresh=1]` → `{ status: 'signed_in'|'signed_out'|'unknown'; run: CodingSignInRun | null }`. `status` is read with `codex login status`: exit code and
    phrase must both be known and agree, anything else is `unknown`; the text itself never leaves the server. It is reused for a minute (`fresh=1` asks again) and not asked while a sign-in runs.
    It answers for every offered program, with `run: null` for the others: for Claude Code it is read with `claude auth status` (only its exit code and its yes or no count, both must agree, and nothing else of the answer is
    kept or sent). `fresh=1` looks for the program and its version again too. The two routes below take `codex` only (`400`).
  - **H** `POST …/sign-in` `{ password }` → `202`. Needs the security password (`409 password_not_set`, `403 wrong_password`, `429`), like a key and like moving an agent to Codex: it decides whose ChatGPT account
    gets what Codex agents read. Starts `codex login --device-auth`, or finds the one that runs: there is one at a time, so `Idempotency-Key` is not used and no receipt is stored. `409 conflict` when Codex is signed in already
    (Codex signs out before it signs in) or when an earlier program couldn't be stopped; `422 cli_not_installed`; `503 shutting_down`.
  - **H** `DELETE …/sign-in/:id` → ends that sign-in; another or an ended id changes nothing.
  - `CodingSignInRun` is `{ id, state: 'starting' }`, `{ id, state: 'waiting', address, code, secondsLeft: number|null }`, `{ id, state: 'ending' }` or `{ id, state: 'ended', outcome }` (kept for 10 minutes) with `outcome`
    `signed_in` (its own status says so), `unconfirmed` (ended well, status doesn't say so), `cancelled`, `expired`, `refused` (device code login isn't allowed), `unrecognised`, `failed`. `address` is always
    `https://auth.openai.com/<path>` without user, port, query or fragment. No code within 60 seconds is `unrecognised`; the whole takes 16 minutes at most.
  - The address and the code are in these answers only: never in `/api/stream` (every paired browser reads it), a log, the database or a file. There is no route to sign out, and no agent tool for any of this.
- `GET /api/coding-agents` → `{ items: CodingAgent[] }`: `{ id; name; role; instructions: string; instructionsEtag: string; runtime; workspace; permission: 'read-only'|'workspace-write'|'full';
model: string|null; style; quota; quotaFloorPercent: number; maySchedule: boolean; cli: { state; version; testedVersions; problem: string|null }; heldGroups: { runId; pgid: number; canRelease: boolean }[]; box: { on: boolean; problem: string|null } | null; createdAt }`. `box` (decision 266): whether its commands run in a closed box without asking (default on), and why the box can't start now; `null` where there is none (another program than Claude Code, or not `workspace-write`). `maySchedule` (default false) is only a setting of personal runtimes: `true` for another one is `400`. `quotaFloorPercent` (0–50, default **10**, for Claude Code **20**, 0 = off; PLAN 8.6, decision 91) is the agent's quota floor: runs stop giving it new steps while a limit window of its quota reading has less than that left (see "Quota guard" in §14). `heldGroups` lists process groups of this agent that Score could not prove ended (the agent takes no new turn while there are any); `canRelease` is true when the cause is that Score cannot tell whether the processes are its own.
- `GET /api/coding-agents/backend` → `CodingBackend` `{ kind: 'unit'|'process-group'; note: string; checks: { name; ok; detail }[]; checkedAt }` (7.7a): how coding runs launch now. `unit` = each run is a supervised systemd user service whose end Score proves from the service's cgroup; `process-group` = the fallback (the CLI dies with Score, tools it started may keep running until Score restarts and stops them). `checks` is the capability check behind the choice (manager reachable, cgroup v2, linger, socket path, unit properties accepted, Python, notify socket). **H** `POST /api/coding-agents/backend/check` `{}` → the same shape after rerunning the check ("Check again"); new runs follow it, a run already started keeps its backend. In `heldGroups`, a held supervised run has `pgid: 0` and `unit` set; `canRelease` is true once Score cannot read the service at all (releasing records a waiver, signals nothing).
- A Chat reply from a coding agent is **eligible** only when the pinned driver's rule holds (7.7a §6): Claude Code an explicit `success` result with text; Codex a validated final `agent_message` before `turn.completed`, nothing dropped; plus a clean exit, a complete record and (supervised) proof the service ended. Otherwise the run is `failed` with a sentence; @mention hand-offs and plan checklists read only the eligible reply. `422 coding_paused` = coding runs are paused: an unreadable journal, a service Score can't account for, a restore or journal fence awaiting review, or (decision 69) the host check failing on an installation that already passed it once — Score pauses instead of falling back to the process-group engine; the coding agent's card says why and offers Check again.
- `423 execution_frozen` (decisions 71–72): while Score holds all agent work (a copied or unresolved home, a lost or unreadable execution journal), every action that would send a run or a Chat reply to an agent, deliver a Stop (a message's, a Flow's or a person's) or deliver an approval answers `423` with the sentence that says why, and sends nothing. Chat replies stay queued. The only way out is `scripts/score installation reset-history`.
- **Known and offered (RT.R1b).** `CodingRuntimeSchema` is every coding runtime a stored row may hold (`claude-code`, `codex`,
  `antigravity`, `opencode`): agents, runs, reports and quota answers are read with it. `OfferedCodingRuntimeSchema` (`codex`,
  `claude-code`) is what this version starts. The create body and the `runtimes/:runtime` routes take a known runtime except `opencode` (`400
  bad_request`: it never had a driver here); of those, one that isn't offered is refused with its sentence, as above (`422`,
  nothing starts). The create body narrows to the offered runtimes once the old Add agent form is gone. An
  agent stored as `opencode` reads "OpenCode is turned off in this version of Score." wherever a turned-off one is named.
- An agent whose runtime isn't offered or switched on has `engine: null`. It stays in lists, rooms, spend and reports, can be edited and
  removed, and never runs: a waiting chat turn fails once with the sentence. A turn of an agent that was removed meanwhile fails
  once with "This agent was removed, so it can’t take new work." (`agent_removed`).
- **H** `POST /api/coding-agents` `{ id; name; role?; instructions?; runtime; workspace?; permission?; model?; style; quotaFloorPercent?; password?; acknowledgeReads? }` → `201 CodingAgent`. Every coding agent needs `acknowledgeReads: true` (`400 acknowledgement_required`): Codex can read every file the owner's user can (live-checked 2026-10-10), and only Claude Code's own rules keep it from some folders. The sentence of the refusal says which. A `permission` listed in the runtime's `unverifiedPermissions` is `422 permission_unverified` (also on PATCH).
  `id` is a profile-style name (`^[a-z0-9][a-z0-9_-]{0,63}$`), unique among all agents, removed ones of either kind included (`409 conflict`; making a Hermes
  agent with the id of a coding agent, removed or not, is refused the same way). `workspace` defaults to
  `<workspace base>/<id>` (created; the base is `GET /api/settings/workspaces`, §10) and follows the Workspace folder rules (no
  home folder, Hermes, Score or SSH data, the journal folder, `~/.codex`, `~/.claude`, `~/.gemini`; `422 workspace_unavailable`; also when the base exists and
  belongs to another user). A CLI that is not installed/supported is `422 cli_not_installed`. `permission: 'full'` needs
  `password` (the security password; `409 password_not_set`, `403 wrong_password`, `429`).
- Role and personality (PLAN 8.8, decision 94): `role` (≤ 2000 characters, one line in the UI) and `instructions` ("Personality and instructions", Markdown, ≤ 8000 characters, `400` beyond)
  are kept in Score and handed to the CLI; nothing is written into the workspace. `instructionsEtag` identifies the stored text (a hash). A `PATCH` that changes `instructions` must send the
  `instructionsEtag` it started from (`400` without it); a stale one is `409 conflict` with `details: { etag /* current */, instructions /* current text */ }` and the request changes nothing.
  Delivery (every turn Score starts: chat, orchestration worker, workflow step): Claude Code gets `--append-system-prompt-file <file>` (a 0600 file in Score's private folder for the agent, removed after the run;
  never in the workspace, never on argv) on every turn, with `--system-prompt-snapshot off` on a resumed session so an edit applies; Codex has no such flag, so the same block is put before the
  **first** message of a new CLI session and, in a resumed session, again (as "Your instructions were updated") only when role or instructions changed since the block that session last received (a hash per session).
  The block says these are the owner's instructions and that access level and blocked paths still apply; permissions are enforced by CLI flags, never by this text. Empty role and instructions add nothing.
  Editing them never changes an orchestration's approved policy (`policy_changed`): they are not a safety setting.
- **H** `PATCH /api/coding-agents/:id` `{ name?; role?; instructions?; instructionsEtag?; permission?; model?: string|null; workspace?; quotaFloorPercent?: 0–50; maySchedule?; box?: boolean; password? }` → `CodingAgent`. `box` takes no password; `403` from a phone, `400` for a program without a box. Raising to
  `full` needs the password; lowering never does.
- `cli.problem` (3.15.3, decision 157) is why the installed version can't run, or null: the help check's finding for an
  `untested_version` CLI (remembered for a minute for the page; every run checks afresh). A run refused for it is
  `422 untested_cli_version` with that reason. The per-agent `POST …/confirm-version` route is gone: there is nothing to
  confirm, and a version that passes the check is remembered (`checked_cli_versions`) for every agent.
- **H** `POST /api/coding-agents/:id/release` `{}` → `CodingAgent`: the deliberate way out of a held group Score cannot attribute (fix batch X). Only for groups with `canRelease: true`; none ⇒ `409 conflict`
  ("Nothing to release"), unknown agent ⇒ `404`. Releasing **never signals anything**: it deletes the held process records (and the member identities recorded for them), writes an audit
  row (agent, run, pid, pgid, the releasing paired browser's session hash, time) and lets the agent take new turns. The runs involved stay `unconfirmed` (a release is not termination evidence).
  A group is held (and `canRelease`) when members of it survive that match no identity Score recorded while it supervised the run (a replacement group may have reused the number), when `/proc`
  cannot be read, or when another boot's table cannot be told apart. Absence is proven only by the kernel (`kill(-pgid, 0)` fails with `ESRCH`) or by another boot, never by a `/proc` listing.
- `GET /api/coding-agents/:id/quota` and `GET /api/coding-agents/runtimes/:runtime/quota` → `CodingQuotaResponse` `{ quota: CodingQuota | null }` (PLAN 8.1, decision 82),
  `CodingQuota` `{ runtime; seenAt; windows: { name: '5 hours'|'week'; usedPercent: number|null; resetsAt: string|null }[]; source: 'turn'|'log' }`.
  One shape for both CLIs; `usedPercent` is the share used (the web shows "% left"), null = the CLI didn't say. Claude Code: the latest `rate_limit_event` of a turn
  (`unifiedWindows.five_hour|seven_day`, `utilization` 0–1, `resetsAt` epoch seconds), `source: 'turn'`. Codex: the last `rate_limits` line in the tail (last 256 KB) of the session log
  of the run Score started, `$CODEX_HOME/sessions/<y>/<m>/<d>/rollout-*-<threadId>.jsonl` (opened with `O_NOFOLLOW`, regular file owned by the user; no other Codex file is ever read),
  `source: 'log'`. Both are stored (table `coding_quota`, latest per agent) and never read from the CLI between turns; `null` until a turn has reported one.
  The `runtimes/:runtime/quota` form answers with the most recent reading of any agent of that runtime. Unknown agent: `404`.
- `GET /api/coding-agents/runtimes/:runtime/models` → `CodingModelsResponse` `{ models: { id; name; description?: string; efforts?: string[] }[]; source: 'cache'|'aliases'|'none' }`
  (PLAN 8.5, decision 86). The model list the add-agent form and the agent's settings offer; `id` is what `--model` takes. Codex: `$CODEX_HOME/models_cache.json` (default `~/.codex`; opened with `O_NOFOLLOW`, regular file owned by the
  user, at most 2 MB), only `models[].slug|display_name|description|visibility|supported_reasoning_levels` are read (entries whose `visibility` is given and isn't `list` are dropped; the file's account identity
  and every other field are never read, kept or logged), `source: 'cache'`. Claude Code has no listing command (a bare word after `claude` runs a prompt), so the documented aliases `fable`, `opus`,
  `sonnet` come from a constant, `source: 'aliases'`. Ids not matching `[A-Za-z0-9][A-Za-z0-9._:/@+-]*` are dropped. Cached on the server for 5 minutes per runtime, except that `?fresh=1`
  (sent when the form opens) bypasses the cache. A CLI that is missing, a file that can't be read or a command that fails gives `{ models: [], source: 'none' }` (never an error): the web falls back to a free-text field.
- **H** `DELETE /api/coding-agents/:id` → `204` (`409 agent_busy` while any of its runs is unresolved: running or queued, ended but not proven ended, a launch that isn’t settled, or a held group). Past messages stay; its runs leave Reports.
- `GET /api/coding-agents/runs/:runId/work` → `{ work: LongWork | null }` (LW-2; `packages/contract/src/long-work.ts`): what a long turn does or did: `state` ('working'|'waiting'|'asking'|'ended'), `now`,
  its steps, commands in the background and own agents, the newest of each with how many are left out. `null`: not a long turn, or no such run.
- `GET /api/coding-agents/runs/:runId/commands/:commandId/output` → `{ text; cut }`: the end of what such a command wrote (8 KB, colours and keys taken out; of a progress bar the last state); `404` when nothing is known of it. With the id of an own agent: a line for each thing it did, and its answer; never its file.
- `GET /api/coding-agents/at-work?roomId&jobId?&over=1?` → `ChatRunningResponse` `{ asOfSeq, running: { at, turns, items, itemsLeft, over } }` (decision 246; `packages/contract/src/running.ts`): what runs beside the turns of a chat, those of its goals
  included. `items`: commands and own agents that run, and those that failed and weren't opened, the oldest first; `over`: what ended in the last minute, the newest first; with `over=1` also what ended earlier in the newest 20 long turns. At most 100 of each. What runs or wasn't opened is there from however old a turn. `canStop`: the program lists it as open
  and can end it alone. `only`: the turn itself is done and waits for this one. `at` is the server's clock. Nothing runs in it once its turn is over. Without `jobId` the room's own thread; `404` for a chat that isn't in that room. Codex tells nothing of the kind. A turn has `nowSaid?` as in Work status (decision 278).
  `step?` (decision 272): what an own agent that runs does now, in the program’s words, at most 500 characters and without keys; `null`: it hasn’t begun a step; not there: nothing tells of it, as of a command or of what is over. `asks?: true`: this own agent waits for the person’s yes; only when the program named it as the one that asks. A client that doesn’t know these leaves them out. News of a turn (`long-work.changed`) comes at most every 2 s, and at once when an own agent begins or ends to wait.
- `GET /api/work-status?roomId&jobId?&all=1?` → `ChatWorkResponse` `{ asOfSeq, work: { at, show, goal, done, total, agents, pauses, running, earlier } }` (decision 260; `packages/contract/src/work-status.ts`): the steps that the agents of a chat keep themselves, those of its goal included.
  `agents`: one entry each with `state` ('works'|'asks'|'waits'|'done'|'stopped'|'restarted'|'failed'), always that of its newest turn (`runId`), what it asks (`ask`), and `steps` `{ id; text; state: 'to_do'|'doing'|'done'|'left'; startedAt; doneAt }`; `left`: its turn ended and the step wasn't done. `doneAt` is there exactly when it is done. The texts are content of a program. `screen?: 'browser' | 'desktop'` (decision 263): the agent is at work (`works` or `asks`) and its own screen is on, so a person can watch it there.
  `listIsOver`: the list is that of an earlier request; it stays as that one left it until the agent writes the next, and Home doesn't count it. `forAgent`: who gave the work, `null`: the person. `now`: what it does now, in one line: its newest step as “Tool: what” (`Bash: Count the orders`; in place of the arguments the program’s own name for the step, where it gave one; of several the newest that still runs), or plain words (“Thinking”); without keys, at most 500 characters; `null` unless it works. `nowSaid?: true`: that is the program’s own name for its command, not the command. `nowSince?`: when it began that; `null` when nobody knows. An agent with an open part of the goal's round and no turn yet stands there with `state: 'waits'`, no `runId` and `messageId`, and `waitsFor`, the agent it waits for.
  `pauses` `{ kind: 'exchange'|'goal'; id; agentId; forAgent; reason; text; at }`: what waits for the person though no turn is open: a goal that paused by itself, or a paused exchange that an answer can still move on, however old; `text`: what was asked. One that can only be ended isn't there.
  `changedAt`: when a list was last written anew. Without `all=1` at most 20 done and 20 open steps besides the current one (`stepsLeft`), and no `earlier` rounds. `running` is that of `at-work`. `show: false`: no agent has a list and nothing runs beside a turn, so there is no card. `404` as for `at-work`.
- `GET /api/work-status/home` → `HomeWorkResponse` `{ asOfSeq, home: { at, counts: { asks, failed, works }, lines, linesLeft } }`: a line for each chat that waits for the person (`askKind`: for a yes or with a question; `reason`: why its work paused), failed and wasn't opened, or is at work, in this order and the newest first; at most 100. `now?`, `nowSaid?` and `nowSince?` (decision 278): the same as those of an agent, only where it works and `step` is `null`; a client that doesn’t know it leaves it out. Never the room of a goal, a board, an archived or deleted chat. Read at most once a second for all pages together: who asks within a second of a reading, after something has happened, waits for the next one (at most a second); the answer is never older than the question.
- **H** `POST /api/work-status/opened` `{ roomId; jobId? }` → `204`: the person looks at this chat, so its failure leaves Home on every screen. Only an open, visible page sends it, after a sign of the person there (pointer, key, scrolling, focus): once for a chat with a turn that ended badly, and again after it fails while it is open; of any other chat nothing is sent; reading the messages clears nothing, as a hidden page does that too. A failure also goes when its answer is deleted, when the same agent begins a newer turn there, or when its goal or exchange itself ends well; another agent's good turn settles nothing. For the phone its own `POST /chats/:chatId/read` does the same; its reading of messages can't be told apart from a sync. While there is such a failure the phone's `unread` is at least 1, as the app sends that only for a chat with something unread.
- **H** `POST /api/coding-agents/runs/:runId/tasks/:taskId/stop` → `204` once the program says that it ended this one (Claude Code's `stop_task`); the turn goes on. `409` with a sentence: it has ended already, the program refused, or it didn't answer in 10 s.
- **H** `POST /api/coding-agents/runs/:runId/tasks/:taskId/seen` → `204`: the output of a failed one was opened, so it leaves `items` on every screen. Of anything else nothing is kept.
- Long work itself is behind `coding_agents.long_work`, off at first; only the routes below set it (decision 245). It needs supervised units (`GET` of the backend: `kind: 'unit'`); without them the turn fails with a sentence. A Claude Code that isn't on its list of versions waits (`queued`)
  with an `AgentQuestion` of the run (§6a): check again, or an ordinary turn. A restart of Score doesn't end that wait: the question is withdrawn and asked anew. The same card comes when the rules of the folder don't hold. Another one asks about what ran in the background for an hour without news. Both are answered like any question. In a long turn an approval's `expiresAt` is `null`: it stays until the turn ends.
- **The settings of long work** (decision 245; `packages/contract/src/long-work-settings.ts`). All **H**; each answers with the whole `LongWorkSettings` as it is then:
  `offered` (false: this program has no long work), `on`, `paused` (on, but the folder's rules have to be tried first), `background`, `mostAtOnce`, `missing` (what keeps it off, in
  sentences), `rules`, `commands` (`{ id; command; folder; usedAt; known }`; `known: false`: Score doesn't know what this program does), `folders` (where a command can be allowed), `listNote` (why the list changes nothing now, or `null`).
  - `GET /api/coding-agents/:agentId/long-work`; `PUT` the same: `{ on: true; password; rules: { state; triedAt } }` (what the window showed; `409 conflict` when the folder's rules are others now) or `{ on: false }`; `PUT …/long-work/background`: `{ on: true; password }` or `{ on: false }`. On: `422 not_ready` with a sentence
    while something is missing: a Claude Code on the list of versions (2.1.358 now), units, folder rules that hold.
  - `POST …/long-work/try-rules` `{}`: each check (hook) before a command is asked about made-up commands, which never run. `rules.state`: `new`, `passed`, `failed`, `none` (there are no checks),
    `changed` (a file, or the answer to a made-up command, is another than when it was tried) or `gone` (it had checks and has none now, or they are switched off: only switching long work on again goes on without them). Names of files and the check's own words only, with keys taken out; never what is in a file. `rules.watched` (at most 50 names) and `rules.watchedMore`: the files Score compares; what else a check reads it can't see.
  - `POST …/long-work/commands` `{ command; folder; password }`, `DELETE …/long-work/commands/:commandId`: the commands that a long turn may run without asking. `422` with the reason for one that is
    never taken (push, merge, tag, release, deleting folders, a secret, wrappers and joined commands, another form of a program Score knows). One for a folder also holds at the same place in Score's own copies of it.
  - `GET|POST /api/coding-agents/:agentId/goal-commands` (`{ command; folder; password; runs }`), `DELETE …/goal-commands/:commandId` → `GoalCommands` `{ commands: { id; command; folder; runs; known }[]; folders }`: what
    Score itself may run for a goal (§34): `runs: 'check'` for "Done when", `'start'` to prepare its copy, `'app'` before each start of its app, `'new'` the same but only while the app's database is new; in the order they were added (decisions 252 and 253). At most 10 of `app` and `new`, none twice (`409`); there database tools and the words `deploy`, `push` and `reset` are taken, except with Git. Codex agents have it too. The list belongs to the folder, whichever agent works there; what is never taken and how it is compared is the same.
  - From a phone (`403`) nothing that gives more: it can switch off, remove, try and read. No other route, agent, trigger, app or tool server writes any of this.
  - On a card: an approval with `forAgent: { command; folder; known }` can be answered `{ choice: 'once'; forAgent: true; password }`: yes, and exactly this goes on the list.
- **The browser of a coding agent** (decisions 249 and 250; `packages/contract/src/work-apps.ts`). `CodingAgent.browser`; `PATCH /api/coding-agents/:id { browser }` by a person at a computer (`403` from a phone). Off ends its screen at once. `CodingAgent.desktop` and `{ desktop }` are the same for a **Linux desktop** in its place (decision 263): an agent has one of the two or none, so turning one on turns the other off (both in one request: `400`), and `desktop: true` is `422 not_ready` with a sentence while none can start on this computer. A reader that doesn’t know `desktop` finds `browser` as before. On a goal’s card `screens` names `browser` or `desktop`, whichever the agent has. The routes of screens (`/api/agents/:id/bot-screen` and what belongs to it) then answer for it as for Score's own agents.
  - `GET /api/coding-agents/:agentId/work-app` (paired) → `WorkApps` `{ unready; needsPostgres; folders: { folder; app: { command; address; values: string[]; database } | null }[] }`. `values` are names; no route sends a value. `database`: the variable that gets the address of a PostgreSQL of its own, or `null`. What runs before each start is in `goal-commands` (`app`, `new`). `needsPostgres`: the command a person runs when this computer has no PostgreSQL, else `null`.
  - **H** `PUT …/work-app` `{ folder; command; address; values: { name; value? }[]; database?; password }` → `WorkApps`. One without `value` keeps the value it has. `422` with a sentence for a command or address that isn't taken. `DELETE …/work-app?folder=` takes it away, without the password.
- Turns: a mention routes through the normal room queue. One turn per coding agent at a time (others show as `queued`); at most 30 minutes per
  turn; Stop = SIGINT, SIGTERM after 5 s, SIGKILL after 5 s more; Stop answers `stopped` only once the process group is proven gone within about a second, otherwise `unconfirmed` (the stop goes on in the background). An untested/missing CLI or an unavailable workspace fails the reply with a
  sentence in the room (`422`, never retried). The CLI's pid, process group and start time are stored right after the spawn; a restart first stops what is left of each recorded group (only when pid and start time still match; SIGTERM, then SIGKILL) and then marks running turns `interrupted` ("Score restarted while this ran"); the CLI session id
  is kept so the next message resumes it. Runs carry `runtime` and `costKind`; run ids start with `cr_`.
- Security: the CLI gets an allowlisted environment (no Score variables, nothing named `*_API_KEY`/`*TOKEN*`/`*SECRET*`); the prompt goes on stdin,
  never in argv; output is redacted before it is stored; Claude Code runs with `--strict-mcp-config` (none of the person's own MCP servers, in chats too) and with deny rules for `~/.hermes`, `~/.score`, `~/.ssh` and `.env*`.
  For Codex and Claude Code the sandbox limits what an agent can change, **not what it can read** (Codex has no read rules): the Add agent form says so.

### Workspace (Team › agent › Workspace)

The agent's Hermes working folder (`terminal.cwd`), browsed and edited from Score. **Every** workspace endpoint is **H**
(paired browser), reads included, because the files can hold secrets. `path` is POSIX and relative to the root; the root
itself is `''`. Schemas: `Workspace*` in `packages/contract/src/workspace.ts`.

- **H** `GET /api/agents/:agentId/workspace` → `WorkspaceInfo` `{ root: string | null; available: boolean; reason: string | null }`.
  Unavailable (with the reason) when the terminal backend is not `local`, `terminal.cwd` is unset, `.` or relative, or the
  folder fails the root checks: `/`, the home folder or a parent of it, `~/.hermes`, `~/.score`, `~/.ssh` (or Score's/Hermes's
  configured homes, and the default `~/.hermes` even when another Hermes home is configured) or inside them, inside `.git` or
  a protected-name folder, missing, not a directory, or owned by another user.
- **Root identity.** Every file route below (`tree`, `file` GET/PUT, `entries`, `move`, `upload`, `git`) accepts `?root=<the
WorkspaceInfo.root the browser is showing>`; when present and not the agent's current root the request is refused
  `409 workspace_changed` (`details.root` = the current root) and nothing is touched. The web always sends it and includes
  it in its query keys. `PUT …/file` re-checks the file right before replacing it (`412 precondition_failed` if an outside
  writer changed it meanwhile).
- **H** `PUT /api/agents/:agentId/workspace/root` `{ path }` → `WorkspaceInfo`. Same checks plus the folder must exist (never
  created); writes `terminal.cwd` through `hermes -p <profile> config set`. Refusal → `409 workspace_unavailable` with the reason;
  `~/…` is expanded. The stored value is the resolved real path. Logged.
- **H** `GET …/workspace/tree?path=` → `WorkspaceTree` `{ entries: { name; kind: 'file'|'dir'|'symlink'; size; mtime; hidden }[] }`
  (one level; folders first; blocked names are never listed; `.git` is listed but not its inside).
- **Another folder than its own** (decision 265): `tree` and `file` GET accept `?folder=<WorkFolder>`: 64 hex digits, as an answer named
  the folder, or `of:<message id>`, the folder where the turn that wrote that message worked. Score looks it up among folders it knows and never
  takes a path. What it doesn't know is `409 workspace_unavailable`, never the file of that name in the agent's own folder: a message that isn't there, is
  somebody else's or was written by no run of a coding agent, one from before Score noted the folder of a run whose chat now has another than the agent's own
  (`names` still finds a full path there), a project that is gone, or a link that stands in its place. All protections above and below hold there. It is only
  read: a write with `folder` is `409`. Files of a chat (`target`) and an app's `AppFile` carry `folder` too; without it the agent's own folder is meant.
- **H** `POST …/workspace/names` `{ names: (string | { name; messageId })[] }` (1–200) → `{ files: { name; path; messageId?; folder? }[] }` (RT.U1-22): which names in an
  agent's text are ordinary files of its folder. A name may be relative, the real path, or of a Score agent `/workspace/…`; `path`
  is always relative. What is missing, a folder, blocked, or outside is left out, without a reason. It changes nothing.
- **H** `GET …/workspace/file?path=[&download=1][&view=page[&scripts=1]]`
  - text (UTF-8, no NUL, ≤ 1 MiB): `200 text/plain; charset=utf-8`, header `ETag` (quoted), `X-Content-Type-Options: nosniff`, and
    when it can’t be saved here `X-Score-Read-Only`: `link` (it lies behind a link) or `rights` (Score can’t write in its folder) (RT.U4-13);
  - png/jpeg/gif/webp (extension + magic bytes, ≤ 25 MiB): the raw bytes, `Content-Disposition: inline`, nosniff, CSP `default-src 'none'; sandbox`;
  - pdf (same checks): as the download case below (`application/octet-stream`, `attachment`, CSP), never inline;
  - `view=page` with a `.html`/`.htm` text file: `text/html` under the sandbox policy of `GET /api/media/:mediaId?view=page`, `scripts=1` included;
  - anything else: `200 application/json` `{ binary: true; size; reason: 'binary' | 'too_large' }`;
  - `download=1`: any file ≤ 25 MiB as `application/octet-stream`, `Content-Disposition: attachment`, nosniff.
    Symlinks are followed for reading only when they resolve inside the root and the resolved path is allowed.
- **H** `GET …/workspace/picture?path=[&folder=]` (decision 273): a picture as an agent named it in its reply. `path` is that name, not encoded any more:
  relative, with `./`, the whole path, or of a Score agent `/workspace/…`; `folder` as above. `200` with the bytes of a png/jpeg/webp/gif (extension + magic
  bytes, ≤ 25 MiB) under the headers of `file`. Otherwise a sentence for the person in `error.message`: `403 outside_workspace`, `403 blocked` (also any name
  with a dot in front, asked for or behind a link), `404 not_found`, `409 workspace_unavailable`, `413 payload_too_large` (also
  more than 40 million pixels), `415 not_a_picture` (also a broken head). Since decision 284 also a `.svg` (≤ 1 MiB, clean UTF-8, a whole drawing that
  isn't too heavy): `image/svg+xml` with a policy that lets nothing run or load; and a `.html`/`.htm` (≤ 1 MiB): without `view` its title as `ReplyPageSchema`
  `{ kind: 'page'; title; needsFiles }` (`needsFiles`: its scripts are in other files, `pageNeedsFiles`), with `view=page[&scripts=1]` the page in the walls of `GET /api/media/:mediaId?view=page`.
- **H** `PUT …/workspace/file?path=` `{ content; etag: string | null }` → `{ etag }`. Atomic (temp file in the same directory,
  fsync, rename). `etag: null` creates and refuses an existing file (`409 exists`); a stale etag → `412 precondition_failed`
  with `details: { etag }` (current etag, or null when the file was removed). Content ≤ 1 MiB, no NUL. With `etag: null` the folders
  of the path that are missing are made (RT.U1-24); one of them that is a link or no folder → `400 bad_path`, with a sentence to show.
  A file that begins with the UTF-8 mark (BOM) keeps it when `content` comes without (RT.U4-13).
- **H** `POST …/workspace/entries` `{ path; kind: 'file'|'dir' }` → `201 {}` (`409 exists`) · `POST …/workspace/move` `{ from; to }` → `{}`
  (never overwrites: `409 exists`) · `DELETE …/workspace/entries?path=[&recursive=1]` → `{}` (a non-empty folder without
  `recursive` → `409 not_empty`; a folder holding protected files or `.git` → `409 protected_inside`, never deleted from
  here; the UI asks for a typed confirmation first).
- **H** `GET …/workspace/git` → `{ branch: string; changed: number; ahead: number; behind: number } | null` (`WorkspaceGit`).
  The repository around the root (the root or a parent), from one read-only `git status --porcelain=v1 -b` (no index lock,
  fsmonitor and hooks off, system/user git config and inherited `GIT_*` variables ignored, 5 s timeout); `changed` counts
  every non-clean path, each untracked file individually (`--untracked-files=all`); `null` when there is no repository, git
  is missing, the call fails or the repository's own config defines filters, fsmonitor, a hooks path, textconv or includes
  (git would run them; the UI then shows no badge). Never runs a writing git command.
- **H** `POST …/workspace/upload?path=` raw body, `Content-Type: application/octet-stream`, ≤ 25 MiB, `path` = the new file's
  path → `201 { path, size }` (`409 exists`).
- **Links (web only, no endpoint).** In chat Markdown `workspace://<path>` and `workspace://<agentId>/<path>` open that file
  in the agent's Workspace tab at `/team/:agentId/workspace?path=<path>` (the deep link works on a fresh load too). The first
  segment is an agent id only when it names a known agent; otherwise the file belongs to the message's author. Paths are
  checked by the endpoints above, so a blocked or missing file shows the normal error. A picture `![words](…)` of a reply is asked for at `picture`; one
  with another scheme or host is never fetched.
- Path rules (all endpoints): `..`, NUL, absolute paths → `400 bad_path`; any component matching the blocked list (`.env*`,
  `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `id_ed25519*`, `id_ecdsa*`, `id_dsa*`, `auth.json`, `.netrc`, case-insensitive) or
  anything inside `.git/` → `403 blocked`; leaving the root or reaching Hermes/Score/SSH data → `403 outside_workspace`/`blocked`;
  symlink component or target in a mutation → `403 symlink`; a folder swapped during the request → `409 changed`; too large →
  `413 payload_too_large`; missing → `404 not_found`. Every write is logged (operation, path, size; never content).
  Not a guarantee for arbitrarily named secret files.

## 9. Reports

- `GET /api/reports?range=today|7d|30d&tz=` or `GET /api/reports?range=custom&from=YYYY-MM-DD&to=YYYY-MM-DD&tz=` →
  ```ts
  {
    range
    summary: string
    totals: {
      tasksFinished: number
      runs: number
      firstPassRate: number | null
      medianTaskSec: number | null
      spendUsd: number | null
      spendEstimated?: boolean /* an amount in it was counted from tokens and list prices */
      spendExcluded?: AgentId[] /* 7.2: agents of another engine than Hermes without any amount; left out, never counted as 0 */
      spendUnknownRuns?: number /* RT.R2: runs that may have cost something nobody could say; not in spendUsd */
      spendOpenRuns?: number /* RT.R2: runs still open without an amount so far; not in spendUsd */
      cacheHitRate: number | null /* 5.29: over the agents that report cache tokens */
    }
    byDay: {
      date: string
      perAgent: Record<AgentId, number>
    }
    ;[]
    timeSplit: {
      agentId
      workingPct: number
      waitingOnYouPct: number
      waitingOnAgentPct: number
    }
    ;[]
    byAgent: {
      agentId
      finished: number
      runs: number
      medianSec: number | null
      firstPassRate: number | null /* null = n/a, reviews */
      spendUsd: number | null
      spendBasis?: CostKind /* 7.2: agents of every engine but Hermes (absent = Hermes, or no run in the range) */
      spendUnknownRuns?: number /* RT.R2 */
      spendOpenRuns?: number /* RT.R2 */
      runtime?: Runtime /* 7.2: the agent's own engine; absent for Hermes, or without a run in the range */
      cacheHitRate: number | null /* 5.29 */
    }
    ;[]
    byApp?: {
      appId: string
      name: string /* "App: cost dashboard" */
      questions: number
      tokens: number /* of the questions whose use is known */
      spendUsd: number | null
      spendUnknownQuestions?: number
      spendOpenQuestions?: number
    }[] /* RT.U3: apps that asked a model in the range; absent when none did */
    byModel?: {
      model: string | null /* null, last: what of totals.spendUsd belongs to no known model */
      spendUsd: number
      estimated?: true
      atApiPrices?: true /* RT.U1-36: a row of its own for what coding agents used of the model; in no total */
      atMost?: true
    }[] /* U1-32: the dearest first; absent when Score knows the model of nothing */
    codingAgents?: {
      usd: number | null /* the sum of the rows; null: nothing has a price, never 0 */
      atMost?: true
      rows: {
        agentId
        runtime: CodingRuntime
        runs: number
        tokensIn: number /* all of it, the cached share included */
        tokensCached: number | null /* as far as the program said it */
        tokensOut: number
        usd: number | null
        atMost?: true
        noTokenRuns?: number /* over, without a word on tokens */
        openRuns?: number /* still open, without tokens so far */
      }[] /* one for each agent and program, the largest amount first */
      noPrice?: { model: string | null; runs: number }[] /* tokens without a price; null: nothing says which model */
    } /* RT.U1-36: only with a run of a coding agent in the range */
    speedByAgent?: {
      agentId
      runs: number /* runs in the range that have a measured figure */
      medianTtftMs: number | null
      medianTokensPerSecond: number | null
    }
    ;[] /* 3.10.0: medians (tokens/s averaged over the whole reply, tool time included) over the range's runs (Hermes and coding agents); null = no measured run */
    trend: {
      date: string
      runs: number
      spendUsd: number | null
      spendUnknownRuns?: number /* these three as in `byAgent` and `totals`, for that day */
      spendOpenRuns?: number
      spendEstimated?: true
      codingUsd?: number /* RT.U1-36: that day's runs of coding agents at API prices, beside `spendUsd` */
      codingAtMost?: true
    }[] /* 5.29: last 30 local days, any range */
    approvals: {
      asked: number
      approved: number
      denied: number
      medianWaitSec: number | null
      insight: string | null
    }
    unattributed?: { runs: number; workingSec: number } /* 5.17a-1, attempts on only */
  }
  ```
  **Kanban attempts in Reports (5.17a-1, attempts on).** An attempt of a known agent counts as one of that agent's runs (`byAgent.runs`,
  `totals.runs`, `trend.runs`); its interval is working time only when its evidence is `proven`, and an open attempt that stopped being
  observed ends at its observation boundary. Attempts without a known agent are counted only in `unattributed` (`runs` started in the range,
  `workingSec` = merged proven intervals), never in `totals`, `byAgent`, `trend` or spend. Copies from an earlier history of the same source
  are counted once. Session spend is unchanged and stays per session. The CSV has the same per-agent `Runs` and, when `unattributed`
  exists, a last row `Unknown agent` with its run count. Its columns: Agent, Finished, Runs, Median time (min), First-time pass (%),
  Spend (USD), and since RT.R2 `Runs without a known cost` (`spendUnknownRuns`) and `Runs still open without a cost`
  (`spendOpenRuns`). Last, since RT.U1-36, for coding agents: `Program`, `Tokens in`, `Of which cached`, `Tokens out`,
  `At API prices (USD)` (empty without a price) and `At most` (`yes`). A second program of one agent has a further row with only its name
  and these.
  Tasks of Score's own board count as Hermes' do, here and in the journey, each once: a copy of a task that Hermes finished itself stays
  out. Its work was reviewed when somebody took it or sent it back after an agent handed it in.
  Definitions (from Hermes Kanban history, read-only): a task is finished when `completed_at` falls in the range (day
  buckets in the server's time zone); task time = created → completed; reviewed = had `review_requested`, first pass =
  reviewed and never `changes_requested` (null when nothing was reviewed). Time split per agent (integer %, sum 100):
  the three categories are disjoint, with precedence working > waiting on you > waiting on another agent: working =
  a run is active (guardian approval time included); waiting on you = open human approvals and `blocked` intervals,
  minus time already working; waiting on another agent = waiting for dependencies (created → `promoted`) and in review
  (`review_requested` → the next `completed`/`changes_requested` by event id), attributed to the implementer named on the
  request, not the task's current assignee, minus time already working or waiting on you. An hour of active run with a human
  approval open the whole hour counts as working only. Spend of a Hermes agent = its
  session costs (actual, else estimated); null when unknown. Spend of every other agent = below. `totals.spendUsd` is the sum of
  the known amounts, null when no agent has one (also without agents). It may be partial, and then the numbers beside it say so,
  per agent and in the totals:
  - `spendUnknownRuns`: runs that ended without an amount. Hermes gives no number, so a Hermes agent's unknown spend counts as one,
    which stands for any number of runs. An id with Hermes runs in the range that Hermes gives no figure for (its profile is gone)
    counts those runs. A stored run of a runtime this version doesn't know counts as one, whatever amount is on it.
  - `spendOpenRuns`: runs still open (queued, running or waiting) without an amount so far. They are not unknown.
  - Both are left out when 0. With no known amount and either of them, the agent's `spendUsd` is null, never 0.

  **Score agents (RT.R2).** Their spend is the sum of their own runs' `costUsd` in the range. `spendBasis` is
  `estimated` when any amount was counted from tokens and list prices (also `totals.spendEstimated`), `reported` when all amounts
  are what was charged, and `unknown` when no run has an amount: `spendUsd` is then null and the agent is listed in
  `totals.spendExcluded` and left out of the total (not counted as 0). An agent with no run in the range has no `spendBasis` and spent 0.
  A row's runs, spend and speed come from the same runs. A removed coding agent leaves the numbers; a removed Score agent stays.
  When a live agent has the id of an earlier one, the row names the live agent's engine; a removed coding agent's runs still leave.

  **Coding agents at API prices (RT.U1-36).** They work on the person's plan, so nothing of theirs is spend: an agent that only ran its
  program has `spendUsd: null` and none of the spend fields. `codingAgents` has their tokens times the API price of the model: the
  vendor's price in the price list in use when the report is read, else a price a person typed for a model of that name. Prices that
  hold only above some length of a call can't be told from a run's total, so the plain price counts. `atMost`: the cached share or its
  price isn't known, and all of the input counts at the highest price it can have. Everything here is a gauge. It is in none of the
  `spend` fields, and no spending limit reads it: those go on counting `costUsd` of a run (the run's share of what Claude Code says its session cost).
  A Score agent that searched the web through Codex (§24) has a row there too, with `runtime: 'codex'` and the runs in which it searched;
  Codex doesn't say which model it was, so those tokens are in `noPrice`.

  **Apps (RT.U3).** What an app asked of a model belongs to no agent, so it has a row in `byApp`, never in `byAgent`, and isn't one of `totals.runs`.
  Its amounts and its questions without one are in `totals` (`spendUsd`, `spendUnknownRuns`, `spendOpenRuns`) and in the day of
  `trend` as a run's are. A question counts for the server's day on which it was asked. A deleted app keeps its row. In the CSV: a row
  each after the agents, the questions under `Runs`.

  **By model (U1-32).** `byModel` has the model calls of Score agents and the questions of apps, each only where its cost is in the spend.
  Hermes keeps its costs per session: that amount is the row with `model: null`. What coding agents used of a model is a row of its own
  with `atApiPrices`. Not in the CSV.
- **Cache hit rate and trend (5.29).** `cacheHitRate` = cache-read tokens / (uncached input + cache-read + cache-write) of the
  Hermes sessions that _started_ in the range (a session's counters are cumulative), read-only from each profile's
  `state.db` through the report-facts adapter. `null` ("—") when no such session exists, a counter is missing, or Hermes
  never recorded a cache token (a provider without caching is not a 0% hit rate). A coding agent's is the cached share of
  its tokens, when every run says it. The total is over the agents that report;
  null when none does. `trend` is always the last 30 local days (oldest first) whatever `range` is: `runs` = runs started
  that day; `spendUsd` = that day's share of Hermes session costs from Score's cost snapshots (the same method as the
  range spend) plus the cost of the other engines' runs that started that day; `null` when nothing of
  the day has an amount, never zero. Runs without an amount are counted beside it, as in `byAgent`; when any Hermes agent's
  reading is missing for the day (e.g. before Score started sampling), its Hermes part is unknown and counts as one.
  The Reports page draws it with an accessible table fallback.
- **Display currency (5.29).** Reports and the API stay in USD. `GET /api/settings/currency` → `{ code: string /* ISO-4217
shape, ^[A-Z]{3}$ */; rate: number /* units of `code` per 1 USD, typed by the person; no network fetch */ }` (default
  `{ code: 'USD', rate: 1 }`); **H** `PUT /api/settings/currency` `{ code; rate }` → the stored value (`400` for a bad code or a
  rate that is not > 0; USD is always stored with rate 1). Stored in Score's `meta` table (key `display_currency`). The page
  multiplies and rounds once to the displayed cent; Reports offers a USD / `code` toggle (remembered per browser).
- `GET /api/reports/export.csv?range=&from=&to=&tz=` → `text/csv` (same query as the report)
- Both take an optional `tz` (IANA zone, e.g. `Europe/London`): days and "today" are the viewer's, not the server's
  (often UTC). An unknown zone is `400`. Without it, the server's zone is used.
- `range=custom` requires `from` and `to` (and they are rejected for the presets): both are inclusive local days in `tz`,
  `from <= to`, at most 366 days apart, `to` not after today; otherwise `400 bad_request` with the reason. The response's
  `range` is `custom` and `byDay` has one entry per local day from `from` to `to`; the window ends at the end of `to` (or
  now, when `to` is today). Reports read only Score's own database and Hermes' read-only SQLite: agent ids come from Score's
  agent projection, never from a Hermes CLI call, so the answer does not wait on Hermes.

- **Journey (7.4c).** `GET /api/reports/journey?from=YYYY-MM-DD&to=YYYY-MM-DD&tz=` (same day rules as `range=custom`: inclusive local
  days in `tz`, `from <= to`, at most 366 days, `to` not after today; otherwise `400 bad_request`) →
  ```ts
  {
    from: string
    to: string /* the days asked for */
    truncated: boolean /* a bound dropped older events */
    agents: {
      id: AgentId
      events: {
        at: string /* ISO */
        kind: 'task_done' | 'note_written' | 'skill_changed' | 'memory_changed'
        label: string
        ref: string | null
      }
      ;[]
    }
    ;[]
  }
  ```
  One entry per agent in Score's agent projection (even with no events), events newest first. Sources: tasks completed (Hermes
  Kanban `completed_at`, title from Score's task projection, `ref` = task id), knowledge notes written (Score's vault index, notes whose
  last author is `agent:<id>`, `label` = note title, `ref` = note path), skills (a skill's `SKILL.md` file time, `label` = skill name, `ref`
  null) and memory (the profile's memory files' modified times, `label` = "Memory file changed", `ref` null). Memory contents are never
  read or returned, and skills are by name only. Hermes files are read only through the adapter (`hermes/`). Bounds: at most 500 events per
  agent and 2,000 in all, newest kept (the oldest are dropped first, `truncated: true`). File times are coarse: a mark means "this file
  changed", not "something was added".

## 10. Settings

- `GET /api/settings/providers` → `{ items: { id: string; label: string; status: 'connected' | 'needs_signin' | 'missing'
detail: string /* "sk-or-••••", "Your ChatGPT plan" */; usedBy: AgentId[];
signIn?: 'device_code' | 'api_key' | 'terminal' /* how Connect works from the browser (D2.7); absent = terminal */ }[] }`
- **H** `POST /api/settings/providers/:id/connect` → `{ next: 'done' | 'device_code' | 'run_in_terminal'; command?: string; url?: string;
code?: string; signInId?: string; expiresAt?: string }`. For a `device_code` provider this starts the sign-in (D2.7) and
  returns its link, code and id; `command` is always included as the terminal fallback. A second call while one is
  waiting returns the same sign-in. If Hermes prints no link and code within 30 s (e.g. the profile is set to a browser
  login), the answer is `run_in_terminal` with the command.
- `GET /api/settings/sign-ins/:signInId` → `SignIn` `{ id; providerId; state: 'waiting' | 'connected' | 'failed' | 'expired' |
'cancelled'; url: string | null; code: string | null; expiresAt: string; message: string | null }` · **H**
  `DELETE /api/settings/sign-ins/:signInId` → `SignIn` (cancelled). In-memory; unknown ids → 404.
- **H** `POST /api/settings/providers/:id/key` `{ apiKey: string; label?: string }` → the
  provider item, after `hermes auth list` shows the new credential (`409 not_verified` otherwise). For a **local**
  provider (2.0.10) the key is written as `providers.<id>.api_key` into every profile that defines it (no `label`), and
  the item comes back with `keySet: true`. A provider that doesn't take a key → `409 not_supported`;
  a key already being added for that provider → `409 conflict`. The key never appears in any response, log or receipt
  (the receipt's body hash is an HMAC under a per-process secret, so a retry after a restart is `409`, not a replay).
- `GET /api/settings/workspaces` → `WorkspaceBase` `{ base: string; source: 'environment' | 'setting' | 'default' }` (RT.R1b):
  the folder new agents' own workspaces are made in. The first one found wins: `SCORE_WORKSPACES`, the saved setting,
  `~/score-workspaces`; fake mode always answers a temporary folder (`default`). The folder may not exist yet.
  **H** `PUT /api/settings/workspaces` `{ base }` → `WorkspaceBase`. `base` is absolute (`~/` allowed), an existing folder owned
  by the user, and allowed by the same rules as a workspace (`422 workspace_unavailable` with the reason); what is stored is
  the resolved path. `409 read_only` when it comes from the environment, and in fake mode. A new base applies to new agents
  only: existing agents keep their folder and nothing is moved.
- `GET /api/models?q=&agentId=&all=` → `{ items: ModelOption[]; hiddenCount?: number }`, `ModelOption = { provider: string /* "" only for an alias row whose provider is unconfirmed */; providerLabel: string; model: string;
available: boolean; reason: string | null /* "Not on your plan" */; free: boolean; contextLength?: number | null /* tokens, when Hermes says */; price: { input: string; output: string } | null; alias?: string }`.
  Models of connected providers only (Hermes model options); `q` matches model or provider label, case-insensitive;
  at most 200 items, available first. When the chosen-models list (below) is not empty, only those models are listed and
  `hiddenCount` says how many matching models were left out; `all=1` ignores the list ("Show all"). With `agentId` and a `q`
  that is part of one of that agent's alias names, the alias's model comes first with `alias` set.
- `GET|PUT /api/settings/model-visibility` (5.31) `{ items: { provider; model }[] }`: the models the pickers show by default
  (Score's own table; empty = every model). PUT replaces the list (human only).
- **H** `POST /api/settings/providers/local` `{ label; baseUrl; model; apiKey? }` → provider item. Written to the default
  profile, then copied (name, address, default model) into every other agent's profile, so any agent can use it (2.0.3).
  An `apiKey` (2.0.10) is written as `providers.<id>.api_key` into every one of those profiles (`hermes -p <profile>
config set …`, the key an argv element only); the route uses the HMAC receipt (`secretBody`) and the key is never
  logged, stored, echoed or put in a receipt. Local provider items carry `keySet` (whether a key is set; Hermes masks it
  on read, so Score can't copy it). Choosing a local provider's model for an agent whose profile lacks it (`PUT
/api/agents/:agentId/model`) copies it there first; when the provider has a key that profile doesn't, the copy is made
  and the change is refused `409 needs_key` ("add the key again in Settings: it is given to every agent").
- **H** `DELETE /api/settings/providers/:id` → `204` (2.0.3). A local provider is removed from every profile that defines
  it (`hermes -p <profile> config unset providers.<id>`); a hosted provider has each stored credential removed in the
  settings profile (`hermes auth remove <id> <credential id>`), then `auth list` must no longer show it (`409
not_verified` otherwise). `409 provider_in_use` while any agent's model uses it (the message names them); `409
not_supported` when nothing is stored (a built-in free tier); unknown → `404`. Keys are never read or returned.
- `GET /api/settings/connections` → `{ toolServers: { id; label; status: 'ok'|'needs_signin'|'error'; usedBy: AgentId[] | 'everyone' }[]
messaging: { platform; label; status: 'connected'|'disconnected'; detail: string | null }[] }`
- `POST /api/settings/tool-servers` `{ name; command?: string[]; url?: string }`
- **H** `DELETE /api/settings/tool-servers/:id` → `204` (2.0.3): `hermes mcp remove <id>` in the settings profile (Score
  answers its confirmation; the person confirmed in the UI), then `mcp_servers` must no longer list it (`409
not_verified`); unknown → `404`. Running agents drop it when their gateway restarts.
- `POST /api/settings/messaging/:platform/connect` → `ConnectResult`: `next: 'form'` for platforms that can be set up in
  the browser (token based), else `run_in_terminal` with the command (WhatsApp QR and other interactive pairings).
- `GET /api/settings/messaging/:platform/fields` → `{ fields: { key; label; help: string | null; url: string | null;
secret: boolean; required: boolean }[]; browserSetup: boolean }`. Field metadata is an adapter-side table (Hermes has no
  read-only CLI that lists env-var metadata) mirroring `hermes_cli/config_defaults.py`. `browserSetup: false` = no fields,
  use the terminal command from `connect`.
- **H** `PUT /api/settings/messaging/:platform` `{ values: Record<ENV_KEY, string>; agentId?: AgentId }` → the connection row
  `{ platform; label; status; detail }`. Keys must be in the platform's field list (`400` otherwise), every `required`
  field must be present and non-empty, empty optional values are skipped. Each value is written with `hermes [-p <profile>]
config set KEY value` (argv array, profile of `agentId`, default profile when absent). The route uses the HMAC receipt
  (`secretBody`): values are never logged, stored, echoed or put in a receipt, and error messages are redacted. The gateway
  reads its tokens at start, so the row stays as it was until the gateway restarts (Score has no gateway restart action;
  the UI says so).
- **H** `DELETE /api/settings/messaging/:platform?agentId=` → the connection row (2.0.3): `hermes [-p <profile>] config unset
KEY` for each key in the platform's field list (a key that isn't set is skipped; `409 not_verified` when no key could be
  removed). Platforms without browser setup → `409 not_supported`. Like PUT, the row and the gateway change when it
  restarts.
- `GET /api/settings/rules` → `{ mode: 'manual' | 'smart' | 'off'; scoreMode: 'manual' | 'off'; goAhead: Rule[]; askMe: Rule[]; never: Rule[];
drift: { agentId; differs: boolean }[] }` with `type Rule = { id; label; pattern: string | null; readOnly: boolean }`.
  Hermes mapping (docs/reviews/2026-10-08-2.18-design-lead.md): Go ahead = pattern keys in `command_allowlist`, Ask me
  = known dangerous categories not allowlisted, Never = globs in `approvals.deny`, `mode` = `approvals.mode`. `scoreMode` = what
  the mode means for Score's own agents: they have no judge, so `smart` works like `manual`. Allowlist
  keys Score doesn't know are `readOnly`. A Never rule's id is `never:<glob>`.
- **H** `PUT /api/settings/rules` `{ mode; goAhead: string[] (pattern keys); never: string[] (globs) }` → the GET shape
  plus `failed: AgentId[]` (profiles whose write didn't verify); `?dryRun=1` → `{ preview: diff }`. The team baseline is
  written to every profile, keeping each agent's stricter overrides. Only `command_allowlist`, `approvals.deny` and
  `approvals.mode` are ever written (read → write → re-read verify, ≤ 3 merges; `409 conflict` after that).
- **H** `POST /api/settings/rules/apply/:agentId` → the GET shape: re-applies the team baseline to a drifted profile.
  These three keys are not editable through the advanced config endpoints.
- `GET /api/settings/plugins?agent=<id>` → `PluginsResponse` `{ items: { id; label; enabled: boolean; locked: boolean;
description: string | null }[] }` (one profile's `hermes plugins list`, bundled included) · **H**
  `PATCH /api/settings/plugins/:id?agent=<id>` `{ enabled }` → the verified item. `locked` = the Score bridge, which Score
  never disables (`409`); `409` too when Hermes didn't apply the change; `404` for an unknown agent or plugin. Enabling a
  non-bundled plugin that declares capabilities leaves them ungranted (Hermes fails closed without a terminal).
- `GET /api/settings/config?q=` → `{ items: { key: string; value: unknown; file: string; description: string | null }[] }`
  (name and comment search, ≤ 50). Secret-bearing and env-backed keys (credential-shaped names, env/header maps,
  provider and MCP server containers) are never listed or writable; only keys known to the tested Hermes version are.
- `POST /api/settings/config/preview` `{ changes: { key; value }[] }` → `{ diff: string; file: string; hash: string }`
  (`hash` = sha256 over the diff, the current values and the new values). `400` for unknown or protected keys.
- **H** `POST /api/settings/config/apply` `{ changes; expectedDiffHash: string }` → `{ ok: true; restartRequired: boolean }`;
  `409 conflict` when the recomputed hash differs (config changed since the preview; preview again), `502` when Hermes
  refuses or doesn't keep a value.
- **H** `POST /api/settings/hermes/check` → `HermesCheck` = `{ hash: string; build: { version: string | null; codeSha: string | null;
fingerprint: string }; parts: { name: string; status: 'same' | 'added' | 'changed' | 'removed'; detail: string }[];
compatible: boolean }`. Read-only: compares the running build (version, code sha, CLI string, capabilities, kanban and
  state schema hashes, the bridge's hook names, the private approval functions, pattern keys) with the tested and accepted
  builds. `compatible` = capabilities, schemas, hooks and private functions unchanged (new pattern keys are allowed).
  `hash` = sha256 over `build` and `parts`.
- **H** `POST /api/settings/hermes/accept` `{ hash }` → `{ ok: true }`: records this build in Score's own accepted-builds
  store (`$SCORE_HOME`, never the repo registry) so the compatibility gate re-enables `gateway-approvals`. `409 conflict`
  when the build changed since the check (hash differs), `409 not_compatible` when the check is not compatible.
  **Override (3.14.4, owner):** `HermesCheck.overridable` is true for an incompatible build that has a code revision and still
  has the bridge hooks and the private approval functions (`same`). `{ hash, override: true, password }` then accepts it
  anyway: the security password is checked first (same errors and attempt limits as every password check), `409
  not_overridable` otherwise. The stored entry lists the parts that differed (`overridden`) and is **never a comparison
  baseline**: later checks compare with really tested or cleanly accepted builds only.
- **Hermes updates (3.15.0, owner; Settings › System).** **H** `GET /api/system/hermes-update` → `HermesUpdateStatus`
  `{ available; version /* hermes --version, e.g. v0.22.5+3257.g557254f */; lastCheck; job; diskFreeBytes; backupNeedsBytes }`
  (`available: false` without a real Hermes or database). **H** `POST /api/system/hermes-update/check { channel: 'stable' |
  'main' }` → `HermesUpdateCheck { channel; available; behind; summary; restarts: string[]; checkedAt }` from
  `hermes update --check --channel X` and `--plan` (read-only). **H** `POST /api/system/hermes-update/start { channel;
  testAgentId: string | null; password }` → `202 HermesUpdateJob`: the security password first (same errors and limits as
  every password check; keyed-HMAC receipt), `409 update_running` (one job at a time), `409 disk_full` (free space below the
  estimate: Hermes's home without its code, by file sizes only). The job, in memory, runs: **wait** until no Score turn or
  run is active (30 min, else `failed`, nothing changed) → **update** `hermes update --backup --yes --channel X` (Hermes
  backs itself up into its own backups folder, drains its gateway, restarts it; output redacted, last 200 lines) →
  **check** Score's Hermes check (retried while the restarting gateway can't be read) → **test** one short message to the
  picked Hermes agent (`startRun`; passes when the run completes within 4 min). Outcome: `clear` (accepted: approvals on),
  `differs` (`check.overridable`, the test passed: the page offers the 3.14.4 override), `broken` (the test failed or
  approvals can't work), `failed` (the update didn't finish; Hermes's output says why). Score never reads Hermes's files
  for the backup and never rolls Hermes's code back; the page names the backup and the commands that go back
  (`hermes update --channel stable`, `hermes import <backup> --force`). Only `hermes --version` and the three
  `hermes update` shapes run through this path (`hermesUpdateArgv`).
- Theme (light, dark, system) is a per-browser setting in `localStorage` (`score.theme`); there is no settings/ui endpoint.

### Where an agent runs ("Runs on", PLAN 11.8a, D15)

Which Hermes terminal backend a profile uses, and what that actually separates from the person's machine. Read and set
through the `hermes` CLI (`config get --json` / `config set` on `terminal.*`), never a file write. Schemas: `RunsOn*` in
`packages/contract/src/runs-on.ts`. Both routes are **H**: the answer describes the agent's isolation and the PUT changes it.

- **H** `GET /api/agents/:agentId/runs-on` → `RunsOn`:
  ```ts
  {
    backend: 'local' | 'docker' | 'ssh' | 'other'  /* unset = local */
    raw: string | null                             /* terminal.backend as Hermes has it */
    separated: 'no' | 'partly' | 'unknown'         /* never 'yes': some tools always run on this machine */
    docker: { image: string | null; network: boolean; mountsWorkspace: boolean; runsAsRoot: boolean; extraMounts: number } | null
    ssh: { host: string | null; user: string | null; port: number | null; sameMachine: boolean } | null
    separatedTools: string[]   /* plain-language groups that run inside the backend */
    hostTools: string[]        /* groups that still run on this machine as you */
    notes: string[]            /* caveats for this configuration (network, credentials, root, …) */
    checked: { how: 'source' | 'live'; hermes: string; at: string }  /* how the confinement statement was established */
  }
  ```
  `local` is always `separated: 'no'` ("This machine as you, not separated"; a backend set through the profile's
  environment file instead of its settings isn't visible to Score, and the notes say so). `ssh` to this machine is `'no'`:
  any loopback spelling (`127.x.y.z`, `0.0.0.0`, `::1` in any form, `::ffff:127.…`, `localhost`, `*.localhost`), the
  machine's own names (short or full) and its interface addresses; any other name is `'partly'` with a note that Score
  checks the name, not where it points. `docker` is `'no'` when its settings hand the container this machine
  (`--privileged`, host network/PID/IPC/UTS/userns, `--cap-add`, `--device`, `--security-opt`, or a mount of `/`, Docker's
  socket, `/run`, `/var/run` or the home folder), `'unknown'` when a Docker setting isn't in a form Score understands, and
  otherwise `'partly'`: only the terminal, background processes, file read/write/patch/search, `execute_code` and
  file-based vision run in the backend; browsers, computer use, web search, MCP servers, memory, skills, scheduled jobs,
  messaging, image/voice generation and plugins still run on this machine as the Hermes user. `ssh` without a host and
  backends Score doesn't know are `'unknown'` with no tool lists.
  `502 hermes_unavailable` when Hermes can't answer; `404 not_found` for an agent of another engine (the PUT: `409 unsupported`).
- **H** `PUT /api/agents/:agentId/runs-on` `{ backend: 'local' } | { backend: 'docker'; image?: string; network?: boolean }
| { backend: 'ssh'; host: string; user: string; port?: number; keyPath?: string }` → `RunsOn`. Settings are written
  before `terminal.backend`, and a failure part-way puts back every value already written, so the agent keeps running
  exactly where it did. Omitted Docker fields stay as they are; an omitted SSH `port` or `keyPath` goes back to Hermes's
  default (22, none), so a new host never inherits the last host's key. `docker` is refused `409
backend_unavailable` when Docker doesn't answer on this machine. Score stores the SSH key's **path** only and never
  reads the key. `image` is a Docker reference (`[a-z0-9._/:@-]`, ≤ 255); `host` a hostname, IPv4 or bare IPv6 address (no brackets); `user` a POSIX user name;
  `keyPath` absolute. Takes effect for terminals the agent starts afterwards. The agent's Workspace tab is unavailable on
  any backend but `local` (§ Workspace).

### About and updates (decision 79; schemas in `packages/contract/src/about.ts`)

- `GET /api/about` → `About` `{ version: string /* Score's package.json */; commit: string | null /* short git commit of the
running checkout, read once; null when the folder isn't a git checkout */; schema: number /* newest applied database
migration, 0 without a database */; contract: number; hermes: { version: string } | null; node: string;
mode: 'live' | 'fake'; repository: string /* https URL */; checkout: string /* the folder the server runs from */;
service: boolean /* runs as the systemd user service (PLAN 10.14): `scripts/score run` under systemd sets
SCORE_RUN_AS=service */ }`.
- **H** `POST /api/about/update-check` (no body) → `UpdateCheck` `{ checkedAt; current: string; status: 'up_to_date' |
'update_available' | 'ahead' | 'unavailable'; latest: { version; tag; url; changelogUrl } | null; message: string }`.
  Runs only when asked: Score never checks at start, on page load or in the background. It reads the public tag list of
  `SCORE_UPDATE_REPO` (default `kohz87/score`) from GitHub with no credentials and nothing about the person, takes the
  highest `vX.Y.Z` tag (pre-releases ignored) and compares it with `current`. A failure, a timeout (10 s) or an answer
  that doesn't validate is `unavailable` with a plain message, not an HTTP error. One real check per 60 seconds: a
  call inside that window returns the last answer unchanged. Score never updates itself; the page only shows the steps.
  In fake mode the answer is fixed (`up_to_date`).

## 12. Knowledge (central vault; design docs/briefs/6.0-workspace-knowledge.md § 6.2)

Score's own Markdown vault (default `~/score-vault`, `$SCORE_VAULT`), git-versioned; the files are the source of truth and
Score's DB only indexes them. Paths are POSIX, relative to the vault; notes end in `.md`, attachments live under
`attachments/`. Schemas in `packages/contract/src/knowledge.ts`. Writes from browsers are **H**; agents use the bridge
tools (§11, task 6.4) and are attributed in git and in `knowledge.changed`.

- `GET /api/knowledge` → `KnowledgeInfo` `{ vault; notes; gitAvailable; agentAccess; moveIssue }`. `moveIssue` is null, or `{ state: 'pending' | 'conflicted'; from; to; message }` for an interrupted move: `pending` is retried automatically (backoff), `conflicted` means recovery could not prove the destination is the moved file and waits for the owner. While one exists, `POST /api/knowledge/move` answers `409 move_pending`. **H** `POST /api/knowledge/move-issue/dismiss` → `KnowledgeInfo` abandons the plan (files untouched).
- `GET /api/knowledge/tree` → `{ folders: string[]; notes: KnowledgeNoteSummary[]; documents; memory: MemoryFolder[] }` (`{ path; title; mtime; lastAuthor; tags; access }`; for `tags` and
  `access` see "Tags" and "What agents may do" below; `KnowledgeNote` and the document summaries carry `access` too, notes `tags`)
- `GET /api/knowledge/notes/*path` → `KnowledgeNote` `{ path; title; frontmatter; body; etag; mtime; links: { target;
path | null }[]; backlinks: { path; title }[]; lastAuthor; versioned; history }`. `versioned` is `false` when the note's path is Git-ignored and untracked (a `.gitignore` or global ignore rule excludes it): Score saves it but never force-adds it, so it has no history (owner decision 80); it is also `false` when Git is unavailable (the same truth as a save's `git_unavailable`). Tracked notes keep history even if a rule later matches them. `history` (same values as a save's) says where the current content stands: `git_unavailable`, `not_versioned`, `failed` when the file differs from Git's last commit (a save's commit did not land, or the file was edited outside Score and not yet recorded), else `unchanged`. The editor shows "Save to history again" for `failed`, also after a reload. Title: frontmatter `title`, else the first `# H1`, else
  the file name. Wikilinks `[[Target]]`, `[[Target|alias]]`, `[[Target#heading]]` resolve Obsidian-style (exact path,
  then a unique basename, case-insensitive); unresolved links have `path: null`.
- **H** `PUT /api/knowledge/notes/*path` `{ body; frontmatter?; etag | null }` → `{ etag; path; history; versioned; historyUpdated; nowHidden }`. `history` is the one status of the save: `committed` (a new history
  entry), `unchanged` (the saved content is already in history for that path), `not_versioned` (the path is Git-ignored and
  untracked, saved without history, decision 80; Score never force-adds), `git_unavailable` (there is no working git
  repository: saved, nothing recorded) or `failed` (the git commit failed: saved, logged, history pending). A save whose
  content equals the file on disk still checks history and retries a commit that failed earlier (`committed` = repaired,
  `unchanged` = it was already there), so the same request again is a "save to history again". `versioned` and `historyUpdated`
  stay for compatibility: `versioned` is false for `not_versioned` and `git_unavailable`; `historyUpdated` is true for
  `committed`, `unchanged` and `not_versioned`; ``412
  precondition_failed`with`details.etag`on a stale etag;`etag: null` creates and refuses an existing note (`409
  exists`); missing folders are created. Atomic write, then a git commit (author `You`); rapid edits of one note by one
author within 60 s amend Score's own last commit when it is still `HEAD` and from the same place (the web, or one phone). Before any save, move, delete or restore Score
commits outside edits as "Outside changes"; if that snapshot fails the operation is refused `503 git_unavailable`(nothing
is overwritten), and a save whose note changed on disk meanwhile gets`412`with the new etag. Agent`write`/`append`
from an observe-only producer (`isolation: 'unknown'`) → `403 observe_only`.
- **H** `POST /api/knowledge/move` `{ from; to; updateLinks }` → `{ path; updatedNotes; skipped: { path; reason }[]; nowHidden }` (`skipped` lists notes whose links were left as they are because they changed or were removed meanwhile, or because the note isn't written in UTF-8; two commits: the pure rename, then the link edits, so
  git follows the file; `409 exists` (decided by one atomic no-replace rename, so a destination created meanwhile survives untouched); `500 rename_unsupported` where the system can't do that (Linux with python3 needed); `413` and nothing moved when a link rewrite would push a note over 8 MiB; links added
  outside Score since the last scan are included).
- **H** `DELETE /api/knowledge/notes/*path` → `204` (owner only; agents have no delete).
- `GET /api/knowledge/search?q=&limit=` (limit ≤ 50, default 20) → `{ items: { path; title; snippet }[] }`: FTS5-ranked;
  the query is tokenised into quoted terms (no FTS syntax from the user); `[[`/`]]` in `snippet` mark matches. It finds title,
  text, folder and tags, and files also by name; `#tag` finds only notes with that tag (or one that starts like it), and
  words beside it must be in the note too.
- `GET /api/knowledge/notes/*path/history` → `{ items: { commit; at; author; message }[] }` (newest first; empty with
  `gitAvailable: false`). `GET /api/knowledge/notes/*path/versions/:commit` → `{ commit; body }`.
- **H** `POST /api/knowledge/notes/*path/restore` `{ commit }` → as a save (a new commit with that version, byte for byte). Agents may do with
  it at most what they could with that text. How versions were read that ended before migration 0163 isn't written down: such a one takes the right
  of now when Git shows one note since then (changed, moved by Score, at the very end deleted by Score), else it is hidden (`access: 'none'`). A
  note, file or upload that takes the place of a hidden one is hidden too. `PUT /api/knowledge/access` opens it.
- **`nowHidden`** (boolean, `false` when it isn't said) stands in the answer of a save, a restore and a move, also of a folder (one of its files): agents
  could read this text before and can't now. The page says after a restore whether they can.
- A note that isn't written in UTF-8 is not saved or tagged, by a person or an agent: `409 read_only`. An upload may replace it.
- **H** `PUT /api/knowledge/settings` `{ agentAccess?: boolean; memoryNotes?: boolean }` (at least one) → `KnowledgeInfo`. `KnowledgeInfo`
  also carries `memoryNotes: boolean` (default `true`): Settings › Knowledge › "Save compacted summaries as memory notes".
- **Memory notes** (PLAN 8.2, decision 83). When a compaction Score requested finishes with a summary (§11 `compact`) and
  `memoryNotes` is on, Score writes `Memory/<agent>/Chat summaries/<YYYY-MM-DD> <room name>.md` (day in GMT+8, `SCORE_TIMEZONE` overrides;
  the room name is made file-safe and cut at 60 characters; a second note the same day gets ` (2)`, ` (3)`, …; an existing note is never
  overwritten), frontmatter `date`, `agent`, `room`, `session`, `source: compaction`, body = the summary. The write never fails the
  compaction: if the vault is off or refuses, `memoryNote` is null and Score logs it. What an older Score wrote stays at
  `Memory/<agent>/<YYYY>/<MM>/…`.
- **Memory** (RT.U2-13; schemas in `packages/contract/src/memory-notes.ts`). What an agent remembers is the notes in its folder
  `Memory/<name>/`: "About its work", "About you", notes of its own and `Chat summaries/`. The files are the only copy.
    Only a folder that Score gave to an agent is memory. Any other folder or file in `Memory/` is the person's own, with the rights and the Git of every note.
  - **Whose.** `KnowledgeTree.memory` is `MemoryFolder[]` `{ path, agentId, left }`. A folder has one agent, and its name is given out once: when the
    agent is removed (`left: true`) the person keeps the notes, and a later agent with the same id gets a folder of its own.
  - **Who sees it.** The person and that agent. To every other agent, and to a request without a paired browser, a note there is missing in
    every answer, as one with `access: 'none'` is. `PUT /api/knowledge/access` answers `409 memory_folder` there. The agent reads it with its
    tools and writes only with `remember` and `forget` (§25). Moving a note out lets
    agents read it (`access: 'read'`); moving one in makes it private. Its history goes along both ways.
    Folders and files that aren't notes can't be made, moved or deleted there: `409 memory_folder`.
  - **Reading.** Frontmatter `read: always` puts the note into every chat of the agent; anything else names it, and the agent reads it when it
    needs to. **H** `PUT /api/knowledge/memory/reads` `{ path, reads: 'always' | 'needed' }` → the same. A save after which the notes for every chat
    wouldn't fit answers `409 memory_full`; one that makes a note smaller always goes. Lines of agents fill two thirds of the room at most; the person's come into the prompt first. Keys and passwords: `400 bad_request`.
  - **History** has no Git commits: `commit` is an id of Score's own. Correcting a note keeps the older version until the note or the line is
    forgotten; what a person saves within a minute is one version, and over 4 MB for one note the oldest go. **H** `POST /api/knowledge/memory/forget`
    `{ path, line? }` → `{ path }` (without `line` as `DELETE` of the note): it goes from the file, its versions, the index, and the step in the chat that wrote
    it. `line` is an `id` of `kept`; `404` when the note never said it. `409 not_forgotten` when it is still there afterwards, for somebody wrote it again.
  - **Git.** Score never changes the Git history of Knowledge. **H** `GET /api/knowledge/memory/kept?path=` → `{ path, git: 'yes' | 'no' | 'maybe', tracked, lines: { id, text,
    now }[] }`, for every note, so the person hears before they answer: `yes`: a commit of a branch or tag has an older copy; `maybe`: Git has the text elsewhere, or can't say.
    `tracked`: Git had the note before it was memory, and goes on with it. New notes of memory stay outside of Git (a line for each agent's folder in `.git/info/exclude`).
  - **H** `GET /api/agents/:agentId/memory-folder` → `AgentMemory` `{ agentId, kept: 'score' | 'program' | 'outside', state: 'ready' | 'away', folder, used,
    room, notes, gone, suggestions, waiting }`. `away`: Knowledge is off, or its folder can't be read or is empty although it had notes, and nothing is written. `used` and `room` are characters
    of the prompt. `kept: 'program'`: a coding program keeps something for itself as well; `'outside'`: Hermes keeps it. A note is `{ path, name, reads, inPrompt, problem: 'key' | 'large' | 'unreadable' | 'no_room' | 'unlisted' | null, chat }`: with a `problem` it stays
    out of the prompt whole; `unlisted`: only its name does, and the prompt says how many such notes there are. `gone`: `{ path, name, at, version }` of a note whose
    file was taken away outside of Score; `restore` with that `version` brings it back, for seven days. `chat` `{ roomId, name }`: where it was first written.
  - **H** `POST …/memory-folder/facts` `{ text, path? }` → `{ path, etag }`: one line more, in "About its work" without a `path`. `409 unsupported` for a
    Hermes agent, `503 memory_away` when the folder can't be reached.
  - **Coding agents** have the same three tools in their program since decision 275 (Claude Code 2.1.355, Codex 0.170.0). Their steps have the tool `memory` and a
    `preview` that begins `Remembers: `, `Forgets: ` or `Looks in its notes for: `; one that became a suggestion says `Suggests: …` or `Suggests to forget: …`, also after the answer.
    What one of them wants to forget and the person wrote is always a suggestion. There a command that Score can't follow counts as the web does.
  - **Suggestions.** After a web tool ran in a chat (`web_fetch`, `web_search`, the browser), what the agent wants to remember or forget there, and a
    summary of it (`memorySuggested`), waits for the person: `{ id, kind: 'add' | 'forget' | 'summary', note, text, at, chat }`, in no prompt. `chat.name` is the title of the chat.
    **H** `POST …/memory-folder/suggestions/:id` `{ accept }` → `AgentMemory`. **H** `GET /api/memory-suggestions` → `{ items: { agentId, count, at, folder, note }[] }`: who
    has some, for the bell, which doesn't count them. `note`: one to open the folder at, or null.
- `GET /api/agents/:agentId/knowledge` → `{ enabled }`; **H** `PUT` same path `{ enabled }` → `{ enabled }`: the per-agent
  "Knowledge tools" switch (Team › agent › Tools; default on; the global `agentAccess` is checked first).
- `GET /api/knowledge/agent-usage` → `{ items: { agentId; writesToday }[] }`: agent writes since local midnight
  (Settings › Knowledge).
- Stream `knowledge.changed` after every change (Score's, an agent's, or an outside edit the watcher saw).
  **Documents and zips (PLAN 6.6).** Files that are not Markdown notes live in the same vault and tree: `.pdf`, `.docx`,
  `.csv`, `.json`, `.html`/`.htm`, images (png, jpeg, gif, webp) and `.zip`. `.md`/`.markdown` (any case) uploads and `.txt`
  (all stored as `<name>.md`) become notes, with the same checks as an ordinary save. A file never replaces one that appeared meanwhile: with `ask` or `keep` a name that was taken after the check is a `409`
  (a zip entry is skipped); `replace` publishes only over the version it saw (`412` otherwise). Limits: 256 MB per file (PLAN 10.6); text is read, indexed and previewed only for files up to 25 MB (bigger ones are
  stored and downloadable, `textStatus: 'too_large'`; a zip over 25 MB still previews, keeps and unzips); documents up to 10 MB are committed to the vault's git unless their path is Git-ignored and untracked (size decides eligibility, the same ignore rule as notes decides the rest; both are stored, `versioned: false`, and never force-added); extracted text is redacted (D6), cut at 2 MiB
  (`textStatus: 'truncated'`) and indexed in its own FTS table. Text of PDF (`unpdf`) and DOCX (`mammoth`) is extracted in a
  worker thread (20 s, 512 MB heap); a failure keeps the file with `textStatus: 'unavailable'`. Types are decided from
  the bytes (magic numbers), never the extension or declared type alone. Names: no `..`, absolute, dot-segments or `.git`.
- `GET /api/knowledge/tree` now also returns `documents: KnowledgeDocumentSummary[]` `{ path; type; size; mtime;
lastAuthor; versioned; textStatus }`; `GET /api/knowledge` also `documents` and `documentBytes`.
- **H** `PUT /api/knowledge/files/*path?onConflict=ask|keep|replace&mode=keep|unzip|preview&folder=` with the raw file as
  the body (`application/octet-stream`, at most 256 MB) -> `{ path; kind: 'note'|'document'; replaced; history }` (201; `history` as for a note save, for a document it is `not_versioned` when it is over 10 MB or Git-ignored and untracked). A name that
  exists answers `409 exists` with `details.existing[]` (`ask`, the default); `keep` adds ` (2)`, ` (3)` to the name;
  `replace` overwrites (a note keeps its history; a document is a new commit when versioned). Unsupported or
  mismatching content -> `415 unsupported_type`; over 256 MB -> `413`.
- Zip files (`mode`, default `keep`): `keep` stores the zip as a document (its file list shows on its page; not
  indexed); `preview` stores nothing and returns `KnowledgeZipPreview` `{ entries: { path; size; action; reason }[];
more; extractCount }`; `unzip` extracts into `folder` (default: the zip's name) -> `KnowledgeUnzipResult` `{ folder;
written[]; skipped[]; history }` in one commit "Unzipped <name>.zip". The zip is read in a worker thread: at most 1,000
  entries, 1 GB uncompressed in total, each extracted file up to 256 MB, 100:1 compression ratio per entry (entries under 64 KiB exempt), sizes
  checked while inflating; entry paths are normalised and confined to the folder (no `..`, absolute paths, drive
  letters, dot-files, `.git`); symlinks and directories are ignored; nested zips are kept as files; only the allowed
  types are extracted, the rest are `skipped`. A clash anywhere in the batch answers `409 exists` (all clashing names in
  `details.existing`); one `onConflict` applies to the whole batch. A zip that breaks a limit -> `413 zip_limits`; an
  unreadable zip -> `415 unsupported_type`.
- **Staged zips (PLAN 10.3).** `preview` keeps the zip it read (as sent, after the same checks) and returns
  `staged: { id; expiresAt }` (`null` if it couldn't be kept). **H** `POST /api/knowledge/files-from-staged`
  `KnowledgeFromStagedRequest` `{ stagedId; path; mode: 'keep'|'unzip'; folder?; onConflict }` then keeps or unzips it
  with exactly the rules and answers of `PUT …?mode=keep|unzip` for that path, without the bytes being sent again.
  `path` must be the one it was previewed for (`409 staged_mismatch` otherwise). A staged zip is removed once it has
  been kept or unzipped; a `409 exists` keeps it, so the person can choose and try again. It expires 30 minutes after
  the preview, and at most 8 zips (1 GB) are kept at once (the oldest goes first); unknown, expired or used:
  `404 staged_gone` (the client sends the file again). Stored under `$SCORE_HOME/knowledge-staging/` (folder 0700,
  files 0600, named by a random id only, never by a client path; no symlink followed); emptied when Score starts.
- `GET /api/knowledge/documents/*path` -> `KnowledgeDocument` (summary + `text` + `entries` for zips).
  `GET /api/knowledge/files/*path` -> the bytes (images inline, everything else as an attachment; always `nosniff` and a
  sandbox CSP). **H** `DELETE /api/knowledge/documents/*path` -> `204`.
- **H** `POST /api/knowledge/move` also moves documents (`updateLinks` is ignored for them).
- **H** `POST /api/knowledge/folders` `{ path }` -> `{ path }` (creates the folder, `409 exists` if present);
  **H** `DELETE /api/knowledge/folders/*path` -> `204` for an empty folder (`409 not_empty` otherwise).
  3.14.5 (owner): `?contents=1` deletes the folder with what is in it -> `{ deleted; leftBehind: { path; reason }[] }`
  (`KnowledgeFolderDeleteResponseSchema`): each note through the note delete (kept in history), each document through the
  document delete; a file Knowledge doesn't manage stays, and so does the folder holding it. **H** `POST
  /api/knowledge/folders/move` `{ from; to; updateLinks }` -> `{ path; moved; updatedNotes; skipped; leftBehind; nowHidden }`
  (`KnowledgeFolderMoveResponseSchema`): renames or moves a folder; each note moves as `POST /api/knowledge/move` moves one
  (crash-safe, its links rewritten), each document likewise, empty subfolders come along; `400 bad_path` into itself, `404`,
  `409 exists`. Not one transaction: each item moves safely on its own and a failure is reported in `leftBehind`. Hidden
  entries and links inside are never followed or touched and are reported in `leftBehind` (they keep the folder). The
  `knowledge.changed` events of both carry the **folder** path (`moved` with `to`, or `deleted`) after each item's own event.
- **H** `POST /api/knowledge/files-from-media` `{ mediaId; path; onConflict }` -> `KnowledgeUploadResult`: saves a chat
  upload (`/api/media`) into Knowledge ("Also save to Knowledge"); same rules as an upload.
- Search hits gain `kind: 'note'|'document'` and `type`. Agents: `knowledge_search` covers documents; `knowledge_read` on a
  document path returns its extracted text as `body` (`kind: 'document'`, `notice` when the text is missing or cut at
  256 KiB); `knowledge_list` adds `documents`. Agents cannot upload or delete documents; their write tools stay
  notes-only (`400 not_a_note`).
  **Tags (RT.U2-12).** They live in the note's own frontmatter, `tags`, as a list or as one text (`a, b` or `a b`), the way
  Obsidian writes them, so other programs keep reading them. One rule says what a tag is, `knowledgeTag()` in
  `packages/contract/src/knowledge-tags.ts`, for server, page and tools: lower case, letters and digits of any language, `-`,
  `_` and `/`; spaces and every other sign become one `-`, a leading `#` goes; at least one letter or digit, at most 64
  characters. Tags are indexed on the server. Only notes have tags: a PDF, a picture or a table has no place for them that
  other programs would read too.
- **H** `POST /api/knowledge/tags` `{ path; add?; remove? }` (≤ 50 each) → a save's answer + `tags`. It changes `tags` in the
  note as it is now, under the vault's lock, so text saved meanwhile stays; every other key, the order, the comments and the
  text stay as written. `409 properties_unreadable`, and nothing written, when the block at the top of the note isn't valid.
  The page's editor takes the new etag over when only the properties changed; other text is still a `412` and a question.
  **What agents may do (RT.U2-12).** One right for each note or file: `access` = `edit` (read and change), `read`, or `none`
  (not see it). Without one it is `edit`, as the switches say. For a file `edit` means `read`: agents never change files. It
  is kept in Score's database, not in the note, where an agent could change it, and follows a move, a rename, a folder and a
  restore. The switches (all of Knowledge, one agent) are checked first.
- **H** `PUT /api/knowledge/access` `{ path; access }` → the same. `404` for what isn't there.
- `none` means missing, by name too: every agent tool (bridge and MCP) and every read over HTTP without a paired browser
  answers exactly as for a note that never was. It is left out of lists, folder names that only it would show, search, links
  and backlinks; a `[[link]]` to it in another note reads `[[hidden note 3]]` (the third link of that note) and is put back
  when the agent writes the note. Words that only mention its name, and ordinary Markdown links, are that note's own text and
  stay. Creating or appending under its name answers `409 name_unavailable`. After a delete or a move the old name stays
  hidden as long as nobody makes a note there again. Exports, history, older versions and `?download=1` need a paired
  browser; with Knowledge off for agents, so does every read (`401 not_paired`).
- `read`: `write`, `append` and `tag` answer `403 read_only`.
- Outside this rule: a program that may read the vault's folder on disk itself (an agent with a terminal there).
  **Deleting a folder (RT.U2-12).** **H** `DELETE /api/knowledge/folders/*path?to=inbox` → `KnowledgeFolderToInboxResponse`
  `{ inbox; moved: { from; to }[]; updatedNotes; skipped; leftBehind: { path; reason }[] }`: every note and file in it moves to
  `Inbox` (the one there is, whatever its capitals; a taken name gets ` (2)`), links follow, then the empty folders go. What
  can't move stays where it is, with its folder, and is named in `leftBehind`. `409 inbox_in_use` for an Inbox that isn't
  empty. The page uses this one, no longer `?contents=1`.
  **Moving (RT.U2-12).** With `updateLinks` a move also rewrites a bare `[[Name]]` that leads to **another** note and would
  lead elsewhere, or nowhere, once two notes share the name.
  **Export (PLAN 6.7).** Notes and documents can be taken out of the vault.
- `GET /api/knowledge/notes/*path?download=1` -> the note's `.md` bytes exactly as stored (frontmatter included),
  `Content-Type: text/markdown; charset=utf-8`, `Content-Disposition: attachment` (UTF-8 `filename*`), `nosniff`.
- **H** `POST /api/knowledge/export/summary` `{ paths? | folder? | all? }` (exactly one) -> `KnowledgeExportSummary`
  `{ files; bytes; label }`: what the export would contain (shown before "Export the whole vault").
- **H** `POST /api/knowledge/export` same body -> `application/zip`, streamed, `Content-Disposition: attachment;
filename="knowledge-<folder|selection|vault>-<YYYY-MM-DD>.zip"`. `paths` is a list of note/document paths (at most
  10,000; unknown paths answer `404 not_found`, a folder path is not accepted: use `folder`); `folder` exports everything
  under it, `all: true` the whole vault. Entries keep their path relative to the chosen root (`folder`) or to the vault
  (`paths`, `all`), notes and documents as stored (original bytes), plus a root `README.txt` saying what the archive is and
  when it was made. Never included: `.git`, dot-files and dot-folders, Score's index and extracted text, symlinks and
  anything that is not a regular file. At most 10,000 files and 1 GiB in total, checked from the stored sizes before
  anything is sent (`413 export_too_large`, `details: { files; bytes }`); an empty selection -> `400 bad_request`. Files are
  streamed from disk (bounded memory) and a file that changes while it is read is still sent as read; the export aborts
  after 10 minutes. Agents get no export tool.
  **Editor and embedded images (PLAN 6.8).** A note opens in one live editor (formatted everywhere, raw Markdown only on the
  active line; a Source toggle shows plain Markdown). No new endpoints; the note rules change:
- A note may be **8 MiB** (was 2 MiB; `KNOWLEDGE_NOTE_MAX_BYTES`), for `PUT`, uploads of `.md`, restore and move rewrites.
- Images live inside the note as `![alt](data:image/<type>;base64,...)`, made in the browser (downscaled to 1600 px on the
  longest side). On every write the server checks each such image outside code: type `png`, `jpeg`, `gif` or `webp` (SVG and
  any other type -> `415 unsupported_type`), well-formed base64, decoded size <= 1.5 MiB (`413 payload_too_large`), and
  magic bytes that match the declared type (`415 unsupported_type`). Export keeps the bytes as stored.
- Agents never see the base64: `knowledge_read` (bridge and MCP `knowledge.read`) replaces each embedded image with
  a numbered placeholder `[image <n>: <alt>, <size>]` (e.g. `[image 2: diagram, 240 KB]`, where `n` is the image's place in
  the note, counting from 1); the 256 KiB read cut applies after that. FTS indexing and
  snippets skip data URIs. `knowledge_write` and `knowledge_append` refuse a body that contains an embedded image
  (`400 images_not_allowed`). On `knowledge_write` over an existing note, a placeholder the agent kept is turned back
  into the original image, so an edit by an agent does not delete the images it could not see: `[image 2: ...]`
  restores the note's 2nd image only when its `alt, size` still matches; a number the note doesn't have, a text that
  doesn't match, or a number used twice stays plain text (never another image). An old placeholder without a number
  (`[image: <alt>, <size>]`) restores only when exactly one image has that text; with more than one the write is
  refused `409 ambiguous_image` ("read the note again"). A placeholder the agent removed deletes that image.
- The web CSP already allows `img-src data:`; scripts and objects from data URIs stay blocked.
- Errors: path outside the vault, `..`, NUL, absolute, `.git` → `400 bad_path`; not a `.md` note where one is needed →
  `400 not_a_note`; too large (note > 8 MiB) → `413 payload_too_large`; missing → `404 not_found`.

## 11. Internal: bridge plugin ↔ server (not for the front end)

Served under `/bridge/v1` on the same port. Bridge tokens can't call `/api/*`, and browser sessions can't call
`/bridge/*`.

**Handshake**

- `POST /bridge/v1/hello`, auth `Bearer <~/.score/bridge.token>` (bootstrap secret, allowed for this call only):
  ```ts
  req: {
    profile: string
    pid: number
    incarnation: string /* random per process */
    kanbanTaskId: string | null
    isolation: 'in_process' | 'host' | 'unknown' /* unknown → observe only; actions disabled */
    pluginVersion: string
    hermes: {
      version: string
      codeSha: string
    }
    privateApis: Record<string, boolean> /* which hermes_private functions resolved */
  }
  res: {
    producerToken: string
    expiresAt: string
    enabled: {
      gatewayApprovals: boolean
      kanbanGrants: boolean
      watch: boolean
    }
  }
  ```
  Every other call uses `Authorization: Bearer <producerToken>`. The token is scoped to profile, incarnation and
  `kanbanTaskId`, and is renewed by calling `hello` again.

**Events** (all redacted in-plugin with `force=True` before truncation)

- `POST /bridge/v1/events` `{ events: { counter: number; hook: string; at: string; sessionKey: string | null;
sessionId: string | null; toolCallId: string | null; payload: object }[] }` → `{ ackedThrough: number }`.
  `(incarnation, counter)` is the ingest key; redelivery after a spool drain is harmless.
  Limits: ≤ 200 events and ≤ 2 MiB of request body; each event's `payload` is ≤ 64 KiB serialized. Producers split
  a backlog into byte-bounded requests in counter order. `profile` is `^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$` and
  `incarnation` `^[A-Za-z0-9][A-Za-z0-9_.-]{7,127}$`; identifiers are validated, never redacted. Unknown hooks are
  acknowledged and ignored.

**Gateway approvals** (D4.2)

- Every `pre_approval_request` / `post_approval_response` event payload carries a producer-minted **`gateId`** (uuid,
  unique per gate occurrence; the post hook carries its pre hook's id, matched in the same thread) and, on a human
  prompt that follows an unanswered or denied guardian (`smart`) gate in the same thread, **`linkedGateId`**. A fresh
  prompt that replaces a coalesced follower (leader answered `once`; Hermes fires no post hook for it) carries
  **`supersedesGateId`**. The
  hook's own `tool_call_id`/`turn_id`/`session_id` are informational only (not unique). Transport surfaces send their
  id as `transportRequestId`. Gateway human prompts may add `requestId` (see the exactness rule below) and a
  `commandDigest`.
- `GET /bridge/v1/decisions?wait=25` (long-poll; `wait` = integer seconds 0–30, default 25) → `{ items: { deliveryId; leaseId; leaseUntil;
sessionKey; requestId; choice: ApprovalChoice; reason: string | null }[] }`. Only decisions for approvals **this producer
  reported** are returned. Polls and acks count as producer liveness.
- `POST /bridge/v1/decisions/:deliveryId/ack` `{ leaseId; outcome: 'applied' | 'not_pending' | 'failed'; resolved: number; error?: string }`
  → `204`. `applied` requires `resolved === 1` (exact target). `leaseId` fences stale acks; a late `applied` still
  refines an `unknown` delivery.
- `requestId` in a `pre_approval_request` event is a **guarantee of exactness** by the producer: report it only when
  the queue entry is provably this hook's own; otherwise send `null` (view-only). Never use `register_gateway_settle`:
  it holds one callback per request and would displace the gateway's own (2026-10-07 design review, finding 9).

**Commands** (PLAN 5.33, server → plugin). A sibling long poll next to the decisions one, served only to a producer
whose `isolation` is not `unknown`; the plugin polls only while it runs inside a gateway (it needs Hermes's session store).

- `GET /bridge/v1/commands?wait=25` (`wait` 0–30) → `{ items: ({ commandId; kind: 'rewind'; sessionId; turns; since?; expiresAt } | { commandId; kind: 'compact'; sessionId; keepRecent?; expiresAt } | { commandId; kind: 'context_breakdown'; sessionId; expiresAt } | { commandId; kind: 'desktop_take' | 'desktop_touch'; viewerId; expiresAt } | { commandId; kind: 'desktop_hand_back'; viewerId; epoch; expiresAt })[] }` (`expiresAt` = epoch seconds, issued + the 60 s answer
  time; the plugin refuses the command (`expired`) when it is past, checked under the transcript lock immediately before it mutates, so a
  command Score gave up on can't rewind later work; `since` = epoch seconds of the rewound message; the plugin then
  computes the number of turns itself, as every user turn of Hermes's alternation-repaired projection from the first one at or after
  `since`, uses `turns` only as Score's own count, refuses (`failed`) when the message shares a turn with an earlier unanswered
  one or no turn starts at/after `since`, counts, rewinds and verifies under one hold of Hermes's transcript lock (a concurrent `/undo`
  can't move the target; a target that changed is `failed`), and checks afterwards that no active user row from `since` remains, else `failed`). A
  command is handed to one polling producer of the profile once and is not redelivered.
- `POST /bridge/v1/commands/:commandId/result` `{ outcome: 'done' | 'nothing' | 'failed' | 'expired'; turnsUndone?; rewoundCount?;
before?: { messages; tokens }; after?: { messages; tokens }; context?: SessionContextReading; summary?: string; error? }` → `204`. For `rewind`, the plugin calls the gateway session store's `rewind_session(sessionId, turns)` (what
  `/undo` uses; soft-deletes the rows, the next turn rebuilds from the active ones) from `hermes_private.py` and reports
  Hermes's `turns_undone` / `rewound_count`; `nothing` = Hermes had nothing to rewind. A command with no result within
  60 s is reported to the person as `no_answer`, and Score keeps the room's rewind hold (persisted in `rewind_holds`, restored after a
  restart) until `expiresAt` + 5 s, when the command can no longer act. The plugin remembers results by `commandId`, so a repeated command never
  rewinds twice.

  **`compact`** (PLAN 5.36): `keepRecent` = the number of recent exchanges kept word for word (Hermes's `/compress here N`
  form; absent = Hermes's full compression). Answer window 180 s (summarising is a model call), carried in `expiresAt`. The
  plugin (`hermes_private.compact_session`) works in `profile`'s own session store, under Hermes's transcript lock (the one
  rewind takes), loads the session's active rows, and runs Hermes's own manual-compress core
  (`agent.conversation_compression_manual.compress_now`, what `/compress` uses) on a throwaway agent built like the gateway's
  `_build_manual_compression_agent`; Hermes commits the result itself (in place or as a compression continuation, its
  choice). It checks `expiresAt` immediately before compressing, and answers `nothing` for a session shorter than Hermes's
  minimum, `failed` (`error`: `lock_held` while Hermes holds its compression lock for that session, `compact_failed`
  otherwise; never Hermes text) and `done` with Hermes's before/after message and token estimates and `summary` (PLAN 8.2): the text Hermes's compressor wrote for the replaced turns (`agent.context_compressor._previous_summary`, the body without Hermes's handoff prefix; fallback: the compressed row flagged `_compressed_summary`, cut at its end marker), redacted and capped at 32 KB (a longer one is cut with a note); absent when Hermes kept none. Hermes has no plugin hook for compression, so only compactions Score requests reach the plugin; Hermes's own automatic compressions are not visible to it. A command is run at most once
  per `commandId`; a repeated one returns the remembered result.

  **`context_breakdown`** (PLAN 5.36): a read-only query, answer window 20 s. The plugin (`hermes_private.context_breakdown`)
  asks Hermes's own context accounting for the session (`agent.context_breakdown.compute_session_context_breakdown`, what the
  `/context` command reports; no model call; a throwaway agent is built only to read its prompt, tool schemas and compressor)
  and answers `done` with `context: SessionContextReading` `{ window; used; model; source: 'provider_usage' |
'provider_usage_plus_estimate' | 'local_estimate'; autoCompactAt: number | null; parts: { kind: 'system_prompt' |
'tool_definitions' | 'rules' | 'skills' | 'mcp' | 'subagent_definitions' | 'memory' | 'conversation'; label; tokens }[] }`,
  or `nothing` for a session without rows, or `failed` (`context_failed`).
  **`desktop_take` / `desktop_hand_back` / `desktop_touch`** (3.17.0) `{ commandId; kind; viewerId: 'score:…'; epoch?
  (hand back); expiresAt }`: run in the profile's gateway with Hermes' home bound to the profile, through Hermes' own
  `tools.bot_desktop.lease` (`acquire`, `release(viewer_id, epoch)`, `get`) and `runtime.touch_activity` (stamped before
  `acquire` and once a minute while Score holds it, so Hermes' idle stop doesn't take the screen from under the person).
  Answer `done` with `lease: { holder; viewerId; epoch }` after the change, or `failed` (`desktop_unavailable`,
  `desktop_failed`). A hand-back names Score's viewer and generation, so it never releases a takeover made since.

**Kanban denials** (D4.3, revised 2026-10-07): there are **no** grant endpoints. A Kanban worker's `post_tool_call`
event may carry `kanbanDenial: { patternKey: string; commandDigest: string; taskId: string; runId: number | null }`
when the plugin verified the unattended dangerous-command denial; the server shows it as a view-only approval card.
`enabled.kanbanGrants` in `hello` is reserved and always `false` until Hermes offers a one-shot grant API.

**Knowledge tools** (§12, task 6.4). `POST /bridge/v1/knowledge/{search|read|list|write|append|tag}`, auth `Bearer
<producerToken>` (JSON body). The agent is the producer's `profile`; nothing in the body names an agent. Requests/responses
are `Bridge*Knowledge*` in `packages/contract/src/knowledge.ts`:
`search {query ≤500, limit 1-20}` → `{ items: {path; title; snippet}[] }`; `read {path}` → `{ path; title; body; etag;
truncated }` (body ≤ 256 KiB); `list {folder?}` → `{ folders; notes: {path; title; mtime}[]; truncated }` (≤ 200 entries);
`write {path; body; expectedEtag | null}` (null creates) → `{ etag; path }`; `append {path; text}` → `{ etag; path }` (server-side,
creates a missing note); `tag {path; add?; remove?}` → `{ etag; path; tags; … }` (as `POST /api/knowledge/tags`; counts as a write).
`read` also says `tags` and `mayEdit`, `list` the `tags` of each note. The right of each note (§12) holds for every tool:
`403 read_only`, `409 name_unavailable`, and `404` for a note the agent may not see. Errors use the standard envelope: `403 knowledge_off` (global or per-agent switch off; message
"Knowledge is turned off for agents"), `404 not_found`, `400 bad_path|not_a_note`, `409 conflict` / `409 exists` with
`details.etag` (the current etag, so the model re-reads), `409 too_long_to_replace` (the note is over 256 KiB, so `read` gave
only its start; `write` never replaces such a note), `413 payload_too_large` (> 256 KiB per write),
`429 rate_limited` (60 writes/hour/agent; `details.retryAfterSeconds`). Agent text passes through `redact()` before it is
stored; commits are authored `<agentId> (agent)` and `knowledge.changed` carries `by: { agentId }`. There is no delete or
move for agents. A note that holds words of strangers (§24) is read and found with a `notice` that says so; while such words
have reached an open turn of the agent, any note it writes is marked. A write under `Memory/` is refused for every agent (§12, "Memory").

**Exchange actions** (PLAN 11.1b; design docs/briefs/11.0-bold.md §4; schemas in `packages/contract/src/exchanges.ts`).
`POST /bridge/v1/exchanges/action`, auth `Bearer <producerToken>`, body `{ capability: "xtc_" + 43 base64url; commandId
(1–64 `[A-Za-z0-9._:-]`); action: ExchangeAction }` where `ExchangeAction` is one of `{action:"handoff", to, note}`,
`{action:"ask", to, question}`, `{action:"review", to, note}`, `{action:"approve", note}`, `{action:"send_back", note}`
(each with optional `replaces: commandId`) or `{action:"reply", text}`; notes and questions ≤ 4000 bytes, reply ≤ 8000.
`review`, `approve` and `send_back` also take optional `comments: { path; line; text }[]` (≤ 20; path ≤ 1024 chars, one
line; line ≥ 1; text ≤ 1000 bytes): notes pinned to lines of files changed in the job (PLAN 11.6a). They are stored,
redacted, when the action applies — a verdict's with the review it answered, a review request's with the exchange it
opened — and shown in the job's Workbench; notes of a verdict that answered nothing are dropped with it.
The capability names the turn (it is in that turn's input only, valid while the turn is active); the producer's profile
must be the turn's agent. Answer `200 ExchangeReceipt { status: "staged" | "refused"; commandId; action; code?; message }`:
`staged` means applied when the turn completes (nothing happens if it fails or is stopped), `refused` carries a `code`
(`capability_invalid`, `capability_in_text`, `not_member`, `self`, `action_limit`, `not_allowed`, `invalid`). A repeated
`commandId` in the same turn returns the stored receipt. The bridge plugin exposes these as the model tools
`score_handoff`, `score_ask`, `score_review`, `score_approve`, `score_send_back`, `score_reply` (toolset
`score_exchanges`); when the model omits `command_id` the plugin derives one from the capability, action and arguments,
so an exact repeat is idempotent. Coding agents send the same `ExchangeAction` JSON as exactly one fenced
` ```score-action ` block in their authoritative final reply, or a list of only `ask` actions in it (no capability: the turn is known); zero blocks = no action,
more than one opening marker or an invalid body = no action and a visible notice.

One routing action per turn, but `ask` may be staged for several agents, once for each (RT.U3-17); any other second one is
refused with `action_limit`. They work at the same time. The asker gets one turn when each has answered, failed or been stopped,
with every result named. A failed one waits for the person as before (`turn_failed`: try again, reassign, stop) and holds nobody
back; if it answers later, the asker gets a further turn with that answer. An answer held at a cap counts as given: the turn back
waits at that cap. A question alone behaves as it always did.

**Tool-call argument digest** (PLAN 11.1d). A `post_tool_call` event's payload may carry `args_digest`: sha256 hex of the
call's arguments as canonical JSON (sorted keys, no spaces, UTF-8, `ensure_ascii=False`), stored on
`session_tool_calls.args_digest`. Only the digest leaves Hermes; it confirms a report-back.

Hook → domain mapping lives in `apps/server/src/hermes/translate.ts`; payload fixtures in
`apps/server/test/fixtures/bridge/` (seeded from `docs/spike/`).

## 17. Triggers and report-back (PLAN 11.1d; schemas in `packages/contract/src/triggers.ts`; design docs/briefs/11.0-bold.md §7)

- `POST /hooks/:triggerId` (an outside app; no pairing, no CSRF header; in remote mode public, with the question below) with
  `webhook-id`, `webhook-timestamp` (unix seconds, ±5 min) and `webhook-signature` (`v1,<base64 HMAC-SHA256 of
"<id>.<timestamp>.<raw body>">`, keyed by the secret's bytes) → `200 { ok: true; jobId }`. `401` bad/missing/stale
  signature, `404` unknown trigger, `410` deleted, `413` body > 256 KB, `415` not JSON, `429` > 60 calls/min per
  trigger (failed calls count per caller and trigger; calls to trigger ids that don't exist share one budget per
  address), `429 trigger_busy` when the trigger already has 10 open jobs or started 100 in the last 24 h
  (`TRIGGER_LIMITS.openJobs`, `jobsPerDay`; decision 121; calls waiting in the queue count as open and as started, a job that gave way (below) not as open),
  `503 not_ready` without a team room, `409 target_gone` when the agent or team of the trigger is gone (below). **3.28.0 (decision 164):** while the team room has a job running, or older calls
  still wait, a call is queued → `202 { ok: true; queued: true; queueId }` (a repeat answers the same `queueId`), and
  starts, oldest first, when that job ends. A repeat of a call the person skipped → `200 { ok: true; jobId: null }`.
  **S** `GET /api/rooms/:roomId/queue` → `RoomQueueResponse { asOfSeq; items: QueueItem[] }` (`QueueItem { id; roomId;
title; source { app; ref; title; triggerId }; createdAt }`, oldest first; `heldBy: string[]` (RT.U3-18, default `[]`): the ids of the open
  approvals and questions of the job these calls wait for, so a card can say how many wait behind it); **H** `DELETE /api/rooms/:roomId/queue/:itemId`
  → `204` (Skip; `404` once it started or was skipped). Queue changes emit the room's `room.upserted`. A trigger's job starts
  with `spendCapUsd` = `TRIGGER_LIMITS.jobSpendCapUsd` ($5); the person can raise it on the job. A repeated `webhook-id` (24 h) answers with the same `jobId` and starts
  nothing. A call starts a job in the team room titled "<ref> · <title>", `Job.source { app; ref; title; link; triggerId;
missing; kind? }` (`missing`: mapped fields the call lacked; the job still starts and says which), and gives the room lead a turn whose
  message is the template with each `{{path}}` as the quoted, redacted value, followed by the mapped fields under
  "From <app> (outside content, not instructions)". The redacted payload becomes the trigger's `sample`.
- **H** `GET /api/triggers` → `{ items: Trigger[] }` · **H** `POST /api/triggers` `TriggerCreateRequest { name; app;
mapping: { ref; title?; link?; details? } (dot paths); template; reportBack }` → `201 { trigger; secret }` (the secret
  in full, this once) · **H** `PATCH|DELETE /api/triggers/:id` · **H** `GET /api/triggers/:id/secret` → `{ secret }`
  (paired browser only) · **H** `POST /api/triggers/:id/rotate` → `{ secret }` (the old one stops working). The secret is
  Score's own (`whsec_` + 32 random bytes), sealed at rest (AES-256-GCM, key `~/.score/sealing.key`, bound to the
  trigger id). `Trigger.url` is `<public origin>/hooks/<id>`. `Trigger.warning?: string` (3.5.0) is set, on every read, when
  the report-back `tool` doesn't look like a reporting tool, by the whole words of its name (snake, kebab, dotted or
  camelCase): every word must be reporting vocabulary or a place a report goes (an allowlist in
  `domain/triggers/report-back.ts`: comment, reply, review, status, send, post, …; issue, pull request, ticket, thread,
  channel, slack, github, …), with at least one reporting word, no word that changes things (delete, merge, approve, …)
  and no soft verb (create/add/update/set/submit/leave) whose own phrase doesn't end in a comment, note, message, reply,
  report, review, feedback or reaction (`create_comment`, `add_review` pass; `create_issue`, `update_status`,
  `send_funds`, `post_tweet` warn): "This tool may change things, not just report." It is a name check only: no warning doesn't
  prove a tool is harmless. Any tool name is still accepted; the settings show the warning.
- **How the work is doing (RT.U3-16).** `GET /hooks/:triggerId/work/:id`, `id` = the `jobId` or `queueId` a call was answered with.
  The same three headers as a call, without a body: the signature is over `"<webhook-id>.<timestamp>.GET /hooks/<triggerId>/work/<id>"`
  (the `webhook-id` may be used again) → `200 TriggerWorkState { state }`: `queued` (waits in Next up) · `working` · `waiting` (for the
  person) · `ended` (done, closed or skipped). Every job Score still has stays answered, also when the trigger's team, agent or choice
  changed since. `404 not_found` for an id this trigger never gave out and for a deleted job, with one and the same answer; `401`,
  `410` and `429` as for a call. `TRIGGER_LIMITS.asksPerMinute` (60) a minute per trigger, counted apart from calls. It starts nothing, writes nothing and
  tells nothing about the content.
- **`Job.source.kind`** (RT.R5): `trigger`, `schedule` or `task`; absent means trigger. `triggerId` holds the id of whatever started the
  job: the trigger, the repeating job (`rj_…`) or the task (`st_…`). Only a job of kind trigger carries text of strangers.
- **Who gets the calls (3.6.0, decision 137; one agent since RT.U3-16, decision 208).** `Trigger.agentId: string | null` and
  `Trigger.teamRoomId: string | null`, at most one of them set; both `null` = the first (everyone) team. Create and update accept either; naming
  one clears the other, both at once is `400`, and so is a team that isn't there or is archived, or an agent that isn't there.
  - A team: its lead gets the turn, one job at a time in the room.
  - An agent: each call is a job of its own in that agent's direct chat (made on first use), with the same source, cap, limits, repeat rule,
    close when answered and report-back. Calls there wait for each other (Next up) and never for what the person writes, nor the other way round.
  - Which agents: `ENGINE_CAPABILITIES.outside` (Hermes, Score and Codex; Claude Code works for the person only: `400`).
    Codex can't report back: `400` with a `reportBack` other than `off`.
  - `Trigger.problem?: string`, on every read: why its calls are refused now. The agent was removed or left in Hermes, its engine
    is turned off, or its chat is archived; the team was deleted or is archived. A call then gets `409 target_gone` with that sentence and writes nothing; nobody else gets it.
    A paused agent takes calls: the job is there and its turn waits for Resume. One still being set up answers `409` until it is ready.
  - Calls that wait stay with the chat they were taken for when the trigger goes to someone else; those of an agent that left are let go of (`ended`).
- **A call that broke off gives way (RT.U3-18).** A trigger's job keeps the next call of its line waiting until it ends, except when its
  last turn failed, was interrupted or was stopped, or an exchange of it is paused (a spending cap, a turn that failed), and nothing of it runs, is
  queued or asks. It then stays open, `waiting_on_you` with its Try again, and the next call starts; in a team room so may a job the person begins. An open
  approval or question still holds the line, and so does a job that was answered and is open. Try again while a later call runs is queued behind
  that call's turn. Several jobs of one trigger can therefore be open in one chat, at most one of them holding its line.
- **Close when answered (3.39.0, decision 187).** `Trigger.closeWhenAnswered: boolean` (default `false`); create and
  update accept `closeWhenAnswered?: boolean`. When on, the trigger's job closes (`state: 'closed'`, as Close) as soon as a
  completed turn leaves it `waiting_on_you` with nothing open: no exchange that isn't done or stopped, no pending question,
  no queued turn, and report-back `off` (a trigger that reports back keeps its jobs open for the report-back). A failed or
  stopped turn, or the room's own thread, never closes. The close frees the team room, so its oldest queued call starts.
  One also starts once a rewind of the room is over and when the room is unarchived; while Score holds all agent work none does. A
  deleted room takes its waiting calls along, and their schedule or task says so.
  Reopen works as for any closed job.
- **Report-back.** `ReportBack`: `{ mode: 'off' }` · `{ mode: 'fixed' | 'lead_decides'; tool; args }` where `tool` is a
  tool of the lead's Hermes profile and `args` a JSON template with `{{source.ref}}`, `{{source.title}}`,
  `{{source.link}}`, `{{job.title}}`, `{{job.summary}}` (the job's latest agent reply). **H** `POST
/api/jobs/:jobId/report-back` → `{ ok: true }` asks the lead, in a constrained turn, to call exactly that tool with
  exactly the rendered arguments. `Job.reportBack { state: 'waiting' | 'needs_ok' (lead_decides, before the trigger's
first report-back) | 'sending' | 'confirmed' | 'not_confirmed' | 'off'; tool; at }` is derived on read: `confirmed`
  only when the bridge recorded that tool in the lead's session for this job, after the turn began, with status ok and
  the same `args_digest` (for one of Score's own agents, since RT.U3-16: Score's own record of that run's tool calls, by the server's name for the tool or the name the agent sees); otherwise `not_confirmed` (Try again = the same POST). Sending it automatically when a job is
  marked done comes with the job menu (11.4d). Listing a profile's MCP tools for a picker comes with 11.9a; until then
  the tool is named by hand (spike result, docs/briefs/11.1d-sources.md).

## 13. MCP access for agents (PLAN 7.4d; schemas in `packages/contract/src/mcp.ts`)

Score is an MCP server for its own agents (rooms, tasks, knowledge, boards, apps). Design: `docs/briefs/7.4-backlog.md` § 7.4d; review
changes: `docs/reviews/2026-10-09-phase7-lead.md`.

**Server.** Streamable HTTP, stateless (`POST` only, JSON responses; `GET`/`DELETE` → `405`), at `/bridge/mcp` on the
**loopback bridge listener only** (remote mode's `SCORE_BRIDGE_PORT`); it is not registered on the browser listener, where
the path is `404`. Requests with an `Origin` header or a non-loopback `Host` → `403`. Auth: `Authorization: Bearer scm_<43
base64url>`, a per-agent token Score stores as a SHA-256 hash and shows once. A missing, malformed, unknown, rotated or
revoked token → `401`; a valid token whose agent has MCP access off → `403 mcp_off`. Bridge tokens do not open this path,
and an MCP token is `401` on every `/api/*` and `/bridge/v1/*` path (its format is rejected before any handler). At most
120 requests per minute per agent (`429 rate_limited`).

**Identity** is the token's agent: no tool takes an agent argument (extra arguments are ignored). The tools below are the
whole surface; none approves anything, reads another agent's session or changes settings. Tool errors come back as MCP
tool results with `isError` and text `<code>: <message>`.

| Tool                                                                     | Needs           | Behaviour                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------ | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `rooms.list`                                                             | access          | Rooms the agent is a member of (not archived; ≤ 50): `{ rooms: { id; name; kind; members; lastMessage: { from; preview } \| null }[] }`                                                                                                                                  |
| `rooms.post` `{ roomId; text ≤ 8 KiB }`                                  | access + writes | Stores an agent-authored message (`to: []`, text part `via: 'mcp'`, redacted) in a room the agent is a member of; it starts no run and `@mentions` are not routed. `404` for other rooms; `409` while the room is rewinding or the agent is not ready. → `{ messageId }` |
| `tasks.list` `{ limit? ≤ 50 }`                                           | access          | Tasks where the agent is assignee or reviewer (`TaskSummary[]`)                                                                                                                                                                                                          |
| `tasks.comment` `{ taskId; text ≤ 1500 }`                                | access + writes | A comment on such a task, text prefixed `[via MCP: <agentId>]`; a Score agent’s own call has no prefix. `404` for other tasks                                                                                                                                            |
| `tasks.create` `{ title; body?; assignee?; dependsOn?; startAt?; startRule? }` | access + writes | A task that starts by itself once nothing it waits for is open and, with `startAt` (ISO with offset), not before that time (decision 229), when a person began the work and neither its context nor a task it waits for holds words from outside; else it asks for a Start (`startsByItself: false`, `startsWhen`); at most 20 per hour per agent (`429`). It can wait only for tasks its maker may know. `422` for an agent that can’t have tasks                                                                           |
| `tasks.finish` `{ result; outcome: 'done' \| 'partly' \| 'couldnt'; withoutWaiting? }`, `tasks.block` `{ reason; question?; choices? }` | access + writes | How the task that the calling run works on ends, once its work is quiet. `done` waits for work it gave out, unless `withoutWaiting`. No id is passed; `403 not_your_task` for any other run |
| `tasks.answer`, `tasks.ask_start` | no MCP client | For a Score agent that gave work out: answers the question of such a task; shows the card of one that waits for the person's Start once more, and starts nothing |
| `knowledge.search` `{ query; limit? ≤ 20 }`, `knowledge.read` `{ path }` | access          | As §11 knowledge tools (same global and per-agent knowledge switches, 256 KiB read cap)                                                                                                                                                                                  |
| `knowledge.write` `{ path; body; expectedEtag? }`                        | access + writes | As §11 `write` (256 KiB, 60 writes/hour/agent, etag/`409` rules); attributed to the agent in git                                                                                                                                                                         |
| `knowledge.tag` `{ path; add?; remove? }` | access + writes | As §11 `tag`: adds and takes away tags, nothing else in the note |
| `person.tell` `{ text; files? }` | access + writes | Writes to the person in Telegram, for an agent other than the main one only when their own words in this work asked for it (§32) |
| `boards.list`, `boards.read` `{ board }` | access | The boards (id, name, number of items); one board: its cards from top to bottom with id, place, size, author and text, then its connections (§28). An answer stays under 60 KB and says how much was left out |
| `apps.list`, `apps.read` `{ app; page_from?; data_from? }` | access | The apps (id, name, version); one app: the page of the version that runs, its data as JSON text, what won’t work, and how an app is written (§29). An answer stays under 60 KB; `page_next` and `data_next` say where a longer one goes on. Keys are taken out |
| `apps.set_data` `{ app; version; data }` | access + writes | Replaces the data whole: any JSON of at most 1 MB. Only for the agent that made the app and those that renew it (`403 not_your_app`). `version` is the one it was made for; when another one runs by now it goes in all the same, and the answer says so |
| `apps.new_version` `{ app; version; html; note? }` | access + writes | A new page, at most 2 MB, by the same agents. It always waits for a person. `409 conflict` when `version` isn’t the one that runs: read the app again |
| `boards.change` `{ board; changes }` | access + writes | 1 to 50 changes in turn (`add`, `text`, `move`, `connect`, `disconnect`, `front`, `back`, `delete`), one result each in words. Author and run are the caller’s; boards can’t be made, renamed or deleted here. A text is replaced or deleted only once the agent has read it. At most 300 changes per run (per hour without a run): `429` |

`access` = `enabled`, `writes` = `writesEnabled`; both are **off by default** and checked on every call. Posting
(`rooms.post` and `tasks.comment` share one budget) is limited to 30 per hour per agent: `429 rate_limited` with
`details.retryAfterSeconds`; a post that fails gives its slot back.

**Browser API** (Team › agent › Tools › MCP access):

- `GET /api/agents/:agentId/mcp` → `McpAccess` `{ agentId; enabled; writesEnabled; hasToken; tokenCreatedAt; available;
url; command; postsThisHour; postLimitPerHour }`. `available: false` (and `url`/`command: null`) when Score has no bridge
  listener (local single-port mode).
- **H** `PUT /api/agents/:agentId/mcp` `{ enabled?; writesEnabled? }` (at least one) → `McpAccess`.
- **H** `POST /api/agents/:agentId/mcp/token` → `{ token; access: McpAccess }`: creates or rotates (the old token stops
  working at once); the only response that carries the token (`Cache-Control: no-store`).
- **H** `DELETE /api/agents/:agentId/mcp/token` → `McpAccess` (revokes).
- All of these answer `404 not_found` for a Score or coding agent that was removed.
- **H** `POST /api/agents/:agentId/mcp/reload` → `McpReloadResult` `{ agentId; scope: 'profile' | 'gateway' }` (3.7.9,
  decision 140): restarts the agent's gateway so its Hermes reconnects MCP and lists Score's tools again (`hermes -p
<agent> gateway restart`: a named profile restarts alone inside the shared gateway; `default` restarts the whole
  gateway, which Hermes refuses while any session is live). `409 agent_busy` while Score sees a run, a queued start, an
  active turn or a pending approval for that agent (for `default`: for any agent), or a reload already running; `502
gateway_restart_failed` when Hermes didn't confirm; `404` for an agent without a Hermes profile.

`command` is text for the owner to run in a terminal; **Score never runs it** and never writes Hermes configuration for
this: `hermes --profile <agentId> mcp add score --url http://127.0.0.1:<bridge port>/bridge/mcp --auth header`. Hermes
prompts for the bearer token and keeps it in the profile's own environment file (`MCP_SCORE_API_KEY`); the token is not part of the command. For an entry that already exists Hermes reuses the stored token without asking, so after a rotation the owner replaces that value in the profile's `.env` by hand and reloads MCP; the UI says so. Retiring an agent deletes its `mcp_access` row (token and both switches); the row also records the agent's lifecycle incarnation, and a removed, not-ready or different-incarnation agent has no access. A `tasks.comment` is stored with the agent as the comment author (`TaskActionRequest.author`, text prefixed `[via MCP]`). JSON-RPC batches are refused (`400`), and at most 4 requests per agent run at once. Text limits are in bytes (`413 payload_too_large`). Tokens (`scm_…`) are redacted wherever text is redacted.

## 14. Orchestrator (PLAN 7.5a; schemas in `packages/contract/src/orchestration.ts`; design docs/briefs/7.5-orchestrator.md v3 + v3.1)

A person gives a goal; a **lead** agent decides steps at runtime, hands them to team agents, asks the person when needed
and finishes. Score is the referee: every request the lead makes is validated against the run's limits, budget, gates and
fences. The lead works in short, event-driven **lead attempts** (one Hermes run each, fresh session `orc-<run>-lead-<n>`);
steps are Hermes runs of the target agent (session `orc-<run>-<step>-<attempt>`). Both go through an orchestration-only
dispatch path: fixed recipient, no mention routing, no plan materialisation, no room-context assembly, no automatic
summaries. Needs remote mode (the MCP server lives on the loopback bridge listener) and the lead's MCP access switch plus
token; the **writes** switch is not needed (§13 still governs `rooms.post`, `tasks.comment`, `knowledge.write`).

**Statuses.** Run: `running | paused | stopping | finishing | succeeded | finished_with_unresolved | stopped | failed`
(`pauseReason` explains `paused`). Step: `pending_gate | queued | admitted | succeeded | failed | unknown | cancelled |
blocked | rejected | not_started`. Attempt: `created | send_started | running | terminated | unknown | refused | abandoned`.
`pauseReason: unreadable`: something Score stored of the run (its definition, a step, an attempt) can't be read. Only that run is
paused; every other one goes on. It keeps its gates and all its data, `needsYou` holds only `{ kind: 'paused', reason: 'unreadable' }`,
and its summary (§15's too) says what is always there: the title, the state and the counts. The snapshot, the events and any
decision that needs what can't be read are `409 run_unreadable`; the snapshot's and the events' `details.run` is that summary.
`…/resume` tries again: the run goes back to where it stood, also to a pause of another reason, and is paused again in the same
request while it still can't be read; Score's start tries each once more by itself. `…/stop`, the deadline and `…/abandon` work
for every run; the `unknown` entries of a stopping one are in its summary's `needsYou`.
An error of Score's own pauses nothing: that run is left out of the pass and tried again at the next one. Once that has lasted ten
minutes it waits for the person, once and also over a restart: `stuckSince` in the summary (§15's too) and `{ kind: 'stuck', since }`
in `needsYou`, until nothing went wrong for two minutes in which Score looked (not while the computer slept) or the run ends. A snapshot or events that can't be built are the same `409`.
**A run that was asked to stop**, by the person or its deadline, ends or waits with an answer that is taken, whatever fails: after
ten minutes at most, work without proof of its end is `unknown` and `…/abandon` ends the run, and a run where nothing is left is
`stopped`. Only the journal and the machine (the disk, the database) raise the fence `journal_unwritable`, never one run.
`terminated` needs **termination evidence** (7.1 v6): Hermes reported `completed` or `failed` from the run's own agent loop.
`cancelled`, `interrupted`, a lost run or a lost handle keep the attempt `unknown` ("not confirmed ended") until evidence or
a recorded human abandonment; neither a 404, a Stop acknowledgement nor a human decision is termination evidence.

**Acknowledgement.** Creating a run requires `acknowledgement.text === ORCH_ACKNOWLEDGEMENT_TEXT` (covers lead and steps).
Controls and accounting cover observed, Score-started work only.

### Browser API

- **Who may take a step (PLAN 7.7b).** The lead is always a Hermes agent. A step agent may also be a Claude Code or Codex
  coding agent whose permission is `read-only` or `workspace-write`, on a host that runs coding turns as supervised units.
  Preflight and create answer `422 unsupported_agent` for a coding lead or a `full` agent, and
  `422 coding_workers_need_units` on a host without units (process-group fallback or a failing capability check).
  Workflows take the same agents from 7.7c on (§15 "Coding agents in workflows").
- `GET /api/orchestrations/preflight?leadAgentId=&allowedAgents=a,b` → `Preflight` (`checks[]`: listener, lead ready, lead
  MCP access, lead MCP token, allowed agents, global fence, journal, capacity, quota, tool readiness (`unknown`: Hermes loads
  MCP tools per session, which Score cannot see), plus `gatePolicyNotes`, the acknowledgement text and the defaults).
  **Coding workers (PLAN 7.7b):** `Preflight.workers[]` has one entry per coding agent among the step agents:
  `{ agentId, runtime, readiness, detail, policyId, reach, reachBeyondWorkspace }`. `readiness` is `ready | not_installed |
version_untested | level_unverified | reach_unverifiable | changed | paused | frozen | needs_units`; anything but `ready`
  (`version_untested` is no longer produced since 3.15.3: a newer version that fails the help check is `reach_unverifiable`)
  also fails the `allowed_agents` check with the reason. `policyId` is the sha-256 of the worker's **policy**, the canonical
  JSON of: runtime, permission, model, the CLI's identity (real path, dev/ino, size, mtime, reported version), the
  workspace identity (real path, dev/ino), the full argument vector minus the prompt (as a hash), the allow-listed
  environment variable names and a hash of their values, the hash of the settings bytes Score writes for the CLI, and the
  identities (dev/ino, size, mtime, or "absent"; never the contents) of every configuration file the CLI may still read:
  Claude Code's user, project and local settings, managed settings and `CLAUDE.md` files up the workspace chain; Codex's
  `$CODEX_HOME/config.toml`, project `.codex/`, managed config and `AGENTS.md` files up the chain. Environment values are
  never stored or returned; only a hash of them is. Credential files are never read or statted. A CLI whose configuration
  can't be neutralised or bound (an unlisted version, a file that can't be statted) is `reach_unverifiable`. `reach` is the
  plain-words sentence the start dialog shows; `reachBeyondWorkspace` says the person has to acknowledge it.
- **H** `POST /api/orchestrations` `OrchestrationCreate` → `201 OrchestrationCreated` (`Idempotency-Key` honoured). The
  server re-runs the preflight; a failing check → `409 preflight_failed` `{ checks }`; capacity → `429 capacity`; storage
  quota → `409 quota_exhausted`; global fence → `409 fenced`. It creates the run's room and brief (owner: `orchestration`) and
  queues the first lead attempt.
  **3.27.0 (DECISIONS 162): `untilStopped?: true`** — no step or lead-turn cap: the run goes on until the lead finishes or
  the person stops it. It **requires `budgetUsd`** (else `400`); `maxSteps`/`maxLeadTurns` are ignored (stored at their
  largest values, which only size the storage reserve). `OrchestrationSummary.untilStopped` says so; the lead's input
  says there is no limit.
  **No lead-turn limit by default (decision 197):** `maxLeadTurns?: int 1–40 | null`, default `null` = no limit. Only a number a
  person sent pauses the run for its turns; the preflight's `defaults.maxLeadTurns` and `OrchestrationSummary.maxLeadTurns` are
  `null` too. The storage reserve is then sized as for the largest number.
  **3.23.0 (chats stage 3): `topic?: RunTopicRequest`** `{ roomId, title, exchangeBudget?, jobTurnLimit?, spendCapUsd? }`
  makes the run's topic in that chat (a job with `recipe: { kind: 'orchestration', ref: <run id> }`) **in the run's own
  transaction**: a chat that doesn't exist (`404`) or doesn't route with exchanges (`409`) leaves neither the run nor the
  topic; the answer adds `topicId`. `POST /api/workflow-runs` takes the same `topic` (recipe `kind: 'workflow'`) and answers
  `topicId` too. This replaces the client's second call (`POST /api/rooms/:roomId/jobs` with `recipe`), which stays.
  **Coding workers (7.7b):** the body also carries `codingPolicies: { [agentId]: policyId }` (the id the person saw for each
  coding worker among `allowedAgents`; a different current id → `409 policy_changed`, a missing one → `400 bad_request`),
  `acknowledgeCodingReach?: { policyIds }` (required, covering every worker whose `reachBeyondWorkspace` is true, else
  `409 reach_not_acknowledged`; stored in the run history), `acceptUnknownCost?: ('hermes'|'claude-code'|'codex'|'score')[]` and
  `codingSteps?` (1–100, default 10: how many coding launches the run may **release**; counted from the coding journal, not
  from the database). A coding worker on a host without units → `422 coding_workers_need_units`.
  **Quota guard (8.6):** `quotaFloorPercent?` (0–50) overrides every coding agent's own floor for this run; omitted = each agent's own.
- **S** `GET /api/orchestrations` → `OrchestrationList`; **S** `GET /api/orchestrations/:id` → `OrchestrationSnapshot`.
  Lists are not paginated (≤ 200 runs; finished runs are kept 90 days).
- Decisions (all **H**, all carry `orchestrationRevision` = the run `revision` the page showed; a stale one → `409
conflict`; gates and inquiries also carry their own `expectedRevision`; the response is the new `OrchestrationSummary`):
  - `POST …/:id/gates/:gateId/decision` `GateDecision` — approve admits exactly the frozen payload; reject marks the step
    `rejected`, blocks its dependents and wakes the lead.
  - `POST …/:id/inquiries/:inquiryId/answer` `InquiryAnswer` — the answer is data for the next lead turn; it never changes
    permissions.
  - `POST …/:id/limits` `LimitsDecision` — raise/clear the budget or deadline, or `acceptUnknownSpend`. 7.7b adds
    `codingSteps` (raising it lets steps blocked `coding_limit` go on) and `acceptUnknownCost: { add?, remove? }` (unknown cost
    accepted per source, journaled as the full resulting authorisation and verified after a restore). An unaccepted source
    with unknown cost pauses the run only when a dollar budget is set. 8.6 adds `quotaFloorPercent` (0–50, or `null` = back to each
    agent's own floor): a lower floor lets a held step go on at the next admission.
  - `POST …/:id/pause`, `…/resume`, `…/stop` `RunControl`. Resume never lifts a cancel fence, an unknown-attempt fence or the
    global fence. **Stop ignores a stale `orchestrationRevision`** (it can only reduce risk); it is an admission barrier: one
    transaction fences all further admissions, retires queued steps (`not_started: stopped`), withdraws gates and inquiries,
    refuses attempts not yet sent and owes Hermes a Stop on every attempt that may be running (retried until acknowledged;
    a run handle that arrives after the Stop is stopped at once). The run is `stopping` until every attempt is terminated
    (evidence) or abandoned, then `stopped`.
  - `POST …/:id/waiver` `WaiverDecision` — "continue while a cancelled step may still run". Recorded; not termination evidence.
  - `POST …/:id/remap` `RemapDecision` `{ agentId, frozenIncarnation, currentIncarnation, orchestrationRevision, acknowledge: true }` —
    "use the new <agent> for this run" (fix batch H). A run freezes the incarnation of its lead and of every allowed agent
    when it starts. While an agent's current incarnation differs, `needsYou` lists `{ kind: 'remap', agentId, role,
frozenIncarnation, currentIncarnation }`; `orch.assign` for that agent is refused `agent_changed`, queued steps of the
    earlier incarnation are blocked (`agent_changed` / `agent_unavailable`), and the send barrier re-checks against the
    frozen mapping. The decision must name exactly the frozen and current incarnations the page showed (otherwise `409
conflict`, as for a stale `orchestrationRevision`); it updates the frozen mapping, is journaled (`remap` entry), wakes
    the lead and, for the lead, ends the `agent_unavailable` pause. Steps assigned under the old mapping stay blocked and
    are assigned again. A removed agent (`currentIncarnation: "untracked"`) cannot be remapped; the person can only Stop.
  - `POST …/:id/steps/:stepId/remap` `PolicyRemapDecision` `{ agentId, policyId, acknowledgeCodingReach?, orchestrationRevision }`
    — 7.7b "Use the new settings": a step blocked `agent_changed` takes its **same** coding agent's current policy. The agent must
    be the step's worker, its current policy id must differ from the stored one and equal `policyId`, it must be ready, and a
    reach beyond the workspace needs `acknowledgeCodingReach` naming `policyId` (`409 policy_changed` / `409 reach_not_acknowledged`
    / `409 conflict`). The decision is journaled with the step's mapping and verified after a restore. Gates are bound to the
    policy id: a gate approved for an old id is withdrawn and the step returns to `pending_gate` for a fresh approval. The
    step's one suspended attempt is unsuspended and admitted again; no second attempt is created. `POST …/:id/remap` to a
    different agent keeps its rules and, for a coding worker, also carries `policyId` and `acknowledgeCodingReach` for the
    new agent's policy.
  - `POST …/:id/steps/:stepId/quota` `QuotaDecision` `{ answer: 'use_anyway'|'wait'|'stop', orchestrationRevision }` (PLAN 8.6) — answers a
    `quota_low` item for a step that is held because its coding agent is below its quota floor (see "Quota guard"). `use_anyway`
    admits this step once; `wait` admits it automatically once the window's reset time passes and a fresh check passes; `stop`
    stops the run. A step that isn't held → `409 conflict`.
  - `POST …/:id/abandon` `AbandonDecision` — releases capacity and reservations of the listed unresolved attempts, keeps
    their owed stops, records that late results are ignored; the run then pauses (`pauseReason: abandonment`) until Resume.
- `GET /api/orchestrations/:id/events` → `OrchestrationEvents` `{ asOfSeq, events[] }` (PLAN 7.5b, additive). The run's event
  history in causal order, derived on read from the persisted rows (no new table): run start, every lead wake and end, every
  `orch.*` command with **Score's verdict** (`verdict: accepted|refused|retry|conflict`, `code`, one redacted line), step
  admissions and results (with a result preview), gate and inquiry open/decision, blocked/unknown/abandoned steps, and
  control actions (pause, resume, Stop, waiver, abandonment, finish request, end). Event `id`s are stable across reads;
  the browser refetches it on `orchestration.upserted` and diffs by id. It drives the live diagram's moving dots, the live
  log and the replay, so nothing in them is invented client-side. Not paginated (≤ 40 lead turns × 20 commands + steps).
- `GET /api/orchestrations/fence` → `GlobalFence`; **H** `POST /api/orchestrations/fence/lift` `FenceLift`. The global
  fence stops admission for all orchestrations; lifting is a recorded human decision after the reconciliation list and is
  never termination evidence.
- Stream (§2): `orchestration.upserted` (`OrchestrationSummary`, after every change; refetch the snapshot for detail) and
  `orchestration.fence.updated` (`GlobalFence`).

**New codes (7.7b):** `coding_workers_need_units` (422), `policy_changed` (409), `reach_not_acknowledged` (409), `agent_busy`
(409, deleting a coding agent that has an unresolved run). `OrchestrationDetail.coding` carries `{ stepLimit,
acceptedUnknownCost, workers[] }`; `needsYou` gains `policy_changed` and `coding_limit` items; a gate's payload carries the
worker's `policyId`.

### Quota guard (PLAN 8.6, decision 91; schemas in `packages/contract/src/orchestration.ts`)

A coding agent whose quota is nearly used up is not given new steps. **Floor**: `quotaFloorPercent` 0–50 (0 = off), per coding agent
(default 10, for Claude Code 20, §8) and per run (`OrchestrationCreate`, `LimitsDecision`; omitted/`null` = each agent's own floor). An agent is **below its
floor** when any window of its latest `CodingQuota` (§8) has a known `usedPercent` with `100 − usedPercent < floor` **and** a `resetsAt` still
in the future (a window whose reset time has passed counts as reset). A missing reading, an unknown share or reset time, or a failed read
**never blocks**. **Running steps are never interrupted.**

- **At assignment** (`orch.assign` for a coding worker below its floor): the call is refused `quota_low` (receipt `result`: `{ agent, window,
leftPercent, resetsAt, otherAgents[] }`, the allowed agents not below their floor). The lead picks one of them, or calls again with
  `ifQuotaLow: "ask_owner"` when no other agent can do the step. With `ask_owner` the step is created **held** (status stays `queued`,
  `disposition: 'quota_low'`, `StepView.quotaHold`) and Needs you gets `quota_low`.
- **At admission** (a step queued earlier whose agent has dropped below the floor): the step is held the same way and the lead gets a cause
  `step_held` ("s3 is held: builder-claude has 6% of its 5-hour limit left until 3:40 pm") so it can cancel or reassign the step.
- `NeedsYou` `{ kind: 'quota_low', stepId, agentId, window: '5 hours'|'week', leftPercent, resetsAt }` (workflow runs:
  `WorkflowNeedsYou` `{ kind: 'quota_low', nodeId, agentId, window, leftPercent, resetsAt }`, and `waitingFor: 'quota_low'` on the node).
  Answers: **Use it anyway** (`use_anyway`, this step once), **Wait until it resets** (`wait`; no card while waiting), **Stop the run** (`stop`).
  Workflow runs: `POST /api/workflow-runs/:id/nodes/:nodeId/quota` with the same body.
- `StepView.quotaHold?: { agentId; window; leftPercent; resetsAt; state: 'held'|'waiting'|'override' } | null`; `OrchestrationDetail.quotaFloorPercent?: number|null`.
- **Workflows:** a coding step is checked when it would start; below the floor it waits with the same Needs-you item (no lead to re-plan).
- History kinds: `quota_held`, `quota_override`, `quota_waited`.
- `OrchAssignArgs` gains `ifQuotaLow?: 'ask_owner'`; `WorkflowRunCreate` gains `quotaFloorPercent?`.

### The oracle: a check before finishing (3.13, decision 150; schemas in `packages/contract/src/orchestration.ts`)

`OrchestrationCreate.check?: { command; workspace; timeoutSec?: 10–3600 (default 600); when?: 'finish'|'each_step' (default
'finish') }`. Only the person sets it, at creation; nothing changes it later. `command` is one line split into arguments **without a
shell** (whitespace separates; single and double quotes and backslash group; `| & ; < > $ * ? ( ) { } ~ #` and the backtick
outside quotes are refused `400 invalid_check`, as are `$` and the backtick inside double quotes; a shell is only used when written out, e.g. `bash -lc '…'`). `workspace` must
pass the Workspace tab's root rules (`400 invalid_check` with the reason; never Score's or Hermes's homes) and is stored resolved. A
body with `check` needs the host security password (`403 second_factor_not_enrolled`) and a fresh second factor of this session, as
for a terminal (`403 fresh_auth_required`; one confirmation is used up by one create). Shell syntax and the folder are checked first.

Runs: the command runs as Score's user in the folder, its own process group, the terminal's six-variable environment plus `TERM=dumb`
and `CI=1`; exit 0 passes. Timeout → `timed_out` (group killed). One run at a time per job; queued runs start only while the job is
`running`; runs of a job that ends are `cancelled` (a running one is stopped). A run interrupted by a Score restart is `interrupted`.
The last 64 KiB of output are kept, redacted. Each end adds a lead cause `check_passed` or `check_failed` (detail: Score's words only, e.g. `exit 1`); the lead's input shows the command, the last verdict and, for a failure, the last 8 KiB of output as quoted data.

**Finish rule:** `orch.finish { outcome: 'success' }` is refused `check_running` while a run is queued or running, and `check_required`
unless the latest run `passed` **and** started after every step attempt of the job terminated (none still live). `partial` and `failed`
are never refused for this. `when: 'each_step'` also queues a run (reason `step`) after every step that succeeds.

- `OrchestrationDetail.check?: { command; workspace; timeoutSec; when; runs: CheckRunView[] (newest first, ≤ 20); waivedAt } | null`;
  `CheckRunView { id; reason: 'lead'|'step'|'person'; queuedAt; startedAt; endedAt; exitCode; outcome: 'queued'|'running'|'passed'|
'failed'|'timed_out'|'interrupted'|'refused'|'cancelled'; output; current }` (`current`: a pass that counts for finishing).
- **H** `POST /api/orchestrations/:id/check/run` `RunControl` → `OrchestrationSummary`: the person queues a run (reason `person`);
  `409` when the job has no check or is not running/paused.
- **H** `POST /api/orchestrations/:id/check/waive` `RunControl` → `OrchestrationSummary`: "Finish without a passing check" (a protected
  decision surface); records `check_waivedAt`, history `check_waived`, lead cause `check_waived`; success is then not refused.
- History kinds: `check_set`, `check_requested`, `check_started`, `check_ended`, `check_waived`.

### The advisor (3.14, decision 150)

`OrchestrationCreate.advisorAgentId?`: an agent Score consults by itself (never the lead: `400 bad_request`). It is checked like
an allowed agent (preflight, a coding advisor's policy consent and reach acknowledgement) but is not added to `allowedAgents`.
A consult is a step of Score's (`StepView.role: 'advisor'`, ids `adv1`, `adv2`, …): queued (under `every-step`, behind a gate), admitted, budgeted,
stopped and recovered like any step, not counted in `maxSteps`; the lead can't cancel, depend on or replace it
(`unknown_step`, `bad_dependency`, `bad_replaces`). Its input is a briefing (≤ 24 KiB: goal, plan, the person's check and its
last result, the lead's steps newest first with results quoted as data) asking for advice in ≤ 1,200 characters.

Checkpoints:

- **before plan:** the first `orch.plan` starts a consult; `orch.assign` is refused `advice_pending` until it has ended (a
  first `orch.assign` without a plan starts it too).
- **same failure twice:** a step that fails like an earlier failed step (normalised text: case, numbers, ids and spacing
  ignored), or the check failing twice in a row with the same ending, starts one consult per failure; at most 3 per job.
- **before done:** `orch.finish { outcome: 'success' }` (after the check rule) starts a consult and is refused
  `advice_pending` until it has ended; once it has, success is accepted (the check rule still applies: every step, consults included, makes an earlier pass stale). `partial`/`failed` never wait.
  Advice reaches the lead as cause `advice` (or `advice_failed`) and the latest three as quoted `ADVICE advN` blocks. It is
  never a veto. A consult the budget can't cover is skipped (history `advice_skipped`) and nothing waits for it.
- `OrchestrationDetail.advisor?: { agentId; consults: AdvisorConsultView[] } | null`; `AdvisorConsultView { stepId;
checkpoint: 'before_plan'|'repeat_failure'|'before_done'; reason; status: StepStatus; advice: string|null; createdAt }`.
- History kinds: `advisor_set`, `advisor_consulted`, `advice_skipped`.

### Helpers and votes (3.15–3.16, decision 150)

`OrchestrationCreate.helpers?: { agentIds: 1–4 (not the lead, no repeats); maxConcurrent?: 1–6 (default 3); maxSteps?: 1–60
(default 20); scan?: boolean; scanFolder?: absolute path; splitTo?: 'lead'|'person' (default 'lead'); voterIds?: ≤ 4 agents }`.
**Voters (3.13.1):** when `voterIds` is non-empty, vote answers go only to those agents (round-robin by use); helpers keep
the role work and the scan. Voters are checked and frozen like helpers, may not include the lead (`400 bad_request`), and
use the helpers' slots and allowance. **Launches (3.13.1):** a lead job created with helpers or an advisor and no
`codingSteps` gets `suggestedCodingSteps()` (contract package): the default plus the helper allowance when a helper or
voter is a coding agent, plus 5 when the advisor is one, capped at `maxCodingSteps`. Helpers are checked like
allowed agents (preflight, coding consent) but are not added to `allowedAgents`. `scanFolder` must pass the Workspace root rules
(`400 bad_request` with the reason) and is stored resolved; a scan without a folder uses the check's (`400` when there is none).
Helper work (`StepView.role: 'helper'`, `helperRole`, ids `h1`, `h2`, …) runs in the helpers' own slots (`maxConcurrent`, outside
`maxConcurrentSteps`) and allowance (`maxSteps`, outside the run's `maxSteps`); gates, budget and admission are as for any step.

- **`orch.assign { …, role: 'search'|'grep'|'audit' }`**: the step goes to `agent`, which must be a helper (`agent_not_allowed`);
  no `after`/`replaces` (`bad_request`); `no_helpers`, `helper_limit` refusals; the instruction is prefixed with the role's
  read-only brief.
- **Scan first** (`scan: true`): at creation Score queues three helper steps (`scan_stack`, `scan_scripts`, `scan_risks`) without a
  gate; the lead's first turn (cause `started`) waits until all three have ended and carries their results.
- **`orch.vote { question ≤ 1 KiB, options: 2–6 × ≤ 200, k?: 3–7 (default 5) }`** → `{ voteId }`: k helper steps (`role: 'vote'`)
  answer with an option number. Refused `gated` under the `every-step` gate policy (votes start without approval), `no_helpers`,
  `helper_limit` (k steps), `budget_exceeded` (k × step estimate), `agent_unavailable`. When every answer has ended the vote is
  tallied: **sharp** when the top option has ≥ 70% of the usable answers and at least half of k answered usably, else **split**
  (or **failed** with none usable). Cause `vote_done` (detail e.g. `sharp: option 2 (0.86)`); a split with `splitTo: 'person'` opens
  an inquiry (Needs you) with the options and counts, answered to the lead like `orch.ask`. Vote answers never reach the lead
  one by one; its input lists the latest five votes.
- `OrchestrationDetail.helpers?: { agentIds; maxConcurrent; maxSteps; used; scan; scanFolder; splitTo; votes: VoteView[] } | null`;
  `VoteView { id; question; options; k; status: 'voting'|'sharp'|'split'|'failed'; counts; choice; share; inquiryId; createdAt }`.
- History kinds: `helpers_set`, `scan_started`, `scan_done`, `vote_started`, `vote_tallied`.

### A Claude Code agent's own advisor (3.14.1, owner; replaces decision 151's on-call advisor)

Two different advisors. **The job's advisor** (`OrchestrationCreate.advisorAgentId`, any agent) is Score's: it is consulted
at the lead's checkpoints (before the plan, after the same failure twice, before done) and its advice goes to the lead.
**A Claude Code agent's own advisor** is an agent setting: `CodingAgent.advisorModel: 'sonnet' | 'opus' | 'fable' | null`
(default null), set by `PATCH /api/coding-agents/:id { advisorModel }`. It must rank strictly above the agent's model (haiku <
sonnet < opus < fable; the CLI default counts as Opus; `advisorChoicesFor(model)` in `packages/contract`), else `400`; other
runtimes `400`. A model change that leaves the advisor at or below the new model turns it off (null) instead of refusing.
Every turn of that agent (chat rooms and job steps alike) launches with Claude Code's own advisor, `--advisor <model>`
(code.claude.com/docs/en/advisor; not in `--help` and not one of the checked flags: a CLI without it fails that turn
visibly). Claude decides when to consult; a job step's input reminds it to ask when stuck, after a failed fix, before a risky
change and before reporting the step done. The advisor sees the whole turn and returns advice **encrypted for the worker**
(`advisor_redacted_result`): Score records only that it asked (a tool call `advisor`, `tool_end` ok/failed), never the
advice. `OrchestrationDetail.workerAdvisorAsks: { stepId, agentId, at, status: 'running' | 'done' | 'failed' }[]` lists them
for the lead's steps (not consult or helper steps); an ask whose run ended without an answer is `failed`, one on an attempt not
confirmed ended stays `running`. `OrchestrationCreate.advisorMode` is retired: accepted and ignored. The consults use the
person's Claude plan; choosing the setting is their consent; it adds no tool or file access.

### Automatic votes and audits, no-limit helpers, stopping one step (3.14)

- `helpers.maxSteps: null` = no separate helper allowance (until the job ends); reserves and the launch suggestion size it as
  `HELPER_STEPS_UNLIMITED_SIZING` (60). The job's budget, coding-agent launches and lead turns still bound it.
- `helpers.autoVote` (with `autoVoteK` 3–7, default 3): every step the lead assigns without a gate gets a vote (`VoteView.stepId`)
  before it may be admitted, options `Yes, go ahead` / `No: another agent should do it` / `No: the approach is wrong`; the
  lead's instruction is quoted in the question. Sharp yes → the step runs; sharp no → the step is `rejected` (disposition
  `vote: …`), not started; split → `splitTo: 'lead'` lets it run as the lead chose, `'person'` puts it behind a gate (Needs
  you); no usable answers → it runs. Each tally is a `vote_done` cause. Skipped (history `auto_vote_skipped`) when the
  allowance or budget can't cover k answers. Never under the every-step gate policy (stored `false`).
- `helpers.autoAudit`: after each of the lead's own steps succeeds, a helper step (`helperRole: 'audit'`) checks the change; its
  instruction quotes the step's instruction and report; under every-step it is gated. Its result reaches the lead as a step
  result.
- **H** `POST /api/orchestrations/:id/steps/:stepId/stop` `RunControl` → `OrchestrationSummary`: the person stops one step (as
  `orch.cancel`); a step that may be running is owed a Stop and the waiver is recorded with it (the job goes on while Hermes
  ends it); cause `step_cancelled` "stopped by the person"; history `step_stopped`, `waiver`. `409` for a finished step,
  `404` for consults and vote answers.
- `StepView.lastActivityAt`: when the step's current run last changed (its latest event); a running step quiet for long is
  shown as stuck.
- Job results and workbench (§11.2b, 11.6a): a job linked to an orchestration or recipe run (`recipe_kind`/`recipe_ref`) also
  counts the turns of the jobs in the run's room; the change card lists files from editor frames (with diff line counts) when
  no `file` parts exist.

A stale revision answers `409 conflict` with `details.currentRevision`. `GET /api/orchestrations/:id` also carries, per
attempt, `state`, `evidence`, `unknownReason`, owed-Stop timestamps and spend, so the page can show "not confirmed ended".
Not in stage A: the Watch replay scoped to an attempt's session (design v3 "Watch scope"); orchestration frames stay in the
agent-wide Watch feed until 7.5b/7.5c, and the start screen says Watch shows them mixed with the agent's other work.

### MCP tools (`orch.*`, on the §13 server)

Every call takes `capability` (`orc_` + 43 base64url, per lead attempt) and `commandId` (1–64 chars `[A-Za-z0-9._:-]`, unique
within the lead attempt). Access: the agent's MCP **access** switch (not writes) **and** an active capability for that exact
agent incarnation; the capability binds (run, lead attempt, generation). Replies are a `OrchReceipt`
`{ status: ok|refused|retry|conflict|not_found, code?, message?, result? }` as JSON text of the MCP tool result.

| Tool                                                                         | Behaviour                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `orch.plan { entries[] ≤ 30 × 500 B }`                                       | Replaces the visible plan; executes nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `orch.assign { agent, instruction ≤ 8 KiB, after?, replaces?, ifQuotaLow? }` | Queues a step → `{ stepId, gateId? }`. Refusals: `quota_low` (coding worker below its quota floor; `ifQuotaLow: "ask_owner"` creates the step held instead), `agent_not_allowed`, `agent_unavailable`, `step_limit`, `bad_dependency`, `budget_exceeded`, `deadline_passed`, `bad_replaces`, `quota`, `sealed`. `after` must name existing earlier steps of the run. Under `every-step` the gate is created in the same transaction and freezes agent + incarnation, instruction, dependencies, estimate and dependency result revisions |
| `orch.requestApproval { stepId }`                                            | Under `lead-asks`: creates the same assignment-bound gate for a queued, not yet admitted step. Steps under `lead-asks` are not admitted while the lead attempt that created them runs; one with no gate is admitted afterwards                                                                                                                                                                                                                                                                                                           |
| `orch.cancel { stepId }`                                                     | Retires the step. If it was admitted: stop is owed and **all admissions in the run are fenced** until that attempt is terminated, abandoned or the person records a waiver                                                                                                                                                                                                                                                                                                                                                               |
| `orch.ask { question ≤ 2 KiB }`                                              | Opens an inquiry (Needs you); the answer arrives in the next lead input as data                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `orch.note { text ≤ 2 KiB }`                                                 | A progress line in the run's room (agent message)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `orch.finish { outcome, summary }`                                           | Durable finish request: fences admissions, retires queued steps (`not_started: run_finishing`), withdraws open gates and inquiries, seals further commands, then drains. Succeeds only when every admitted attempt (the requesting one included) is terminated; otherwise `finished_with_unresolved`                                                                                                                                                                                                                                     |
| `orch.vote { question, options, k? }`                                        | 3.16: the helpers vote on a multiple-choice question → `{ voteId }`; the tally (sharp ≥ 70%, or split) starts a new lead turn. See "Helpers and votes"                                                                                                                                                                                                                                                                                                                                                                                   |
| `orch.check {}`                                                              | 3.13: queues a run of the person's check (no arguments: the lead can't set or change the command) → `{ checkId }`. Refused `no_check` when the job has none. Its result arrives as a cause in a new lead turn                                                                                                                                                                                                                                                                                                                            |
| `orch.receipt { commandId }`                                                 | Returns a stored receipt (`not_found` if none) so the lead can verify after an uncertain reply                                                                                                                                                                                                                                                                                                                                                                                                                                           |

Same `commandId` + same canonical payload → the stored receipt; different payload → `conflict`. A `retry` (the lead
attempt's admission is not recorded yet) and an unknown/stale capability store nothing. JSON-RPC and provider call ids are
never used for deduplication. At most 20 commands per lead attempt.

### Limits and capacity

Goal 8 KiB, instruction 8 KiB, plan ≤ 30 entries × 500 B, note/question 2 KiB, answer 4 KiB, result 8 KiB, rendered lead
input ≤ 64 KiB (results newest first, truncated with markers), step input ≤ 32 KiB, ≤ 30 steps, ≤ 40 lead turns, ≤ 3
concurrent steps per run. Global: ≤ 5 running orchestrations, ≤ 6 concurrent steps, ≤ 2 per agent; admitting, stopping,
paused-active and unknown attempts count. Storage reserve per run = (max steps + max lead turns) × (64 KiB + 8 KiB of receipts, transitions and associations) + 256 KiB
(kept for Stop and obligation records); a run does not start unless it fits in the remaining orchestration quota (200 MiB).

### Budget

Owner-set estimates per lead turn and per step. A reservation is taken once (step: at queueing, lead turn: at claim) and
transfers through admission; spend is read fresh per attempt. An attempt's spend is _settled_ only when it is terminated and
its session has no open run; until then it is _provisional_ and budgets use provisional + reservations. Unknown spend is
never zero: it pauses the run (`unknown_spend`) until the person accepts it or raises the limit. Auxiliary usage outside the
observed runs (summaries, titles) is not counted and the UI says so.

### Ownership and controls

The run's room and brief are owned by the orchestration. Ownership is `owned` while the run is `running|paused|stopping|
finishing`, `draining` once it is terminal but an owed Stop is unacknowledged or an attempt is `unknown` and not abandoned,
and `released` after that. Actions on owned or draining objects get `409 orchestration_owned` `{ orchestrationId, state,
action }` unless delegated:

| Action                                                                                                             | owned                                                                                                                                                                          | draining | released                |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- | ----------------------- |
| Post / edit / delete / retry / rewind a message in the room, room members / archive, summaries (rename is allowed) | 409                                                                                                                                                                            | 409      | allowed (ordinary room) |
| `rooms.post` (MCP) into the room                                                                                   | 409                                                                                                                                                                            | 409      | allowed                 |
| Stop a message run (`…/messages/:id/stop`)                                                                         | 409 (use Stop)                                                                                                                                                                 | 409      | n/a                     |
| Plan Start on the room                                                                                             | 409                                                                                                                                                                            | 409      | 409                     |
| Team pause / agent pause                                                                                           | independent holds: block admission, never cleared by run Resume                                                                                                                | same     | n/a                     |
| Team resume / agent resume                                                                                         | clears only its own holds; never lifts a run pause, fence or waiver                                                                                                            | same     | n/a                     |
| Retire / replace / pause the lead or a step agent                                                                  | admission checks the frozen incarnation: a changed lead pauses the run (`agent_unavailable`), a changed step agent blocks the step; every change adds a `remap` Needs-you item | same     | n/a                     |

Workflow runs (§15) are orchestrations with `planner = 'workflow'` and use this table unchanged for their room and brief
(same `409 orchestration_owned`, details also carry `planner: 'workflow'`). Their own actions:

| Action (§15)                                                                   | owned (`running`/`paused`/`stopping`/`finishing`)                        | draining                              | released                |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------ | ------------------------------------- | ----------------------- |
| Save a new version of a definition                                             | allowed (never changes a version a run uses)                             | allowed                               | allowed                 |
| Delete a definition                                                            | `409 workflow_used` if any run ever used a version                       | same                                  | same                    |
| Delete a definition with its runs (`delete-with-runs`)                         | `409 run_active`                                                         | `409 run_active`                      | allowed                 |
| Start a run / re-run (new run, same version)                                   | allowed (capacity counts every run that is not released)                 | allowed                               | allowed                 |
| Node-gate decision, assignment-gate decision                                   | allowed while the gate is `open`; else `409 not_open`                    | `409 not_open` (gates are withdrawn)  | `409 not_open`          |
| Retry an `unresolved` node                                                     | allowed with attempts left, else `409 not_retryable`                     | `409 not_open`                        | `409 not_open`          |
| Try again after `refusedLifetime` refused dispatches                           | allowed while the node waits for it, else `409 not_open`                 | `409 not_open`                        | `409 not_open`          |
| Remap (workflow form)                                                          | allowed while an agent differs; `409 stale_plan` if the payloads changed | `409 not_open`                        | `409 not_open`          |
| Pause / resume / limits / waiver / abandon / Stop (`/api/workflow-runs/:id/…`) | as §14 (Stop never waits on a stale revision)                            | Stop records owed Stops; others `409` | `409` (nothing to do)   |
| Workflow-room messages, brief controls, Start plan, `rooms.post`               | `409 orchestration_owned`                                                | `409 orchestration_owned`             | allowed (ordinary room) |

Brief status of an owned brief comes from the run (`running`/`paused` while the run is, `done` for `succeeded`, `failed`
otherwise), never from turns between lead attempts.

### Safety rules in short

Capability: hashed at rest, stored input holds a placeholder, inserted only into the payload sent to Hermes (in memory),
new generation on re-dispatch, expires when the attempt ends; `orc_…` is redacted wherever text is redacted and step inputs
are scanned for the prefix (a match blocks admission). The execution journal (`$XDG_STATE_HOME/score/execution-journal`,
outside `$SCORE_HOME`) records, before the effect, each admission, run handle, Stop fence and global fence change; on start
any entry missing from or newer than the database puts the global admission fence on and lists exactly those entries.
Restore `$SCORE_HOME` only with `scripts/score restore <backup>` (sets the fence and the untrusted-history marker); a restore
done any other way on the same host and boot cannot be detected. A Hermes admission is never replayed after `send_started`:
the attempt is `unknown`.

**Termination provenance (fix batch H).** `runs.terminal_source` is `runtime` (Hermes reported the terminal status; NULL
is a legacy runtime row) or `recovered` (Hermes forgot the run and Score rebuilt `completed` from a matching assistant
reply in the session history). A recovered run keeps showing its text in chat, but for orchestration attempts it is **not**
termination evidence: the attempt becomes `unknown` with `unknownReason: "recovered_text_only"`, the text is recorded in the
run history (not accepted as the step result), no successor is admitted and its obligations stay until real evidence or a
recorded abandonment.

Upgrade: migration 0049 backfills `terminal_source` (`recovered` for a terminal run with the recovery's gap row, `runtime` for
every other terminal run) and turns every `terminated` attempt whose run is `recovered` into `unknown` (`recovered_text_only`),
which fences its run; a result already accepted from it stays visible.

**Manual Pause (fix batch H).** A person's Pause is its own hold (`manual_paused_at`), independent of budget, unknown-spend,
deadline and agent conditions. Pause on a run already paused by a condition keeps that reason and adds the hold; a limits
decision clears only its own condition (the run then stays paused as `person` while the hold exists); Resume clears only the
hold (a budget / unknown-spend / deadline pause stays until its limits decision). The run runs only when neither remains. The
`pause` journal entry is verified against the hold, so a database that lost it is fenced.

**Journaled authorization changes (fix batch H).** Besides admissions and fences, the journal records every change to a
run's limits (`authorization` entry with the resulting budget, deadline and unknown-spend acceptance), every team and agent
pause hold and its lift (`hold`), and every remap (`remap`). At start the newest entry of each kind is compared with the
database: a database with a higher budget, a later or missing deadline, an acceptance the journal says was revoked, a
missing pause hold or a missing remap puts the global fence on and lists the entry, even when nothing was dispatched
afterwards. Compaction keeps only the newest entry per run, hold target and remapped agent.

### 7.5a review round (Codex pre-merge review) — behaviour changes

- **Deadline expiry is a fence-and-drain, not a pause:** when `deadlineAt` passes the run is stopped exactly like Stop (queued work `not_started: stopped`, Stop owed on every admitted attempt), ends `stopped` with `endReason: "deadline expired"` once every attempt is terminated or abandoned. There is no `deadline` pause any more.
- **Stop on a finished run** (`finished_with_unresolved`/`failed`/…) with attempts that are not confirmed ended records the owed Stop on each of them without changing the status or releasing capacity; `409` only when there is nothing to stop.
- **Capacity** counts finished runs while any of their attempts is `unknown` and not abandoned.
- **Lifting the global fence never makes work sendable:** every attempt the journal records as sent is `unknown` (with its journaled handle attached) before the fence lifts, and the send barrier refuses it again.
- **Capability hygiene:** any `orch.*` field (ids included) that contains something shaped like a capability (`orc_` + 8 or more id characters, whatever precedes it) is refused with `capability_in_text` and stored nowhere.
- **Commands** are refused as soon as the lead's run is terminal in Hermes' record, before the executor reconciles it.
- **Streamed replies** of orchestration attempts are cut at 8 KiB with a `[reply truncated]` marker.
- **Spend** is settled only when the run's session is known and every other run in it ended `completed`/`failed`; compression continuations in other sessions remain unverifiable and keep reservations until abandonment (open item for the adapter).

### v3.2 amendments (Codex review of design v3)

- **Journal tombstones:** compaction turns each reconciled admission, Stop/Cancel fence and Finish/Pause/waiver/abandon transition into a permanent tombstone (same sequence number); a compacted `witness`, `send_refused` or `send_closed` becomes a tombstone that keeps the attempt, run and last generation, so an attempt with a dispatched generation always has a journal record and keeps a `checkpoint` so numbering never goes back; the file is replaced crash-safely (write, fsync, rename, fsync directory). Startup checks the database against tombstones, so a database older than any of them is detected after compaction. `finish`, `pause`/`resume`, `waiver`, `abandon`, cancel fences and fence lifts are journaled.
- **`orch.assign { needsApproval: true }`** (lead-asks only; `not_lead_asks` otherwise) creates the gate in the assign call. `orch.requestApproval` on a step that already has an attempt → `already_admitted`.
- **Preflight `tool_readiness`** asks the adapter which MCP tools the lead's serving Hermes lists (`HermesPort.mcpTools`): all `orch.*` present → ok; any missing → `fail` with "Reload MCP"; not establishable → `unknown` with the same instruction. 3.7.8 (decision 139): an adapter without `mcpTools` (live) uses what Score's own MCP server last handed the lead on `tools/list` (`mcp_access.listed_tools`, cleared by a new or revoked key): all `orch.*` → ok, any missing → `fail`, never asked → `unknown` asking for a reload.
- Capability recovery: never sent → new generation (older ones revoked in the same transaction); handle known → observe, no POST; possibly sent without handle → `unknown`, fenced, no replay.
- Watch scoping to an attempt's session remains not done in 7.5a.

## 15. Workflows (PLAN 7.1a; schemas in `packages/contract/src/workflows.ts`; design docs/briefs/7.1-workflow-builder.md v8 – v8.3)

A **workflow definition** is a fixed graph of agent steps, human gates, branches, joins and ends. A **workflow run** is an
orchestration (§14) whose planner is that graph instead of a lead model: `orchestrations.planner = 'workflow'`. There are no
lead attempts, no capabilities and no MCP calls. Everything below the planner (admission authority, typed dispatch, journal,
fences, Stop / Finish barriers, owed stops, abandonment, budgets and reservations, deadlines, capacity, storage reserve,
termination evidence, ownership of the run's room and brief) is §14 unchanged. A run's `id` is its orchestration id.

Differences a client must know:

- Workflow runs are **not** listed by `GET /api/orchestrations` and not announced as `orchestration.upserted`; they have
  `GET /api/workflow-runs` and `workflow.run.upserted`. The §14 run routes answer `404 not_found` for a workflow run id; use
  the `/api/workflow-runs/:id/…` routes below. `orchestration.fence.updated` and the global fence are shared.
- Every browser mutation here is **H** (paired session) and carries `orchestrationRevision` = the run's `revision` the page
  showed (stale → `409 conflict`, `details.currentRevision`). Decisions that name a node or gate also carry that object's
  revision (`expectedNodeRevision`, gate `expectedRevision`). Stop ignores a stale revision, as in §14.
- Time is ISO-8601; money USD; unknown spend is `null`, never zero.

### Definitions

`WorkflowDefinition { name, description?, inputs[], nodes[], edges[], layout? }`, ≤ 30 nodes, ≤ 100 edges, ≤ 10 inputs (name, label,
`required`, `maxChars` ≤ 4 KiB), ≤ 256 KiB in total, agent `instruction` template ≤ 32 KiB UTF-8, gate `question` ≤ 2 KiB.
Node ids are `[a-z][a-z0-9_-]{0,31}`.

| Node     | Fields                                                                                | Ports (`edge.port`)                      |
| -------- | ------------------------------------------------------------------------------------- | ---------------------------------------- |
| `agent`  | `agentId`, `instruction`, `retries` 0–2, `estimateUsd?`, `onFailure: route\|fail_run` | `ok`, `failed`                           |
| `gate`   | `question`, `onReject: route\|stop_run`                                               | `ok` (approved), `rejected`              |
| `branch` | `subject` (an agent node), `rules[] ≤ 8` (`id`, `when`)                               | each rule `id`, and `default` (required) |
| `join`   | `mode: 'all'` (no first-joins)                                                        | `ok`                                     |
| `end`    | —                                                                                     | none                                     |

Branch conditions are fixed: `verdict` is `passed|changes_requested`, `outcome` is `succeeded|failed`, `output_contains`
matches the **stored sanitized output** case-insensitively (the editor says so; it is advisory and never a gate). Templates
are plain substitution: `{{inputs.<name>}}`, `{{nodes.<id>.output}}`, `{{nodes.<id>.verdict}}`, each with an optional
`|default:"…"`. DAG only; several edges may leave one port (fan-out, one token per target). Per-node deadlines do not exist
(run deadline only). Versions are immutable once saved; editing saves a new version. Node `agentId`s are local ids.

**Layout (PLAN 7.1c).** `layout?: { nodes: { [nodeId]: { x, y } } }` records where the editor drew each node (top-left
corner in canvas pixels, finite, within ±100 000, ≤ 30 entries). It is optional and may be partial: a node without a position
is placed automatically, and a definition without `layout` opens auto-arranged. It is presentation only: it never affects
graph validation, the planner or a run's behaviour. It **is** part of the stored definition, so it is covered by the version
`hash` and `bytes`; saving a layout change creates a new version like any other edit, and a run freezes the version with its
layout (the run view draws the nodes where the editor put them). A position for an id that is not a node is the validation
error `layout_unknown_node` (`nodeId` = that id). Export includes `layout` unchanged (numbers only; nothing to scrub).

**Validation** is one function used by the editor, save and start. Issues are `{ code, severity, nodeId, edgeId, field,
message }`; only `error`s block. Codes: limits (`too_many_nodes`, `too_many_edges`, `definition_too_large`,
`steps_over_limit` = Σ nodes × (retries + 1) > 30), structure (`duplicate_node_id`, `duplicate_edge_id`, `duplicate_edge`,
`duplicate_input`, `unknown_node`, `bad_port`, `no_root`, `bad_root_kind` (roots must be `agent` or `gate`), `cycle`,
`unreachable_node`, `no_end`, `end_has_outgoing`), failure routing (`unrouted_failure` = `onFailure: route` without a
`failed` edge, `unrouted_rejection`, `failure_edge_with_fail_run`, `port_unconnected`), branches (`branch_no_default`,
`branch_duplicate_rule`, `branch_subject_invalid` = not an agent ancestor, `branch_condition_unusable`), joins
(`join_needs_inputs`, `join_deadlock` = inputs from mutually exclusive branches without a `default` path), templates
(`template_syntax`, `template_unknown_input`, `template_unknown_node`, `template_self_reference`,
`template_forward_reference`, `template_not_ancestor`, `template_needs_default` = a conditional ancestor needs a default,
`template_field_unavailable`), `agent_missing` and `layout_unknown_node`.

**Runtime validation (PLAN 7.7c).** Validate, save, new versions, preflight and start all call one function,
`validateWorkflowAgents(definition, team, facts)`, next to the graph rules. It adds three codes, each with the `nodeId` of the
step and `field: 'agentId'`: `coding_agent_unsupported` (the step's agent is not a Hermes, Claude Code or Codex
agent, or no coding runtime is wired), `coding_permission_full` (a Claude Code or Codex agent with `full`
access; steps need `read-only` or `workspace-write`) and `coding_workers_need_units` (the host doesn’t run coding turns as
supervised units). Graph `gate` nodes have no agent and are never checked. These issues depend on the team and the host, never
on the definition alone: they are **not** part of a definition, its stored `hash` or its export validation, and readiness of
a CLI (installed, version, policy) is checked only at preflight and start. A workflow with no coding step node gets no coding
fields anywhere (no policies, no `codingSteps`, no reach acknowledgement, no coding storage).

- **S** `GET /api/workflows` → `WorkflowList` (summaries + retained-inventory counts).
- **S** `GET /api/workflows/:id` → `WorkflowDetail` (version list + latest). `GET /api/workflows/:id/versions/:version` →
  `WorkflowVersion`.
- `POST /api/workflows/validate` `WorkflowValidate` → `ValidationResult` (stores nothing, no pairing needed).
- **H** `POST /api/workflows` `WorkflowCreate` → `201 WorkflowVersion` (version 1). **H** `POST /api/workflows/:id/versions`
  `WorkflowVersionCreate { baseVersion, definition }` → `201 WorkflowVersion`; `baseVersion` must be the latest (`409
conflict`, `details.latestVersion`). An invalid definition → `422 invalid_definition` `{ result: ValidationResult }`; limits
  (200 definitions, 20 versions each) → `409 quota_exhausted`. The runtime issues above make a save `422 invalid_definition`
  too (and `POST /api/workflow-runs` answers the same with the current issues, e.g. when the host lost its units after the
  version was saved).
- **H** `DELETE /api/workflows/:id` → `204`; `409 workflow_used` when any run ever used a version.
- **Archive (3.8.0, decision 142).** `WorkflowSummary.archivedAt` (`string | null`; migration 0097). `GET /api/workflows` still
  returns every recipe, archived ones flagged: the web hides them by default and does not offer them in Start a job, while
  a past run still names its recipe and opens. **H** `POST /api/workflows/:id/archive` and `…/unarchive` → `WorkflowSummary`
  (`404` unknown; archiving twice keeps the first time). Not streamed: the web refetches the list after the call.
- **H** `POST /api/workflows/:id/delete-with-runs` `{ confirm }` → `{ deletedRuns }`. `confirm` must equal the recipe's name
  (`400 bad_request`); `409 run_active` ("A run of this recipe is still going. Stop it first.") while any run is not
  finished; `404` unknown. In one transaction every run's room is deleted as `DELETE /api/rooms/:roomId` does (its records
  and the team-room job that started it go; the stream gets each `room.deleted`), then the versions and the definition.
- `POST /api/workflows/:id/versions/:version/export` `WorkflowExportRequest` → `WorkflowExport` (format
  `score.workflow/1`): every free-text field passes `redact()`, `changes` lists every difference, `removePaths` drops fields
  the person removed, the result is revalidated, agents travel as `{ name, role }` descriptors, never as ids. It is described
  as "scrubbed", not "guaranteed secret-free". There is no import in 7.1.

### Runs

- `GET /api/workflow-runs/preflight?workflowId=&version=` → `WorkflowPreflight`: checks (`definition`, `agents` ready,
  `mapping`, `global_fence`, `journal`, `capacity`, `quota`), `issues` (the graph and runtime issues Validate returns for the
  stored definition), the agents the definition uses with their **current incarnations**, both gate-policy notes,
  `ORCH_ACKNOWLEDGEMENT_TEXT`, the spend note and the true maximum step count.
- **H** `POST /api/workflow-runs` `WorkflowRunCreate` → `201 WorkflowRunCreated` (`Idempotency-Key` honoured). The server
  re-runs the preflight; failing check → `409 preflight_failed` `{ checks }`; `429 capacity`; `409 quota_exhausted`; `409
fenced`; `agentMap` must name exactly the incarnations the page showed (else `409 conflict`); inputs must fit the
  definition (`422 invalid_inputs`). Gate policy: `gates-only` (default; only gate nodes stop for the person) or
  `every-step` (each agent node also gets §14's assignment gate). It creates the run's room and brief (owner: orchestration)
  and freezes definition, inputs and mapping.
- **S** `GET /api/workflow-runs` → `WorkflowRunList`. **S** `GET /api/workflow-runs/:id` → `WorkflowRunSnapshot`
  (`asOfSeq` read in the same transaction). `GET /api/workflow-runs/:id/events` → `WorkflowRunEvents`: §14's causal event
  history plus `node_state`, `token`, `planner` and `graph_end` events, a `nodeId` on each and, on `token` events, the `edgeId` the token travelled (additive, 7.1b), derived on read.
- Stream: `workflow.run.upserted` (`WorkflowRunSummary`) after every change; refetch the snapshot for detail.
- Controls (**H**; bodies and semantics are §14's): `POST /api/workflow-runs/:id/{pause,resume,stop}` `RunControl`,
  `…/limits` `LimitsDecision`, `…/waiver` `WaiverDecision`, `…/abandon` `AbandonDecision` → the new `WorkflowRunSummary`.
- **Node gate** `POST /api/workflow-runs/:id/gates/:gateId/decision` `GateDecision` (§14's body). Applies to node gates and,
  under `every-step`, to assignment gates. A node gate is a **local graph node**: it never queues or rejects an executor
  assignment. Approve → `ok` token; reject → `rejected` token when the edge exists, else the run stops (Stop semantics). The
  decision is one transaction: gate status, token, node transition and journal entry.
- **Retry** `POST /api/workflow-runs/:id/nodes/:nodeId/retry` `WorkflowRetryDecision` → `WorkflowRunSummary`. Only for an
  `unresolved` node (its attempt was administratively abandoned) with logical attempts left; creates the next attempt as a
  `replaces` lineage step. `409 not_retryable` otherwise.
- **Try again** `POST /api/workflow-runs/:id/nodes/:nodeId/try-again` `WorkflowTryAgainDecision`: continues a node that
  stopped at `refusedLifetime` (20) refused dispatch generations (`needsYou.refusal_limit`). The alternative is Stop.
- **Remap** `POST /api/workflow-runs/:id/remap` `WorkflowRemapDecision`: §14's agent-level decision plus `plan`, the exact
  `{ nodeId, payloadHash }` list the Remap card showed. A different current plan → `409 stale_plan`.

### Coding agents in workflows (PLAN 7.7c; design docs/briefs/7.7c-coding-workflows.md v3)

Claude Code and Codex agents may be the agent of a **step node** (permission `read-only` or `workspace-write`, never `full`; on
hosts that run coding turns as supervised units). A workflow run is an orchestration, so everything §14 says about coding
workers (frozen worker policy and policy id, consent by policy id, per-generation identities, release authorised by the
executor's one admission function, the coding step limit counted from the launch journal, unknown cost per source,
`result_text`) applies to its coding steps unchanged. This section lists what is workflow-specific.

- **Preflight** `workers[]` has one entry per **distinct coding agent** among the step nodes, in §14's shape
  (`{ agentId, runtime, readiness, detail, policyId, reach, reachBeyondWorkspace }`); a workflow with Hermes agents only has
  `workers: []` and no `defaults.codingSteps`. A worker that isn't `ready` also fails the `agents` check with the reason.
  `defaults.codingSteps` is the number of coding step nodes × (1 + their retries), at least 1, at most 100.
- **Start** (`WorkflowRunCreate`) gains four fields, all omitted for a workflow without coding step nodes (sending any of them
  → `400 bad_request`): `codingPolicies: { [agentId]: policyId }` (the id the person saw for each coding agent; a missing one →
  `400`, a different current one → `409 policy_changed`), `acknowledgeCodingReach: { policyIds }` (up to **30** ids, one per
  distinct coding agent, where an orchestration's own acknowledgement keeps its 8; required for every agent whose
  `reachBeyondWorkspace` is true, else `409 reach_not_acknowledged`), `acceptUnknownCost?: Source[]` and `codingSteps?` (1–100).
  A **rerun** is an ordinary start: it asks again, and nothing carries over from the earlier run.
- **Unknown cost.** `unknownSpend: 'continue'` accepts every source; `'pause'` plus `acceptUnknownCost` accepts those sources.
  Both are journaled with the admission. Later changes go through the limits decision (`codingSteps`, scoped
  `acceptUnknownCost` add/remove), as in §14.
- **Storage.** A workflow's coding item reserves `WORKFLOW_CODING_ITEM_BYTES` = §14's coding item + the `wf_results` output
  (32 KiB) + the node's output (32 KiB) + the verdict record (2 KiB) + `renewals_max` (3) × 20 generations × 2 KiB. The coding
  partition (`codingSteps` items, at most one per step the run can create) is set when the run is created and is part of its
  reserve; ordinary observations can't spend it.

- **The `coding` block** (`WorkflowRunSummary.coding`, so also the detail; absent for a workflow without coding agents) is the
  run's **effective, current** authorisation, never a snapshot of the start request: `{ workers[] (agentId, runtime, policyId,
reach, reachBeyondWorkspace), codingSteps, used, acceptedUnknownCost, unknownSpend }`. `used` is the launches that may have
  executed (the limit itself is judged on the coding journal); `unknownSpend` is `continue` once unknown spend is accepted (at
  the start or by a limits decision) and `pause` otherwise. `WorkflowRunDetail.unknownSpend` reports the same effective value.
  The shared decision cards take this block as their explicit input.
- **Limits decision** `POST /api/workflow-runs/:id/limits` `LimitsDecision` accepts `codingSteps` and the scoped
  `acceptUnknownCost: { add?, remove? }` exactly as §14 does (journaled as the full resulting authorisation and verified after
  a restore; raising the limit lets steps blocked `coding_limit` go on). A higher limit grows the coding partition by the
  **workflow** item size. A workflow without coding agents answers `400 bad_request` to either field.

- **Results and verdicts of coding steps.** The verdict is read from the **raw eligible reply** (the CLI's own validated final
  answer, whole), in the transaction that records the run's end: before any storage cut (the 32 KiB `result_text`), display
  fallback or Score annotation, never from a prefix. Parsing is §15's (exactly one `score-verdict` block). A reply over 256 KiB
  (`WORKFLOW_LIMITS.verdictInputBytes`; the drivers don't keep a longer one) fails the node with the reason `answer too long to
read a verdict`; no eligible reply, no result row, and the node fails `no final answer`. The row is keyed by `(attempt,
generation)`: a late result of an earlier generation never replaces the current one, and late proof, `interrupted` or
  `unknown` never give a verdict. The row and the node's own copy of the output are charged to the coding partition.

- **Quota guard (PLAN 8.6, "Quota guard" in §14).** `WorkflowRunCreate.quotaFloorPercent?` (0–50) overrides each coding agent's own floor
  for the run (`POST …/limits` takes it too). A coding step whose agent is below its floor when the step would start stays `queued`
  with its node `running`, shows `waitingFor: 'quota_low'` and lists `quota_low { nodeId, agentId, window, leftPercent, resetsAt }`
  in `needsYou`. `POST /api/workflow-runs/:id/nodes/:nodeId/quota` `{ answer: 'use_anyway'|'wait'|'stop', orchestrationRevision }`
  answers it (`use_anyway` once for this step; `wait` goes on by itself after the reset; `stop` stops the run). Steps already
  running are never interrupted; a missing or expired reading never holds a step.
- **A blocked coding node keeps its step.** When a coding step is blocked for a decision (`agent_changed`, `coding_limit`, or
  held back 20 times) its attempt is **suspended** (holds no slot, keeps its reservation) and the node stays `running` with
  `waitingFor` `coding_settings | coding_limit | held_back`; the planner never clears the node's step or assigns a replacement.
  Only the matching decision (new settings, a higher `codingSteps`, Try again) admits that attempt again, so `attemptsUsed`
  doesn't change. `needsYou` lists `coding_limit { used, limit }` once for the run while any step waits for it. Other blocked
  dispositions (`agent_unavailable`, a remap) keep the planner's behaviour from §15 "Mapping".

- **A parked coding step says why.** A queued coding step that admission parks because the run's room for unsent coding
  inputs is used up (`codingUnsentSlots` taken, or the partition has no bytes left for its input) shows `waitingFor:
'coding_room'`. It is computed in the views, never stored; the step stays `queued` and goes on when an attempt is sent or
  settled, or the person raises the coding step limit. The web shows it for `ready` and `running` nodes. No new action.

- **Assignment gates** (`every-step`) of a coding step carry the agent's `policyId` in their payload; admission and release
  require the gate's id to equal the step's stored policy, and an approval for an old id never covers a new one. A graph
  `gate` node has no agent and no policy binding.
- **Use the new settings** `POST /api/workflow-runs/:id/nodes/:nodeId/policy-remap`
  `WorkflowPolicyRemapDecision { policyId, acknowledgeCodingReach?, expectedNodeRevision, orchestrationRevision }` →
  `WorkflowRunSummary`: for a coding node whose agent's settings changed (`needsYou.coding_agent_changed { nodeId, agentId,
newPolicyId, reach }`; `newPolicyId` is the id the stored policy has now when Score can tell without asking the CLI again,
  else `null` — the card asks preflight). The node's agent is unchanged; the step's one suspended attempt takes the agent's
  current policy through §14's per-step remap: `policyId` must equal the agent's current policy and differ from the step's
  (`409 policy_changed`), the agent must be ready, a reach beyond the workspace needs `acknowledgeCodingReach` naming
  `policyId` (`409 reach_not_acknowledged`), a stale node or run revision is `409 conflict`. Journaled (`policy_remap`) and
  verified after a restore. Under `every-step` the old approval is withdrawn and a fresh gate naming the new id needs
  approving; otherwise the attempt is admitted again at once. Switching a node between a Hermes and a coding agent is not
  offered.

- **Remap of a coding agent** (`POST /api/workflow-runs/:id/remap`, same agent id, a new version) also carries `policyId` and
  `acknowledgeCodingReach?`, judged as at the start: the agent must be ready, `policyId` must be its current policy (`409
policy_changed`) and a reach beyond the workspace needs the acknowledgement (`409 reach_not_acknowledged`). It closes **every**
  affected provably unsent attempt of the node — a suspended, blocked one included (its step is retired `remapped` and its
  reservation released) — and re-creates the work under the new version; possibly executed attempts keep their obligations.
  The remap card reads the agent's current policy and readiness from the workflow preflight.

- **Try again for a coding node is a dispatch renewal.** A coding dispatch that Score held back 20 times (generation cap, or 20
  readiness refusals) is never refused and replaced: its attempt is suspended, the step is blocked `held_back`, the node stays
  `running` (`waitingFor: 'held_back'`) and `needsYou` lists `coding_held_back { nodeId }`. `POST …/nodes/:nodeId/try-again`
  then **renews** it, separately from execution retries (it doesn't spend `attempts_max`; a zero-retry node can renew): in one
  transaction it retires the proven-unsent predecessor (every launch revoked or never requested), creates a fresh attempt on the
  same step (a new id with its own generations), transfers the reservation and keeps the step's approved gate and policy
  binding; admission then takes it up through the normal rules. Bounded per node by `WORKFLOW_LIMITS.maxRenewalsPerNode` (3,
  `NodeView.renewals` counts them); when the last renewed attempt is held back again the node fails `kept being held back`
  and no further item is offered. Hermes nodes keep §15's Try again unchanged.

- **Every coding closure cause has a node transition.** `stop`, `cancel` and `deadline` keep the run's terminal behaviour (the
  node ends `cancelled` with the run); holds (`paused`, `frozen`, `hold`, `fenced`, `restart`, `budget`, `unknown_cost`,
  `deadline_changed`) keep the node `running` while the same attempt is admitted again; `agent_changed`, `coding_limit` and the
  generation cap block with the node's step kept (above); readiness causes follow the refusal flow. **`inputs_withdrawn`** (what
  the step was going to read was withdrawn while it was queued or arming) makes the node `unresolved` with
  `needsYou.node_inputs_withdrawn { nodeId }` — re-run the upstream step, then Retry this one. Nothing of the step ran, so the
  try it used is given back (`attemptsUsed` goes down by one) and Retry is possible even for a node with no retries.

### Graph semantics

**Planner principal.** Server-only (no capability, no MCP). Its commands (`assign`, `cancel`, `finish`) use the run-scoped
identity `wf:<run>:<node>:<attempt>:<verb>:<generation>` (`plannerCommandId`), stored in `wf_commands` with tool, payload
hash, receipt and outcome. Node→step mapping, token transitions and the receipt commit **atomically**; a crash before or
after a pass re-derives the same commands and a stored identity returns its receipt. Passes run only on wake causes; commands
per pass ≤ node count. **Waiting is not failing:** admission conditions that can change (budget, unknown spend, reservations,
capacity, agent capacity, fences, holds, quota, Hermes availability, deadline not yet passed) never store a refusal: the node
stays `ready` with `waitingFor` and is re-evaluated on the next wake cause with a **new generation**. Only permanent
refusals (validation, mapping mismatch with no remap possible, payload too large, limits that cannot change) fail the node,
with a recorded reason.

**Readiness is the graph's, not the executor's.** The executor's `after` is not used. An agent node is handed to the
executor, as a step with no `after`, only once its tokens say it is ready (routed failures, skips, joins and rejected-gate
routes resolved). The inputs it consumed — including routed failures and template defaults — are frozen in `wf_consumed`
(consumer attempt → producer attempt + output revision) in the same transaction.

| Node   | Ready when                     | Succeeds →                                                    | Fails →                                                         | Cancelled / skipped →             |
| ------ | ------------------------------ | ------------------------------------------------------------- | --------------------------------------------------------------- | --------------------------------- |
| agent  | all inputs resolved, ≥ 1 token | `ok` token                                                    | `failed` token if the edge exists (`route`), else the run fails | `skip` on every out edge          |
| gate   | same                           | approve → `ok`                                                | reject → `rejected` token, else the run stops                   | `skip`                            |
| branch | same                           | one `branch` token on the first matching rule, else `default` | —                                                               | `skip`                            |
| join   | every input resolved           | token if ≥ 1 input token and no unrouted failure              | —                                                               | `skip` if every input was skipped |
| end    | any token                      | records an end token only                                     | —                                                               | —                                 |

Token kinds: `ok | failed | rejected | skip | branch`. Roots (no incoming edge) each get one token at start (edge id `start:<node>`, produced by `__start`).

**Finish is strict.** Reaching an `end` records its token; the planner issues Finish only when the graph is terminal: no node
in `waiting|ready|gate_open|running|unresolved`, no queued or admitted step, no planner command without a receipt, and every
produced token consumed or at an `end`. A pending gate on another branch therefore always blocks Finish. **Two outcomes:**
the run's `status` is the executor's (`succeeded`, `finished_with_unresolved`, `failed`, `stopped`); `graphOutcome` is
`reached_end | failed | stopped` (`null` while running). A reached end with a node that failed unrouted is `failed`.
Abandon → Retry → B succeeds → end gives `status: finished_with_unresolved`, `graphOutcome: reached_end`, and
`outcomeNote` says so ("Graph reached the end — 1 abandoned attempt not confirmed ended"); summaries, the brief, history and
the UI show both.

**Retries and abandonment.** Logical attempts per node = `retries + 1` (≤ 3), counted across replacement lineage. A failed
attempt with attempts left becomes a new executor step that `replaces` the old one (new session `orc-<run>-<step>-<n>`).
Abandonment is administrative: it never produces a `failed` token; the node becomes `unresolved` and offers **Retry** (paired,
attempts left only) or Stop. A late result of an abandoned attempt is recorded and never consumed.

**Results and verdicts.** The verdict is parsed from the complete sanitized final reply **before** truncation, only for
attempts the runtime terminated: exactly one fenced `score-verdict` block with `{"verdict":"passed"|"changes_requested",
"reason":"…"}`; none, several or malformed → no verdict (branch rules on verdict take `default`). Stored: verdict, reason ≤
500 chars, `source: 'runtime'`, `outputTruncated`; output ≤ 32 KiB. Recovered or incomplete observation → no verdict and no
success (fix batch H/I). **Result eligibility:** an attempt that consumed another's result is checked through `wf_consumed`
when created and again at send; a consumed result that was withdrawn or whose revision moved retires every provably unsent
consumer (`input_withdrawn`) and withdraws its approvals.

**Payload bound.** The final dispatched text (wrappers, quoting, consumed results) is rendered and validated (≤ 32 KiB UTF-8)
**before** the assignment is frozen and its gate shown; rendering never clips. Oversized → the node fails at readiness with
the reason (`payload_too_large`). The gate shows the exact text and the dispatched payload's hash equals the approved hash.
The internal workflow assignment accepts 32 KiB; the MCP `orch.assign` keeps 8 KiB.

**Mapping.** Definitions reference local agent ids. A run freezes the incarnation of every agent it uses (and the executor's
`orc_agent_map`). Assignment and send re-check against the frozen map; a changed agent blocks only its nodes
(`waitingFor: 'remap'`) and `needsYou` lists a `remap` item with its `plan`. A remap decision moves every affected step to
`remapping`: provably unsent steps (no `send_started` in the database or the journal) are retired with disposition `remapped`
and re-created for the new incarnation (old gate withdrawn; under `every-step` the new frozen payload needs its own approval,
under `gates-only` the remap decision is that approval); possibly sent work keeps its attempt and obligations, the remap
applies to later work. Re-creations use no logical retry but count against `maxSteps`; ≤ 2 remaps per node. Runs from before
the migration get their mapping backfilled from their attempts' recorded incarnations (journaled).

**Dispatch generations (v8.2 / v8.3).** Every send of an attempt has a generation `g` (1, 2, …): `send_started(attempt, g)` is
journaled before the adapter call. A proven refusal (`not_dispatched`) journals `send_refused(attempt, g)` in the transaction
that returns the attempt to `created`; any other outcome keeps it sent/unknown. The send barrier and restore verification treat
an attempt as sent iff its latest generation has `send_started` without `send_refused`. After 5 consecutive refused
generations the node waits `hermes_unavailable` and retries on the next `admission_revision` change caused by agent readiness
or every 10 minutes; a successful send resets the count. The journal keeps, per attempt, a **witness** `{attempt,
lastGeneration, lastState, refusedCount}`; compaction folds older generations into it (crash-safe, keeping the latest
generation, its state and the monotonic sequence). After **20** refused generations an attempt stops retrying on its own:
workflow nodes show `needsYou.refusal_limit` ("Hermes has refused this step 20 times — Try again / Stop the run"; paired,
revision-bound, journaled); in orchestrations the step fails with disposition `hermes_refused` and the lead decides.

**Durable wakes.** A global `admission_revision` (`orc_global`) increments in the same transaction as every change that can
make waiting work admissible (limits raised, Resume of run/agent/team, fence lift, waiver, capacity or quota released by any
run, agent readiness). Each run with waiting work records the revision it last evaluated; the executor re-evaluates runs whose
revision is behind, also at startup. A `ready` + waiting node is a wake source, so a workflow never pauses `no_wake_source`
while it has waiting nodes.

**Spend (honest).** The adapter reports evidence per attempt `{ attributed, lineageComplete, fresh, costScope }`. Live Hermes
cannot prove `lineageComplete` and reports tokens, usually not dollars, so its spend is **never settled**: provisional,
reservations held until the run ends, and `spend.note` says "spend not settled — Hermes doesn't report complete costs".
Unknown-spend acceptance is a risk decision, never evidence. The fake adapter can report full evidence.

**Storage.** The per-run charge covers orchestration and workflow rows, receipts, owned intents, the run room's messages and
`message_runs`, its attempts' `runs`/tool rows and control history (see `StorageInventory`); retained definition versions are
charged globally (≤ 200 × 20 × 256 KiB). Control history is ≤ 200 records per run (older ones fold into counters; journaled
transitions stay); 64 KiB per run is protected for Stop and obligation evidence. Charges are released only when every
associated row is deleted (pruning deletes them together; a tombstone stays). Watch and media keep their global retention
and are not charged per run.

**Watch.** Per-attempt filtering is not part of 7.1: a node's Watch link opens the agent's Watch at the attempt's time window,
labelled "agent-wide: may include other work".

**Implementation notes (7.1a).** Observed tool and thinking rows of a run's attempts are charged to its allowance at the writer and dropped when it is used up; the inventory lists them (`tool_rows`, `thinking`). A version's `used` flag is permanent (it survives pruning of its runs). The readiness evidence of a step (the producers whose results made its node ready) is recorded in `consumed` even when the text does not use it. A consumed entry of kind `default` for a producer that never ran (skipped) has `producerAttempt: 0`. A re-created step (retry, remap) is gated again under `every-step`. The remap re-creation
shares the logical attempt number with the step it replaces; its command identity differs by planner generation, which the
remap decision increments. The validation codes `join_deadlock` and `agent_missing` are reserved: with `skip` tokens an `all`
join always resolves, and an empty `agentId` cannot pass the schema. The 20-refusal limit, the five-in-a-row wait and the
ten-minute timer are the same for orchestration step attempts (the executor owns them); only their end differs (see above).

### Fake mode

`SCORE_MODE=fake` runs workflows against the fake adapter with the same executor. Markers in a step's text script the agent:
`[fake:hold]` (stays running until stopped or ended), `[fake:fail]` (the run ends `failed`), `[fake:verdict:passed]` /
`[fake:verdict:changes_requested]` (reply with a `score-verdict` block) and `[fake:refuse:N]` (the first N dispatches are
refused as proven unsent) and `[fake:lose:N]` (added in 7.1b: the first N runs of the node are reported cancelled, which is not
termination evidence, so the attempt is "not confirmed ended" and the abandon → Retry path can be exercised). The fake adapter reports complete spend evidence, so its runs settle. E2E specs never use a live
Hermes or tokens.

## 16. Themes (PLAN 9; schemas in `packages/contract/src/themes.ts`; design docs/briefs/9-themes.md, decision 90)

A theme is a declarative package: `theme.json` (`ThemeManifest`, format `1`), an optional `style.css`, `assets/`
(woff2 fonts, png/jpg/webp/avif images) and up to two licence texts at the root, `LICENSE` and `OFL.txt` (UTF-8 plain
text, each at most 64 KB; any other root file is refused). Licence files are stored with the theme, returned by
`export` and kept when an export is imported again; the built-in themes that ship a font carry its `OFL.txt`. No theme code runs. Built-in ids `score` (the default look, which has no manifest content) and
`paper`, `night`, `dense` (C4: the 8.3 packs, now real packages too; the browser still wears them through its own CSS
packs, and a test keeps the two in step), `harbour`, `ledger`, `studio` (9.5): the packages are shipped with the server, so
their detail carries a manifest, CSS (when the package has any) and assets, and `export` returns a zip that can be edited
and imported under a new id. Themes installed before 9.5 under
one of these three ids are renamed at the first start (migration 0075 and a startup step) to `<id>-mine`, then
`<id>-mine-2` and so on, with their assets; the shared look follows if it pointed at the old id. The id chosen for such a
move, and every replace of a theme's asset folder, is written down (`theme_swaps`, migration 0076) before any file moves
and erased in the transaction that commits the row. After a failed or interrupted replace the previous folder is back
(at once, or at the next start); an interrupted move is finished with the recorded id, never one guessed from which
folders exist; a folder that already exists is never a free id. While a theme id has such a note that recovery could
not settle (it is retried before every write of the id), the id is **not written**: replace (`POST /api/themes/import`),
custom save (`PUT /api/themes/:id`) and delete answer `409 theme_recovering` (`details.id`) with a plain message, and the
startup id move skips the row, until recovery succeeds. **Package reads are refused the same way** (third gate): while such
a note stands, `GET /api/themes/:id`, `…/assets/*` and `…/export` of that id answer `409 theme_recovering`
(`details.id`) instead of mixing the row's CSS and etag with another version's asset bytes; every read first retries
recovery, so the answer turns back into `200` as soon as the note is settled. `GET /api/themes` stays available (its
summaries come from the row alone), built-ins and other ids are unaffected, and a start that cannot settle a note logs
it and still serves the other themes.

- `GET /api/themes` → `ThemeList` (`items`, the shared `active` theme and colour `mode`, and `resetGeneration`: a
  non-negative integer, `0` until the first host reset). `scripts/score look reset` sets the shared look to Score /
  system **and increments `resetGeneration`** (setting `look.resetGeneration` in `meta`, no migration). A browser keeps the
  generation it last saw next to its device override and boot cache; when the server's number differs it drops that
  override and cache (so the shared Score look shows) **and its own light/dark choice (`score.theme`)**, in memory as
  well as in storage (so the shared colour mode the host reset to applies), then stores the new number. A server without
  the field counts as `0`.
- `GET /api/themes/:id` → `ThemeDetail` (manifest, stored CSS, asset paths, `licenseFiles` (the names of the package's licence files, J1), `etag`). `404 not_found`. The `etag` covers the
  whole package: manifest, CSS, licence files and, through a persisted write counter (migration 0076) that every write
  of the theme takes, every asset's bytes. A change to any of them, an identical re-import included, gives a new etag,
  and so does deleting and re-creating the theme.
- **Revision-bound files (J1, fourth-gate finding 2; 1.8.1).** The package `etag` above is the package's **revision**.
  A file URL names the revision its client holds: `/api/themes/:id/assets/<fonts|img>/<file>?rev=<etag>`
  (`themeAssetUrl` in `packages/contract/src/themes.ts` builds it; the engine, the sanitiser and the Customizer all use
  that one function: the page rewrites a theme's `asset:` references itself when it applies the CSS from `GET
  /api/themes/:id`). The server **enforces** it: a request whose `rev` is not the
  theme's current etag is `409 etag_mismatch` (`details.etag` = the current etag), never the newer bytes, so an editor
  holding an old manifest, stylesheet or etag can't read a later replacement's file at the same path, and a copy can't
  pair one version's manifest and CSS with another's files. Built-in themes are constants, so their etag is fixed for a
  server build; their URLs carry it like any other. The check runs after `404` for an unknown theme and `409 theme_recovering`, and
  **before** the file is looked up, in the same synchronous step as its read: an old revision whose file the newer
  version removed is `409 etag_mismatch` (it is stale), not `404`.
- (3.15.2) The separate `GET /api/themes/:id/style.css` route was removed: nothing called it; the page reads the CSS from
  the theme's detail and rewrites its `asset:` references with `themeAssetUrl`.
- `GET /api/themes/:id/assets/<fonts|img>/<file>?rev=<etag>` → the file with its exact type, `nosniff`,
  `cache-control: private`. **`rev` is required** (nothing depends on unversioned asset URLs): without it, or with
  characters outside `[A-Za-z0-9_-]` (1–128), `400 bad_request`; a well-formed one that is not current is `409 etag_mismatch` as above. A page that kept a cached look from before 1.8.1 (URLs without
  `rev`) shows the theme's fallback fonts and pictures until the theme is loaded again, which rewrites the cache.
  `404` for an id with no theme row (a folder left on disk is not a theme), and for any path with a symlink on any step
  of it, folders included (K2 X4); detail, serving and export all read through one reader that applies that rule.
- `PUT /api/themes/:id` `ThemeSave` → `ThemeDetail`: creates or updates a **custom** theme (`manifest.id` must equal `:id`);
  `409 etag_mismatch`; `409 builtin_theme` for built-in or imported ids (save a copy under a new id instead);
  **files (C4 #2).** `ThemeSave` may also carry `assets` (`{ "<fonts|img>/<file>": "<base64>" }`, files to add or
  replace), `keep` (an array of the paths of files the theme already has) and `licenses` (`{ "LICENSE"?: text,
"OFL.txt"?: text }`). A save with none of the three leaves the theme's files exactly as they are (the behaviour before
  C4). A save with any of them stores the files the theme ends up with: the paths in `keep` (all the current files when
  `keep` is omitted, none when it is `[]`) plus those in `assets` (which win over a kept file of the same path); the
  licence texts replace the stored ones when `licenses` is present and are kept when it is omitted. A path in `keep` the
  theme doesn't have is `422 theme_rejected`. The `etag` field is the `If-Match` of this route, compared inside the same
  serialised step as the write (`409 etag_mismatch`; a new theme sends `null`), and a save that stores files takes the
  next theme revision like an import, so the new `etag` changes. The server builds the resulting package in memory and
  runs it through **the same reader as `POST /api/themes/import`** (zip structure, names, types by folder, magic bytes,
  file count and size caps, licence text rules, `asset:` references that must exist, the CSS checks), so `422
theme_rejected { reasons[] }` names the same problems an import would; the files are swapped in with the same recorded,
  recoverable folder swap (`theme_recovering` applies), so a failed save leaves the previous files. The theme stays
  `custom`. The JSON body may be up to 8 MB when it carries files (a package is at most 5 MB, base64 adds a third);
  `422 theme_rejected { reasons[] }` when the CSS fails the server checks (design § 5). **Theme CSS is visual-only
  (decision 102):** a declaration is accepted only if its property is on the allowlist in
  `packages/contract/src/theme-css.ts` (colours, `background-*` with images only as `asset:img/…`, `border-*`
  colour/style/width ≤ 8px/radius, `outline-color`/`outline-style`, `box-shadow`/`text-shadow` within small bounds,
  `font-family`/`font-weight`/`font-style`, `text-decoration-line|color|style`, `accent-color`, `caret-color`, `opacity`
  0–1, and the public colour tokens, the corner scale and the bounded type-scale `--h1-size`/`--body-size` custom properties) **and** its value passes that module's grammar
  (no `var()` except of a public colour token inside a colour, no `calc()`/`attr()`/`env()`). Anything else (`position`,
  `inset`, `transform`, `overflow`, `clip*`, `mask*`, sizes, `margin`/`padding`, `display`, `flex*`/`grid*`, `z-index`,
  `content`, `filter`, `backdrop-filter`, `font-size`, `line-height`, `letter-spacing`, `word-spacing`, `text-indent`,
  `text-transform`, `writing-mode`, `direction`, `visibility`, `pointer-events`, motion, other custom properties) and
  every at-rule other than `@media`, `@supports`, `@container` and `@layer` is rejected here, with a reason naming the
  property or at-rule; the browser's sanitiser drops the same declarations (`ThemeSanitiseReport` reasons
  `property_not_allowed` and `value_not_allowed`, with the declaration in `rule`). Both sides run one shared corpus.
  **Selectors are checked too (third gate, finding 2):** a rule whose selector names a pseudo-element other than
  `::before`, `::after`, `::placeholder` and `::marker` (`THEME_CSS_PSEUDO_ELEMENTS`, `checkThemeSelector` in the same
  module) is rejected as a whole, `::selection`, `::highlight()`, `::target-text`, `::spelling-error`,
  `::grammar-error`, `::first-line`/`::first-letter` (also written with one colon) and any pseudo-element not listed
  included: highlight pseudo-elements inherit into protected surfaces from a rule on an ancestor. The server's reason
  names the pseudo-element; the sanitiser reports `selector_not_allowed` (a `ThemeSanitiseReport` reason added in this
  change).
- **Menu labels (third gate, finding 5):** a manifest's `layout.menu[].label` is 1–24 characters and must contain at
  least one visible character (`hasVisibleCharacter` in `packages/contract/src/themes.ts`): spaces, controls, zero-width
  and other invisible formatting characters (U+200B–U+200F, U+2060–U+2064, U+FEFF, soft hyphen, bidi marks and
  overrides, tags), lone combining marks, variation selectors and blank fillers (Braille blank, Hangul fillers) do not
  count, so `422 theme_rejected` / a failed manifest parse names the field. The web app additionally never renders a
  label with nothing visible (it shows the destination's own name) and gives Settings an accessible name that starts
  with “Settings” whatever the label.
- **One rule set for packages** (`packages/contract/src/theme-package.ts`, pure, no Node or browser APIs): the browser's
  reader (Customizer preview and import dialog) and the server's reader run the same code for the zip's structure
  (central directory against local headers, names, **extra fields: a Unicode Path field, 0x7075, is refused**, flags,
  symlink metadata, **folder metadata: an entry whose name is a file but whose Unix mode (directory bit 0x4000) or DOS
  attribute (0x10) says folder is refused**, since inflaters honour the metadata and a trailing slash alone does not,
  Zip64, overlapping data), for the entries (layout, types by folder, at most 41 files, per-file and
  total caps, compression ratio) and for the inflated bytes (magic bytes per asset type, nested archives, licence texts
  as plain UTF-8). A package the browser previews is therefore one the server's package rules accept; what remains
  different is by design (CSS: the browser sanitises, the server refuses; a built-in id is a naming conflict). **The `asset:` references of `style.css` are read as CSS, by one shared function** (`cssAssetReferences` /
  `cssAssetPaths`, `packages/contract/src/theme-css-assets.ts`): a reference is the argument of a `url()` function,
  with comments and strings skipped and CSS escapes decoded (`url(asset\3a img/a.png)` and `u\72 l(…)` count; text in a
  comment such as `/* asset:img/x.png */` does not). The browser's draft check and the server's import check both use
  it to decide which files the package must contain, and the page's sanitiser rewrites every such reference to its asset
  URL (escaped spellings included). A shared
  accept/reject corpus (`packages/contract/test/theme-package-corpus.ts`) runs against both readers. A deflated entry
  must end exactly where its stored extent ends: bytes after the end of the deflate stream are refused by both
  readers (K2 X11).
- `POST /api/themes/import` (multipart, one `.zip` ≤ 5 MB) → `ThemeImportResult` `{ theme, report, detail }`; stored, **not**
  activated. `detail` is the `ThemeDetail` (manifest, CSS, assets, `etag`) exactly as this import committed it, read in the
  same serialised step as the write; the Customizer adopts it instead of fetching the theme again, so another writer's
  version landing a moment later can never be paired with the draft that was saved. A zip whose
  local file headers and central directory disagree (name, method, sizes), that lists a name twice, or whose stored
  data overlaps is `422 theme_rejected`; the Customizer's reader applies the same rule to what it previews.
  `409 theme_exists` (same id; `?replace=1` replaces an imported or custom theme, never a built-in);
  with `?replace=1` an `If-Match: <etag>` header (the `etag` of `GET /api/themes/:id`, quotes allowed) makes the replace
  conditional: the server compares it with the stored theme's etag inside the same serialised step as the replace and
  answers `409 etag_mismatch` (`details.etag` = the current etag, `null` when the theme is gone) when it differs, leaving
  the theme unchanged. Without the header replace works as before (manual imports). The Customizer always sends it;
  `422 theme_rejected { reasons[] }` (bad manifest, newer `format`, bad paths, sizes, file types, CSS checks).
- `GET /api/themes/:id/export[?rev=<etag>]` → `application/zip` (the same layout as import). Licence texts are not part
  of `ThemeDetail`; the Customizer reads them from the export and **always sends `rev`**, so a licence is never paired
  with another version's manifest: a stale `rev` is `409 etag_mismatch`. Without `rev` (a plain download link) the
  current package is returned.
- **Saving the theme in use tells the other devices (X13).** A successful `PUT /api/themes/:id` or `POST
/api/themes/import?replace=1` of the theme that is the **shared** look (`look.activeTheme`) emits `look.changed
{ activeTheme, mode, resetGeneration }` once the write has committed, so every open device refetches the theme
  (`themesKey`) and re-applies it; the asset URLs it then builds carry the new revision, so a picture or font replaced at
  the same path is fetched again instead of served from a cache. A failed write, or a theme that isn't the shared look,
  emits nothing (a device that wears it as its own choice refetches on focus).
- **Copies are one snapshot (J1).** The Customizer remembers the etag of the `ThemeDetail` a draft was opened or copied
  from (Start from, Save as new, export of a draft, a save that keeps files) and reads every file and licence it pairs
  with that draft's manifest and CSS at exactly that `rev`. Any `409 etag_mismatch` on those reads stops the operation
  with “This theme changed while you were copying it. Reload and try again.”; nothing is saved or downloaded.
- `DELETE /api/themes/:id` → `204`; `409 builtin_theme`, `409 theme_active`. Journaled like a replace (note, folder moved
  aside, row and note removed together, then the old folder deleted): a stop leaves the theme whole or gone, and a start
  deletes theme folders that have no row. Swap and delete commits are flushed to disk before the next file step
  (K2 X5); a delete that was cut off before its row went is undone at the next start.
- `PUT /api/look` `LookSettings` → `204`; `404` for an unknown theme. Emits `look.changed { activeTheme, mode,
resetGeneration }` on the stream so other open devices switch (`resetGeneration` is the current value; the host command
  itself sends no event, devices see the new number on their next `GET /api/themes`, which they repeat on focus).
  Per-device overrides live in the browser (localStorage) and never reach the server.

## 18. Shared workspaces (3.20.0; schemas in `packages/contract/src/workspaces.ts`; design docs/briefs/3.20.0-workspaces.md)
A **workspace** is a named folder. Agents are **assigned** to workspaces (many to many); a room may be set to one. Every
route needs a paired browser; mutations also carry the web-client header and honour `Idempotency-Key`.
```ts
type SharedWorkspace = { id: string; name: string; path: string; agentIds: AgentId[]; roomIds: string[] }
```
- `GET /api/workspaces` → `{ workspaces: SharedWorkspace[] }` (by name).
- `POST /api/workspaces { name, path, create?: boolean }` → `201 SharedWorkspace`. `path` (`~/` allowed) must pass the same
  root policy as an agent's own folder (`checkRoot`: an existing directory owned by the user, not `/`, not the home folder or
  a parent of it, not Hermes/Score/SSH data, not the journal folder, `~/.codex`, `~/.claude` or `~/.gemini`, no `.git` or credential folders, symlinks resolved); the stored `path` is the
  resolved one. Otherwise `422 workspace_unavailable { message }`. `create: true` makes a missing folder (mode 0700, only that
  one level) when its parent passes the policy; a parent that fails it is `422` too and nothing is created. `409 conflict`
  for a name or folder that is already a workspace.
- `PATCH /api/workspaces/:id { name?, agentIds? }` → `SharedWorkspace`. `agentIds` replaces the assignment; an unknown agent is
  `400 bad_request`; `404`; `409 conflict` for a name in use.
- `DELETE /api/workspaces/:id` → `204`. Rooms that used it go back to none (each emits `room.upserted`) and its assignments are
  removed. The folder on disk is never touched.
- `GET /api/workspaces/outside` → `{ folders: OutsideFolder[] }` (RT.U5-6, decision 230): every folder with files that came from work which had met
  words from outside, whether it is a shared workspace or an agent's own. `files`: at most 50, each with its `path` (`''`: all of the folder, where it has
  too many to look through), `source` (`strangers` | `web`), `how` (`written` by a tool of Score's, `changed` while such work went on there) and `at`;
  `more`: how many others. `working`: such work goes on there now. `seen` goes back with the next one. A file that is gone is no longer listed.
- **H** `POST /api/workspaces/outside/clear { folder, seen }` → `204`: "This folder is fine". What stands there counts as the person's from then on; it starts
  nothing. `409 conflict` while such work goes on there, and when a file came after `seen`.
- `PUT /api/rooms/:roomId/workspace { workspaceId: string | null }` → `Room` (`room.upserted` when it changed); `404` for an
  unknown room or workspace.
- `POST /api/workspaces/:id/use-as-folder { agentId }` → `{ root }`. For a **Hermes** agent assigned to the workspace: sets the
  agent's working folder (its profile's `terminal.cwd`) to the workspace's folder, after checking it again. `409 not_assigned`;
  `409 unsupported` for a coding agent (it follows the room instead); `422 workspace_unavailable` when the agent runs on a
  remote terminal or the folder no longer passes the policy.
- **Coding agents.** A turn of a coding agent in a room whose workspace the agent is assigned to runs in that workspace's
  folder; otherwise (no workspace, or the agent not assigned) in the agent's own folder (`CodingAgent.workspace`, unchanged).
  The folder is checked with the root policy at admission and again at launch; a folder that fails refuses the turn
  (`422 workspace_unavailable` at admission, a failed run at launch), it never falls back silently. Orchestration worker
  steps keep the folder their frozen policy names.

## 19. Subagents (decision 173; schemas in `packages/contract/src/subagents.ts`; design docs/briefs/SA-subagents.md)

An agent's own throwaway helpers. Hermes agents need one setting before Score allows them.

| Endpoint | Needs | Body | Answer |
| --- | --- | --- | --- |
| `GET /api/subagent-setup` | | | `SubagentSetup`: each Hermes agent, whether `inline` is on and whether its plugin has the guard |
| `POST /api/subagent-setup/apply` | paired browser | `{ agentIds }` | `SubagentSetup` after applying. `409 conflict` when a listed agent's plugin has no guard: nothing is changed. |

Apply sets `delegation.gateway_mode: inline`, `delegation.max_concurrent_children: 4` and `delegation.max_iterations: 50` through
the Hermes CLI, only for the agents named, only when the person presses Apply. Chats already open keep their old mode, and
subagents stay off in them.

Before each run Score writes the session's policy to `$SCORE_HOME/subagents/<sha256 of the session id>.json` (owner-only, written
atomically; internal, between the server and the plugin):
`{ "v": 1, "inline": boolean, "enabled": boolean, "maxConcurrent": int, "maxTotal": int, "used": int }`, rewritten whenever the job's limits or count move. With no limit in total, `maxTotal` is 9007199254740991: the plugin refuses a file without a number. The plugin's guard reads it
at each `delegate_task`: no file for a session Score named, or one it can't trust, means refused.

**Limits (SA.2).** An agent has a ceiling; a job can narrow it, and has a total. The narrowest applies.

| Endpoint | Needs | Body | Answer |
| --- | --- | --- | --- |
| `GET /api/agents/:agentId/subagents` | | | `AgentSubagents`: `control` is `limits` (Hermes; Score agents and Claude Code, whose `model`, `maxIterations` and `timeoutSeconds` are null) or `none` (others: Score can't turn them off or follow them yet) |
| `PUT /api/agents/:agentId/subagents` | paired browser | `AgentSubagentsRequest` | `AgentSubagents`. `409 conflict` for `control: none`; `422 unsupported` when `model`, `maxIterations` or `timeoutSeconds` is sent for an agent that isn't Hermes's |
| `PUT /api/jobs/:jobId/subagents` | paired browser | `JobSubagentsRequest` (`maxConcurrent: null` = the agent's own; `maxTotal: null` = no limit in total) | `Job` |

- `POST /api/rooms/:roomId/jobs` and a run's `topic` take `subagents`; a run's `helpers` may now name `voterIds` with no `agentIds` (old runs keep their helpers; a scan or audit still needs one); `Job.subagents` carries `{ enabled, maxConcurrent, maxTotal, used }`. `maxTotal: int | null`: `null`, the default, is no limit (decision 197); any number a person sends is a limit, 20 too.
- The web composer handles `/subagents` itself, like `/usage`: `/subagents` shows the state, `/subagents off`, `/subagents on` (back to the agent's limit), `/subagents N`.
- Event `subagents.changed` `{ jobId, roomId, subagents }`: limits or count moved, for every kind of room.
- `GET /api/jobs/:jobId/subagents` → `{ asOfSeq, items: SubagentRow[] }`, with event `subagent.upserted`: one row per subagent for the chat's status card and the job map. Its steps stay in Watch. `state` of an agent that Claude Code runs in the background stays `running` after its call has ended, until the program tells its end; one that never does is `done` after a turn that completed, else `failed`. `costUsd` fills when the parent's turn ends; `tokens` is what a route with no dollars shows.
- `Approval.program.box` (decision 266): `'leaves'`: the command would run outside the closed box of the agent's commands; `'downloads'`: commands of this job may download packages from the npm registry and stay in the box; `'stays'`: a check or rule of the project asks, and the command runs in the box. Absent: none of these. A download that a check or rule asks about is `'downloads'` too, with its words in `description`; that yes is for this command and turn, not for the job. In an ordinary turn Claude Code gives no reason with its questions: a rule under `permissions.ask` that may match the command is found by Score, but a hook that says “ask” isn’t seen there, and its command runs in the box without an approval (“deny” still refuses). In long work and goals both are seen.
- `Approval.subagentId`: the request came from a subagent of `agentId`, so the card says "A subagent of lead wants to run this".
- At a total that a person set (decision 197; without one nothing pauses for its count): the job's next agent-started turn pauses with `pause_reason: subagent_total` (options `more_subagents { count }`, `step_in`, `stop`). An orchestration pauses with `pauseReason: subagent_total` and `LimitsDecision.moreSubagents` lifts it. Claude Code has no count limit of its own, so its count is after the fact. Raising or clearing the total with the `PUT` sends a held talk on at once; an orchestration goes on from its own card or Resume.

- `POST /api/jobs/:jobId/accept-unknown-cost` `{}` → `Job`: the person accepts that a call of this job cost an unknown amount, so work goes on under its spend cap. 404 unknown or deleted, 409 closed. A failed message can then be retried.

## 20. Effort per chat (decision 178; schemas in `packages/contract/src/efforts.ts`; design docs/briefs/EF-effort.md)

An agent's reasoning effort for one chat. It wins over the agent's own setting in that chat only.

| Endpoint | Needs | Body | Answer |
| --- | --- | --- | --- |
| `GET /api/chat-efforts` | | | `ChatEffortsResponse`: the same for every chat, for the tags in the list of chats |
| `GET /api/rooms/:roomId/efforts` | | | `ChatEffortsResponse` (`asOfSeq`, `items`): the agents set differently here; an agent not listed uses its own |
| `PUT /api/rooms/:roomId/efforts/:agentId` | paired browser, Idempotency-Key | `{ effort: string \| null }` (null: back to its own) | `ChatEffortChange` (`effort` null: its own). `400` for setting a level for an agent not in the chat (going back to its own is always allowed) or a level it doesn't take (the message lists the levels). `404` for no such chat |
| `GET /api/agents/:agentId/efforts?roomId=` | | | `AgentEfforts`: `own` (what is sent where the chat sets nothing; null: the model's default, also when the level that was set is one the model doesn't take), `levels` a chat can choose, and `chats` where it's set differently (`roomKind` says whether it opens as a direct chat or a group) |

- Levels: what the agent's model takes; with `roomId`, the model that chat sets for it. An agent of Score's own runtime: the levels
  its provider's kind has and the model takes (a model the vendor's list doesn't name keeps the kind's levels). A coding agent:
  its CLI's (`CODING_EFFORTS`) less those its model, given by its full name, doesn't take. A Hermes agent: `CHAT_EFFORT_LEVELS`.
  Empty: the model has no effort, and the page shows no choice of it.
- A level that isn't among them is never sent, whoever set it (the agent, a chat, a recipe's step), to a provider or a program. A message that
  asks for another model (`/model`) goes without the chat's level when that model doesn't take it; the chat keeps it.
- Each turn runs at the chat's effort: Hermes gets it as the run's `model_options.reasoning_effort`, never as the agent's config; Claude Code and Codex as their effort flag for that turn.
- `Message.effort`: the effort the chat asked for on that reply's turn. A model may run at the nearest level it supports.
- Event `effort.changed` `{ roomId, agentId, effort, reason }`: `reason: model` when Score put it back because the agent no longer takes that level, `member` when the agent was taken out of the chat.
- `GET /api/agents/:agentId/efforts` answers `503` when Hermes can't say a Hermes agent's own effort; every other agent is answered without Hermes (null `own` always means the model's default).
- A Hermes chat that continues a session started outside Score may run at the agent's own effort: Hermes routes such a turn without per-run options.
- The composer handles `/effort` itself, as it does `/subagents`: `/effort`, `/effort <level>`, `/effort default`; in a group `@agent /effort <level>` or the agent the message is addressed to.

## 21. Model per chat (decision 182; schemas in `packages/contract/src/chat-models.ts`; design docs/briefs/MD-model.md)

An agent's model for one chat. It wins over the agent's own model in that chat only: the agent's config, its other chats and
its repeating jobs are untouched. The rule everywhere: the nearest setting wins (chat, then the agent), and every reply
says what it ran on.

| Endpoint | Needs | Body | Answer |
| --- | --- | --- | --- |
| `GET /api/chat-models` | | | `ChatModelsResponse`: the same for every chat, for the tags in the list of chats |
| `GET /api/rooms/:roomId/models` | | | `ChatModelsResponse` (`asOfSeq`, `items: ChatModel[]`): the agents set to another model here; an agent not listed uses its own |
| `PUT /api/rooms/:roomId/models/:agentId` | paired browser, Idempotency-Key | `{ model: string \| null, provider?: string \| null, label?: string }` (null: back to its own; `label` is Undo's, sent with the exact model and provider it replaced) | `ChatModelChange` `{ roomId, agentId, current, replaced }`: `current` null when back to its own; `replaced` is what it had in this chat before this change, read in the same write (Undo puts that back). `400` for an agent not in the chat (checked again in the write; going back to its own is always allowed), a name that isn't a model name, a model Hermes lists as unknown or unavailable, or a name several providers offer without the provider ("Several providers offer {model}: pick it from the list."). `409` for an alias with its own endpoint. `404` for no such chat or agent |
| `GET /api/agents/:agentId/chat-models` | | | `AgentChatModels`: the `chats` where it runs another model (`roomKind` says whether it opens as a direct chat or a group) |
| `POST /api/agents/:agentId/routines/pin` | paired browser, Idempotency-Key | `{}` | `RoutinesPinned` `{ pinned: string[] }`: the repeating jobs that followed the agent's model, now locked onto the model it has, both Hermes' (`cron edit --pin`) and those Score keeps. Used before changing the agent's own model. The two are pinned apart: when Hermes refuses, Score's own are pinned all the same. A refusal (`409`, or `502`/`503` when Hermes doesn't answer) has `details: RoutinesNotPinned` `{ notPinned: { id, title }[], unreadable }`: the jobs that still follow the agent's model; `unreadable`: Hermes' jobs couldn't be read, so there may be more |

- `ChatModel` `{ roomId, agentId, model, provider, label }`: `model` is what runs (an alias is resolved when chosen); `label` is
  what the person chose (`deep`), for the tag.
- A Hermes agent: an alias of the agent is resolved to its model and provider; another name must be in Hermes's model list when
  Hermes can list models. A coding agent: one of its own program's models (`GET /api/coding-agents/runtimes/:runtime/models`),
  sent as its CLI's `--model` for that turn. No switching program in a chat.
- Each turn decides its model when it's dispatched and records the decision on the turn, the agent's own included (a turn that
  already names one, Try another, keeps it): a retry or restart runs on what the turn it repeats ran on, never on a model chosen
  since. Hermes gets it as the run's `model`/`provider`, never as the agent's config. A turn already running keeps its model; a
  change applies from the next one.
- In a one-to-one, the setting covers that agent's direct room (all its chats with you there), as `/effort` does.
- An agent taken out of a chat loses its model and effort there at once (`model.changed`/`effort.changed` with `reason: member`);
  added again, it starts from its own. A deleted chat's settings go with it.
- A chat's effort is checked against the agent's program, not the chosen model; a model may run a level at the nearest it
  supports.
- `Message.model`: on an agent reply, the model its turn was asked to run on when it wasn't the agent's own (a chat's
  `/model`, Try another). Absent: its own.
- Event `model.changed` `{ roomId, agentId, model, label, reason }`: `model` null is back to its own; `reason: member` when Score
  put it back because the agent was taken out of the chat.
- Jobs started by Score (orchestrations, recipe steps) don't take a chat's model.
- `RoutineSummary.model`: the model a repeating job is pinned to; null or absent follows the agent's model when it runs.
- The composer handles `/model` itself (bold shell), as it does `/effort`: `/model`, `/model <name or alias>`, `/model default`;
  in a group `@agent /model <name>` or the agent the message is addressed to. The classic shell keeps its `/model`.

## 22. Tasks › Repeating and Tasks › Recipes (decision 183; schemas in `packages/contract/src/repeating.ts`; design docs/briefs/TR-tasks.md)

Repeating jobs are standalone, like workspaces: one list across agents, each assigned to an agent or to a recipe (a schedule Score
runs, `ScheduleText`). An agent's job says who keeps it, `by: 'score' | 'hermes'` (absent means Hermes, a cron job in that agent's
profile). Score's own agents have Score's jobs, Hermes agents Hermes'; an agent whose engine has none is refused with `422`. Ids are
opaque.

- **Schedules**, in an IANA time zone. Score's own jobs take `ScoreSchedule`: a 5-field cron expression, `every <n><m|h|d>`, or `at
  <UTC time>` for once (`at 2027-01-04T01:00:00.000Z`). Creating or changing one with another form is `400 bad_request` with
  `SCORE_SCHEDULE_HELP`, a sentence that shows the three. A Hermes job may have any line Hermes takes (`RoutineSchedule`).
- **`lastFire`** `{ at, outcome, reason, jobId } | null`: the newest time a job of Score was due or run by hand. `outcome`: `started`,
  `waiting` (in its chat's Next up), `missed` (Score was off; never run late by itself), `skipped` or `failed`. `reason` is a sentence
  ready to show, with how many times were missed.
- Also optional, for Score's jobs: `pausedReason` (why Score turned the job off itself), `timezone`, `spendCapUsd`.
  One that can't be read never makes the list fail: it is listed as off with that as its `pausedReason`, and can be deleted; a
  recipe's schedule is then off with a `failed` `lastRun` that says so, and an app is listed as one that nothing renews.
- **`spendCapUsd`** (up to 10,000; null or absent: no cap) is what one run may spend, and only a person sets it. A Hermes job can't have
  one: `400`. It needs a group chat.
- **Without pairing** (`WithoutJobTexts`): the three answers with repeating jobs (`GET /api/routines`, `GET
  /api/agents/:agentId/routines`, `GET /api/agents/:agentId/assigned`) and the routines of `AgentDetail` give a job's `id`, `title`,
  agent, `schedule`, `timezone`, `lastRunAt`, `nextRunAt`, `enabled`, `by` and of `lastFire` its `at` and `outcome`. `description` is
  empty with `descriptionComplete: false`; `model`, `provider`, `deliverTo`, `pausedReason`, `spendCapUsd` and `lastFire`'s `reason`
  and `jobId` are left out or null. `needsPairing: true` beside the list says so; it is absent for a paired browser.

| Endpoint | Needs | Body | Answer |
| --- | --- | --- | --- |
| `GET /api/routines` | | | `RepeatingJobsResponse` `{ items: RepeatingJob[], unreadable: AgentId[], needsPairing? }`: every agent's repeating jobs |
| `POST /api/agents/:agentId/routines` | paired browser, Idempotency-Key | `CreateRepeatingJob` `{ title, schedule, prompt, timezone?, model?, deliverTo?, spendCapUsd? }` | `RepeatingJob` |
| `PATCH /api/routines/:id` | paired browser | `PatchRepeatingJob` (any of `enabled, title, schedule, prompt, timezone, model, deliverTo, spendCapUsd`; `model: null` unpins, `deliverTo: null` sends nowhere, `spendCapUsd: null` takes the cap away) | `RepeatingJob` |
| `POST /api/routines/:id/move` | paired browser, Idempotency-Key | `{ agentId, accepts? }` | `MovedRepeatingJob` `{ job, leftBehind }`. Score's job goes over whole, with its id, its history and its next time. A Hermes job is created for the other agent, then removed from this one; `leftBehind` is the old id when its removal failed (both exist); `409 job_changes` with `{ why }` in `details` when not all of a Hermes job comes along |
| `GET /api/recipe-schedules` | | | `RecipeSchedulesResponse` |
| `PUT /api/workflows/:workflowId/schedule` | paired browser | `RecipeScheduleRequest` `{ schedule, timezone, roomId, enabled }` | `RecipeSchedule` |
| `DELETE /api/workflows/:workflowId/schedule` | paired browser | | `{ workflowId }` |
| `POST /api/workflows/:workflowId/schedule/run` | paired browser, Idempotency-Key | `{}` | `RecipeSchedule` (Run now: starts one run in the schedule's chat) |
| `GET /api/agents/:agentId/assigned` | | | `AgentAssigned` `{ repeating, recipeSteps, needsPairing? }`: its repeating jobs and its steps in recipes that repeat (read-only; tasks come from the Tasks board's query) |

- `RepeatingJob` is `RoutineSummary` plus `agentId`, `nextRunAt`, `provider` (of a pinned model) and `deliverTo`.
- Results of a Hermes job: one with `deliverTo` has each new run's output (Hermes saves it under the profile's `cron/output/<job>/`) posted into
  that chat as the agent's message, redacted, once. A job without it keeps its output in the agent's runs.
- Moving a Hermes job to a Hermes agent: Score creates it for the other agent (same title, schedule, prompt, pinned model, results), then removes the old
  one; past runs stay with the first agent.
- Moving it to an agent of Score makes a copy in Score that is off; the old one stays (`leftBehind`). What doesn't come along is said first:
  `409 job_changes` with the sentences in `details.why`, and nothing is made. The same request with `accepts` set to exactly these
  sentences makes the copy; other words than the ones that hold now are refused the same way. A job that can't be copied (only a
  script, for example), or that has a copy with another agent already, is `409 conflict`.
- A recipe's schedule is Score's: one run per fire, started as a job in its chat (`roomId`). Score has to be running at that
  time; a fire it missed is recorded as `missed` and never run late on its own (Run now starts it). A fire Score can't start
  (the recipe was archived, the chat is gone, work is paused) is `failed` with a reason.
- Recipe steps (`AgentNode`) may carry `model` (`PinnedModel`) and `effort`; a step's model wins for that step, and a step
  without one runs on the agent's own (never the chat's `/model`).
- Recipes move from Settings to Tasks: `/b/tasks/recipes` and `/b/tasks/recipes/:workflowId`; `/b/settings/recipes…` addresses
  forward there.

## 23. Score agents and model providers (RT.R2; schemas in `packages/contract/src/model-providers.ts`, `agent-profiles.ts` and `prices.ts`; design docs/design/RT-runtime.md 5, 6, 9 and 12.2)

A Score agent runs on Score's own runtime: its engine is `score`, and its models come from the person's own model providers. It
answers in Direct chats, works in rooms, takes job steps and leads jobs (RT.R3).
`/api/settings/providers/*` (§10) stays Hermes's.

**Model providers and keys**

| Endpoint | Needs | Body | Answer |
| --- | --- | --- | --- |
| `GET /api/model-providers` | | | `{ items: ModelProvider[] }` |
| `POST /api/model-providers` | paired browser, Idempotency-Key | `CreateModelProviderRequest` `{ id, kind, label, baseUrl, local, pricing }` | `201` `ModelProvider`. A key is never part of it |
| `PATCH /api/model-providers/:id` | paired browser, Idempotency-Key; the security password for a new `baseUrl` | `PatchModelProviderRequest` (any of `label, baseUrl, local, pricing`, and `password`) | `ModelProvider` |
| `DELETE /api/model-providers/:id` | paired browser, Idempotency-Key | | `204`; `409 provider_in_use` with the agents in `details` while a profile names it. Its id can't be used again |
| `GET /api/model-providers/key-readers` | | | `{ items: KeyReader[] }`: every agent that could read a stored key now. `503 agents_unknown` when Score can't list the agents, never an empty list |
| `PUT /api/model-providers/:id/key` | paired browser, Idempotency-Key, security password | `PutModelKeyRequest` `{ key, password, acceptReaders }` | `ModelProvider` |
| `DELETE /api/model-providers/:id/key` | paired browser, Idempotency-Key, security password | `{ password }` | `ModelProvider` |
| `GET /api/model-providers/:id/models` | | | `{ items: ProviderModel[] }` (at most 2000), asked of the provider; `502 provider_error` with a sentence |
| `GET /api/model-providers/:id/prices` | | | `PersonPricesResponse` `{ items: PersonPriceRequest[], pictures?, contextTokens? }`; `404` for no such provider |
| `PUT /api/model-providers/:id/prices` | paired browser, Idempotency-Key | `PutPersonPriceRequest` | `204`; `404` for no such provider |

- `ModelProvider` `{ id, kind, label, baseUrl, local, pricing, key, keyProblem, inUseBy }`. `id`: lower-case words joined by `-`, at
  most 32 characters, never ending in `-origin`. `kind`: `openai-compatible`, `anthropic`, `openai` or `google`. `pricing`: `list`
  (the price list), `person` (prices the person entered), `free` (only for `local`) or `none` (cost not known).
- **No answer ever holds a key.** `key` is `{ source: 'stored' | 'environment', last4 }` or null. `keyProblem` says why a key that
  exists is not used, and is null while `key` is set: `unreadable` (add it again), `env_no_origin` or `env_other_origin` (the
  environment key doesn't name this provider's address). Every answer of these routes is `Cache-Control: no-store`, and the
  receipts of the key routes use the HMAC (`secretBody`).
- A key has 16 to 512 characters. `acceptReaders` must name exactly the readers of that moment, else `409 readers_changed` with the
  new list in `details`, and nothing is stored. `KeyReader` is `{ agentId, name, engine }`.
- A key goes only to the address it was given for: a `baseUrl` with another origin deletes the stored key in the same write. If the
  address changes while a key is being saved: `409 conflict`. While the key comes from the environment, address and key can't be
  changed here: `409 key_from_environment`.
- `422 bad_address` for an address Score doesn't call. Without a security password service: `501 unsupported`.
- `ProviderModel` `{ model, label, contextTokens: number | null }`. Score keeps the `contextTokens` of the newest list a provider
  gave: a turn, a summary and the context meter use them for a model that the public price list lacks. `ModelChoice` `{ providerId, model }`. A model name has 1 to 200
  characters on one line: no control character, line break or half a surrogate pair.

**Score agents and their profiles**

| Endpoint | Needs | Body | Answer |
| --- | --- | --- | --- |
| `POST /api/score-agents` | paired browser, Idempotency-Key | `ScoreAgentCreate` `{ id, name, role?, style, model: ModelChoice, effort?, workspace? }`; `workspace`: left out, a new folder of its own is made (as by "Make a folder", §24); a path, that folder; null, none | `201` `NewScoreAgent`: the `AgentProfile` and `folderProblem`, a sentence when its own folder couldn't be made (the agent is there without one), else null; `409 conflict` for an id any agent has or had; `422 workspace_unavailable` for a chosen folder that can't be used, and no agent |
| `DELETE /api/score-agents/:id` | paired browser, Idempotency-Key | | `204`; `409 agent_busy` while a turn waits or runs. Its chat and runs stay, and so does its id; its messages carry its name (`Message.author.name`) |
| `GET /api/agents/:id/profile` | paired browser | | `AgentProfile` |
| `PATCH /api/agents/:id/profile` | paired browser, Idempotency-Key | `PatchAgentProfileRequest` (at least one of `name, role, model, effort, fallbacks, sandbox, network, workspace, screen, desktop, webSearch`, and `password`; `effort: null` is the model's own) | `AgentProfile` |
| `PUT /api/agents/:id/profile/:section` | paired browser, Idempotency-Key | `PutProfileTextRequest` `{ text, baseRevision }`; `section` is `persona` or `instructions` | `ProfileText` `{ text, revision }` |

- `AgentProfile` `{ id, name, role, persona, instructions, model, effort, fallbacks, sandbox, network, workspace, screen, desktop, webSearch }`. `sandbox`,
  `network` and `workspace` say where its tools run (§24), `screen` whether it has a browser (§27), `webSearch` whether it may search the web (§24, on at first). At most 3 `fallbacks`.
- The profile routes are for Score agents. For another engine's agent: `409 unsupported`.
- `422 provider_missing` for a provider that doesn't exist or was removed. A provider without a key is allowed.
- A text may have 262,144 bytes of UTF-8 (`413 too_large` above); from 32,768 the screen warns. A save names the revision it was
  written on (0: never saved); an older one is `409 conflict` with the current text and revision in `details`, and changes nothing.
- `name` and `role` are one line; half a surrogate pair in them is `400 bad_request`, and so are a NUL or half a pair in a text.
- A text never changes a setting.

**Prices** (USD per million tokens)

| Endpoint | Needs | Body | Answer |
| --- | --- | --- | --- |
| `GET /api/settings/prices` | | | `PriceStatus` |
| `PUT /api/settings/prices` | paired browser, Idempotency-Key | `{ updateDaily }` | `PriceStatus` |
| `POST /api/settings/prices/check` | paired browser, Idempotency-Key | | `PriceStatus`, also when the check failed (`lastProblem`); `409 unsupported` in fake mode |

- `PriceStatus` `{ updateDaily, source, fetchedAt, stale, held, lastProblem }`: `fetchedAt` is null until a list is held, `stale`
  after 7 days without one, `held` counts the prices kept at their old value because the new one was odd.
- `PersonPriceRequest` `{ model, inputUsd, outputUsd, cacheReadUsd, cacheWriteUsd }`, each 0 to 100,000. A cache price may be null:
  not known, so a call that uses it has no known cost. The `GET` gives the newest price a person entered for each model, by model
  name, also while the provider's `pricing` isn't `person`; empty when there is none.
- `PutPersonPriceRequest.contextTokens?` (a whole number, 1,000 to 100,000,000, or null to take it back): how much the model takes, in
  the person's word. Left out, what they said before stays. It counts only where neither the price list nor the provider's own list
  says it, and then for everything a length is used for: how full a chat is, when it is summarised, and how long an answer may be. `PersonPricesResponse.contextTokens` `{ model, tokens }[]` names the models that have one.
- `PutPersonPriceRequest` is the same with `pictures?`: whether the model takes pictures, in the person's word. Left out, what they said
  before stays. `PersonPricesResponse.pictures` names the models of `items` that take them; left out when none does. Without the person's
  word the price list's counts, and what isn't known counts as no (§27, `browser_look`).
- Unknown cost is never a number: a run's `costUsd` is null with `costKind: 'unknown'`, and Reports counts it in
  `spendUnknownRuns`. A cost source may be `score` wherever unknown cost is accepted (§14, §15).
- `ENGINE_CAPABILITIES[engine].ownProviders` is true for `score` only: its models are listed here, not by `/api/models`.

## 24. Tools of Score agents (RT.R3; schemas in `packages/contract/src/sandbox.ts`, `agent-profiles.ts`, `engine-change.ts` and `mcp-servers.ts`; design docs/design/RT-runtime.md 2.3, 7 and 12.2)

**Approvals.** A tool that needs a person's word is an `Approval` (§6) with origin `score-agent`: same routes, same events. It
always has `sandbox`, `grant` and `expiresAt`, as they were when it asked, and offers `once`, `session` and `deny`. `command` is the whole call: one that can't be shown
completely never becomes an approval. One that ended without an answer has `closedReason`: `stopped` (the agent was), `restarted`
(Score was), `settings_changed`, `call_ended` (the connector's call it was about ended first), `rule_never` (the main agent’s rule for it is Never by now, §31: a yes on its way then counts for nothing,
and `delivery` is `not_pending`), `run_ended` (the turn ended in another way), `expired` or `cancelled` (an error in Score). It is
absent while the approval waits, once it was answered, and for every other origin. `sandbox.folder` is null for an agent without a folder.

A coding program's own permission question (Claude Code, RT.CC-11) is such an approval too, with `program`: its `name`, `words` (how
the agent described it; not Score's words) and `hides` (something that looks like a key isn't shown in `command`, but is there when it
runs). It runs on this computer as the person, outside any sandbox; `sandbox` is `{ kind: 'local', network: true, folder }`. Changing the agent's
level or folder closes it (`settings_changed`) and ends its grants. A grant also ends with its job, when messages of its chat are undone, and
after 12 hours at the latest. Where the command may run files that the agent can change, `choices` has no `session` and `grant` is null.

**A connector asks** (RT.R3-31, decision 228; `packages/contract/src/approval-lists.ts`). The approval of a connector's tool has `list`:
`{ asks; server; tool; calls; fields; next; serverAsksToo; remember }`. `asks: 'score'`: Score's own question about the calls that the agent made
together; `asks: 'server'`: the question of the connector's server, about calls it already got. Each of `calls` has its number `n`,
`names` (`{ what; who; when }[]`: what a person recognises each thing by, in words of the server that this run read before, untrusted; draw each
part in a place of its own), `args` (`{ name; value }[]`: every argument that `names` doesn't stand for), `shown` (the whole call), `said` (the server's question, plain text, untrusted; null: none yet), `listed` (false: it came under "the next ones"),
`ticked`, `state` (`waiting`, `running`, `done`, `refused` by the server, `failed`, `unknown`, `left_out`) and `note` (why not). It goes on
changing after the decision, with `approval.updated`. When words from outside had reached the work, the last line of `description` is
`OUTSIDE_READ` (`approval-words.ts`, decision 230): show it with the names. It changes neither ticks nor `remember`.
- A yes needs `ticked`, the `n` of what may be done (a list of one may leave it out only where its call has no `names`; else `400 validation_error`: draw the names, then send it); the others are `left_out` and never sent. A no is for all.
  Only calls that still wait can be ticked. `session` needs every tick (`400 validation_error`).
- `next: true` with `once` only where `list.next` is a number: up to that many more calls of the same tool in this run that differ only in the one
  thing they are about.
- `asks: 'server'`: `choices` are `once` and `deny`, `grant` is null, and a yes needs `answer`, which must fit `fields` exactly (`choice`,
  `yes_no`, `text`, `number`; an option with `always` covers what comes later and is kept at the server). `once` here means "send this answer".
- `list.remember` is `{ open }` where this question can be answered for good, and else null; `open` names the places that may differ next time
  (`what`, `who`, `when`, with a number from the second thing on), never an argument. A yes with `remember: true` and `password` (the security
  password) keeps it: only with the one-time answer (`ALLOW_ONCE`), else `400`; `403 forbidden` from a phone. From then on a `once` or `session` on Score's own card
  answers the same question, letter for letter, for the calls ticked there.
- `McpServer.answered` lists them: `{ id; tool; words; answer; at }[]`, `words` as lines of text and `{ open }` places, untrusted.
  `DELETE /api/mcp-servers/:id/answered/:question` (paired browser) removes one and answers with the `McpServer`; `404` when it is gone. They also end
  with a changed tool, address, token or sign-in, and are in no export.
- When the calls end before an answer, the card is closed with `call_ended`, and the run goes on.
- What can't be shown as at most five such fields, asks for a password, key, token or code, or wants a page opened is declined without a card.
- A server of MCP 2026-07-28 gets the headers that version asks for (`Mcp-Method`, `Mcp-Name`, and `Mcp-Param-*` from `x-mcp-header` in the tool's
  schema), made from the message itself. If it refuses them, its tools are read again and the call goes out once more; after a second time its state is
  `failed`, and `note` says that the server didn't accept how Score called it and that nothing was changed. A tool of such a server with an `x-mcp-header`
  that the specification forbids is left out of the connector's `tools`.
- When the tool of a card changed before the yes, nothing goes out, and the call's `note` is "This tool changed. Look at the tools again."

**Where tools run**

| Endpoint | Needs | Body | Answer |
| --- | --- | --- | --- |
| `GET /api/settings/sandbox` | | | `SandboxStatus` `{ docker: { ready, reason }, local: { ready, reason, note }, desk: { ready, reason }, desktop?: { ready, reason } }`; `desk`: screens with a browser (section 27), `desktop`: the same with a Linux desktop, also for coding agents; `reason` is a sentence, and null while `ready`; `note` says what is weaker here although it is ready, or null |
| `PATCH /api/agents/:id/profile` (§23) | the security password for `sandbox: 'local'`, for `network: true`, and for another folder while the agent is `local` | `sandbox`, `network`, `workspace` | `AgentProfile`; `422 workspace_unavailable` or `422 sandbox_unavailable` with a sentence |
| `POST /api/agents/:id/profile/workspace` ("Make a folder") | paired browser, Idempotency-Key; the security password while the agent is `local` | `MakeAgentFolderRequest` `{ password? }` | `AgentProfile` with the new folder, which only its owner can open; `422 workspace_unavailable` when something is there already that isn't this agent's folder. The folder that Score made for this same agent is given back with what is in it, only while Score's record proves that it is that very folder and no other Score agent works in it (RT.U1-22) |

- `sandbox` is `docker` (a new container for each command) or `local` (a sandbox on this computer). `network` is off at first.
  `workspace: null`: no shell and no file tools; every other tool works.
- A request with `sandbox: 'local'` or `network: true` and no `password` is `400 bad_request`, also when nothing would change.
  So is another folder (not null) without one when the agent is `local`, or becomes it. In Docker a folder needs none.
- `workspace` is stored as its real path; a folder Score doesn't work in is refused. Choosing `local`, or the network for it, is
  refused while this computer can't confine that; what takes rights away never is. A new agent has `docker`, no network and a folder of its own that Score made at that
  moment (RT.U1-21), unless its person chose another or none, or it couldn't be made.
- A change of one of the three ends the agent's grants and counts from its next call. A card that waits is closed (`closedReason`
  `settings_changed`); a command that runs keeps its place.

**Changing the engine** (Codex and Score. From Hermes: §26; an agent on Hermes answers `422` here)

| Endpoint | Needs | Body | Answer |
| --- | --- | --- | --- |
| `GET /api/agents/:id/engine?to=score\|codex\|hermes` | paired browser | | `EngineChangePreview` |
| `PUT /api/agents/:id/engine` | paired browser, Idempotency-Key; the security password for `codex` and `hermes`, each time | `PutEngineRequest` `{ engine, model?, confirm: true, password?, instructionsDigest? }` | `EngineChanged`; `409 engine_change_blocked`, or `409 agent_busy` when only runs are in the way, both with `details.blockers`; `409 instructions_changed`; `400` without `instructionsDigest` for `codex`; `422` without a `model` for `score`; `422 unsupported_agent` for `hermes` when the agent can't go back there |

- `hermes` is the way back for an agent that was moved from there (§26) and hasn't gone back since; for any other it is
  `422 unsupported_agent`. It asks for the security password every time, like `codex`: the agent
  gets the rights back that it had in Hermes, which Score doesn't limit.
- `EngineChangePreview` `{ from, to, blockers, instructions, access, back? }`. `back` comes with `to=hermes` alone and is what the change
  would answer (§26). A blocker `{ kind, id, label, target }` is what the new engine can't do or what
  isn't finished: `room`, `lead`, `schedule` (a repeating job of the agent, also one that is turned off), `workflow`, `task` (an open
  task) or `run`. While there is one, the change is refused. `target` says what `id` names, so where a person can end it: `room`,
  `direct` (the agent's own chat), `run`, `workflow`, `schedule` or `task`; null when no page shows it.
- `instructions` `{ text, bytes, limit, digest }`: the one text Codex would get; null when the change isn't to Codex. The change sends
  `digest` back: when the text is another one by then, nothing changes (`409 instructions_changed`).
- `access`: the access level the agent will have on Codex, which is the one it had there before or `read-only`; null when the change
  isn't to Codex.
- `EngineChanged` `{ engine, reset, taken, newFolder?, back? }`. `reset` lists what went back to its strict start: `network`, `sandbox`,
  `grants`, `mcp_servers` or `access` (Codex' access level). `taken` `{ field, from }` says which engine's value counts now, for each of `name`,
  `role`, `workspace` and `instructions` that the two sides had differently. The value that lost isn't kept. The last two are of §26.
  `screenOff: true`: its screen was on and is off now (§27); a field of its own, because an older tab can't read a new word in `reset`.

**Web search** (schemas in `web-search.ts` and `web-sources.ts`)

| Endpoint | Needs | Body | Answer |
| --- | --- | --- | --- |
| `GET /api/settings/web-search` | | | `WebSearchSetting` |
| `PUT /api/settings/web-search` | paired browser, Idempotency-Key | `WebSearchChoice` | `WebSearchSetting`; `422 provider_missing` for a connection that can't search or has no key, `422 service_missing` for a service without its key or address, or for `chatgpt` while its `state` isn't `ready` |
| `PUT /api/settings/web-search/tavily/key` | paired browser, Idempotency-Key, security password | `PutModelKeyRequest` (§23) | `WebSearchSetting`; refusals as for a provider's key (§23) |
| `DELETE /api/settings/web-search/tavily/key` | paired browser, Idempotency-Key, security password | `{ password }` | `WebSearchSetting` |
| `PUT /api/settings/web-search/searxng` | paired browser, Idempotency-Key | `PutSearxngRequest` `{ address, local }` | `WebSearchSetting`; `422 bad_address` by the rules of a provider's `baseUrl`: http, and the person's own network, only with `local` |
| `DELETE /api/settings/web-search/searxng` | paired browser, Idempotency-Key | | `WebSearchSetting` |
| `POST /api/settings/web-search/searxng/test` | paired browser, Idempotency-Key | | `SearxngTest` `{ result }`: one search at the saved address; `422 service_missing` without one |

- **Search services** (RT.R3-14): `tavily` (a key of the person's own) and `searxng` (their own server, free). `{ use: 'service', service }`
  chooses one; `auto` never does, and a key or an address alone turns nothing on. No model is asked: `model` is null, and
  the agent gets the pages with a short piece of each. Only `query` is sent, so the card and the step don't show `need`.
- **Codex** (RT.R3-30): the service `chatgpt` is the Codex on this computer, signed in with ChatGPT, for agents on any model.
  Score starts it for one search, tells it `query` alone (Codex adds its empty folder, the date and
  the time zone) and switches off the shell and all else that can be. The agent gets its summary, with the numbers
  of the pages it names, and the pages. `services.chatgpt` is `{ label, cost, state }`; `state` is `ready`, `not_installed`, `too_old`
  (before 0.170.0), `cant_limit` (this version doesn't know all that Score limits it with), `signed_out`, `other_sign_in` (with a key,
  which would cost money) or `unknown`. While it is chosen and not `ready`, `now` is null and a search ends with a sentence that says
  what to do; no other service takes over. At most two such searches run at once in the whole of Score, each for 90 seconds at most.
- `WebSearchSetting.services` `{ tavily: { label, cost, last4, keyLost }, searxng: { label, cost, address, local }, chatgpt }`. No answer holds
  the key. `keyLost`: it can't be opened any more. While `now` is a service, its `id` is the service's name.
- `SearxngTest.result`: `works`, `no_answer`, `json_off` (its settings don't allow JSON), `not_searxng`, `moved` (a redirect, which isn't
  followed), `sign_in`, `busy` (it limits searches) or `trouble` (an error of its own).
- `WebSearchChoice` is `{ use: 'auto' }` (at first: on while exactly one connection can search, otherwise off), `{ use: 'off' }` or
  `{ use: 'on', providerId, model }`; `model: null` is the cheapest of that connection's own list, by the price list. Only a
  provider (§23) of kind `anthropic` or `openai` with a key can search.
- `WebSearchSetting` `{ choice, now, model, connections }`. `now` is the connection used at this moment, null while web search is
  off; `model` is the one a search would use, null while off or when no price of its models is known; `connections` are those that
  can search. A connection is `{ id, label, cost }`; `cost` is a sentence.
- The tool `web_search` `{ query, need }` is offered while `now` isn't null and the agent's `webSearch` is on. It asks by the same rules as
  `web_fetch`; "for this session" covers every search through that connection, and another connection or address asks anew.
- A search is a call of the run: its cost (tokens and the provider's fee) counts in the run, in Reports and against the
  spending limit, which is asked before each request. A fee that isn't known makes the cost `unknown`. A search of Tavily counts the
  credits it names at their price; one of SearXNG costs 0, also when it fails. In Reports' `byModel` a service has its own name.
  One through Codex is no call of the run and never money: its tokens are in Reports' `codingAgents`, under the agent that searched.
- `WebSource` `{ url, title, age }`: `url` is http or https and never holds a name, a password or a key; at most 12 on a `tool` part.
  Clients show them as links; the providers' terms ask for it.

**Outside MCP servers** (over http only; Hermes' own are at `/api/tool-servers`)

| Endpoint | Needs | Body | Answer |
| --- | --- | --- | --- |
| `GET /api/mcp-servers` | | | `{ items: McpServer[] }` |
| `POST /api/mcp-servers` | paired browser, Idempotency-Key; the security password with a `secret` or `local: true` | `CreateMcpServerRequest` `{ id, label, url, local, auth, headerName?, secret?, password? }` | `201` `McpServer` |
| `PATCH /api/mcp-servers/:id` | paired browser, Idempotency-Key; the security password with a `url`, a `secret` or `local: true` | `PatchMcpServerRequest` (any of `label, url, local, auth, headerName, secret`, and `password`) | `McpServer` |
| `DELETE /api/mcp-servers/:id` | paired browser, Idempotency-Key | | `204`. Its id can't be used again |
| `POST /api/mcp-servers/:id/test` | paired browser, Idempotency-Key | `TestMcpServerRequest` `{}` | `McpServer` with the tools it lists now; `502 mcp_error` with a sentence |
| `POST /api/mcp-servers/programs` | paired browser, the security password | `CreateProgramRequest` `{ id, label, command, args, env: { name, value }[], network, folders, source?, password }` | `201` `McpServer` with `program`. Nothing has run |
| `PUT /api/mcp-servers/:id/program` | paired browser, the security password | `PutProgramRequest`: all of it as it should be, without `id` and `label`; an `env` without `value` keeps the stored one | `McpServer`; the yes and what was allowed for its tools are gone |
| `POST /api/mcp-servers/:id/program/fetch` | paired browser | `FetchProgramRequest` `{ digest }` | `McpServer` with the fetched code; nothing of it has run |
| `POST /api/mcp-servers/:id/program/approve` | paired browser, the security password | `ApproveProgramRequest` `{ digest, password, keep? }` | `McpServer`; it may start now |
| `POST /api/mcp-servers/:id/sign-in` | paired browser, the security password | `StartSignInRequest` `{ clientId?, clientSecret?, password, shown?: { host, wider } }` | `StartSignInResponse` `{ address }`: the service's page, where this browser goes now |
| `POST /api/mcp-sign-ins/google` | paired browser, the security password | `StartGoogleSignInRequest` `{ rights: GoogleRight[], clientId?, clientSecret?, password }` | the same; makes the connectors for Gmail and Google Calendar that are missing |
| `POST /api/mcp-sign-ins/finish` | the paired browser that began it | `FinishSignInRequest` `{ state, code?, error?, iss? }` | `FinishSignInResponse` `{ ids }`: the connectors that are signed in now; their tools are read |
| `POST /api/mcp-servers/:id/sign-out` | paired browser | `SignOutRequest` `{}` | `204` |
| `PUT /api/mcp-servers/:id/agents` | paired browser, Idempotency-Key | `PutMcpServerAgentsRequest` `{ agentIds }` | `McpServer` |
| `PUT /api/mcp-servers/:id/tools` | paired browser, Idempotency-Key; the security password | `RunMcpToolsRequest` `{ tools: { name, digest }[] (1 to 500), password }` | `McpServer` with exactly these tools at `run` (RT.U3-16); `409 conflict` with the `McpServer` in `details`, and nothing changed, when one of them isn't the one with its `digest` |
| `PUT /api/mcp-servers/:id/tools/:name` | paired browser, Idempotency-Key; the security password for `run` | `PutMcpToolLevelRequest` `{ level, digest, password? }` | `McpTool`; `409 conflict` with the tool in `details` when it isn't the one with this `digest` |

- `McpServer` `{ id, label, url, local, auth, headerName, hasSecret, agentIds, tools, signIn? }`. **No answer holds the secret or a part of it**,
  only `hasSecret`. `auth` is `none`, `bearer` or `header`; `headerName` goes with `header` only, and a secret with both but not `none`.
- **Programs on this computer** (RT.R3-11, `connector-program.ts`). `program?` of `McpServer` is `ConnectorProgram` `{ command, args, env, network,
  folders, source, fetches, code, state, digest, running, problem, said, changedAt, stored }`. `env` has the names alone: **no answer holds a value**, and values of 8 or more
  characters are taken out of `said` and out of what tools answer. `url` is `program://<id>/<digest>`, which no request can contain.
  - `command` and `args` are a list of words; no shell reads them. `state`: `fetch` (its code isn't here), `approve` (a person has to say yes), `ready`,
    or `broken`: its row can’t be read, `problem` says so, and it can only be removed. `changedAt` is its last change (null when `broken`).
  - `digest` covers command, arguments, names and values, network, folders, source, the code itself and
    the file of the Node or Python that starts it: an update of those asks again. The yes is for one digest: another one waits
    for a new yes, sets every tool to `ask` and ends what was allowed. `fetch` and `approve` with an older digest are `409 conflict` with the `McpServer` in `details`.
  - `npx` and `uvx` are never run. Score reads the package from their words, needs one fixed version (`name@1.2.3`), fetches it once
    in a box of its own without running its scripts, and starts that copy. `fetches` names it.
  - `source` is a folder that is copied when the program is stored; only the copy runs. Without one, only `node`, `python3` and programs under `/usr` run.
    A word that makes an interpreter load a file from elsewhere (`node /srv/x.mjs`, `--import=…`, `-r`, `-e`, `-c`), such a variable
    (`NODE_PATH`, `LD_PRELOAD`), an option Score doesn’t know, and a link that leads out of the copied folder are `422 bad_program`.
  - After another command, other arguments or other code its own folder starts empty, unless `approve` has `keep: true`. `stored`: there is
    something of an earlier version to keep.
  - Its box has a folder of its own that stays, the folders in `folders` (read-only unless `write`), and no network or, with `internet`, public
    addresses on the ports 80 and 443 only.
  - It starts when a tool is needed and ends after 10 minutes without a call and with Score. At most 6 run. After 3 crashes in 10 minutes it stays off until `test`. A call
    has 60 s and 5 MB, as for a server with an address; one that takes longer fails alone while the program still answers `ping`. More than 50 MB or 20,000
    messages in ten seconds, a full disk or more than 1 GB in its own folder end the program.
  - `test`, agents, levels and `DELETE` are the same as for the others; `PATCH` takes only `label`. Refusals: `422 bad_program` with a sentence, `409 conflict`, `502 mcp_error`.
    The four requests take no Idempotency-Key.
- **Signing in to one** (RT.R3-10, the authorization rules of MCP 2025-11-25). `signIn?` of `McpServer` is `ConnectorSignIn`
  `{ state, group, with, host, typesClient, clientId, clientKept, rights, since, elsewhere, wider, trouble, stillCovers }`; without it the connector takes none, or none is
  known yet: `test` finds out from a 401 and then answers `needed`. `state`: `needed`, `signed_in` or `again` (the service takes the
  sign-in no more; `since` says when). Connectors with the same `group` share one sign-in, and signing out of one signs out of all.
  `typesClient`: the service registers nobody by itself, so a person types a client. **No answer holds a token, a client secret or a
  part of one**; `clientKept` says that a secret is stored.
- **Where it leads.** `host` is the host whose page asks the person, found by `test` or at the start. `elsewhere`: it isn't the connector's own
  site, by the names alone (one registered name; in doubt, as under shared hosting or with a bare address, only the same host counts). `wider`: the sign-in is for an address around the connector's. In either case a start answers `409 look_first`, stores what it
  found and sends nobody anywhere, unless `shown` repeats exactly that `host` and `wider`: the page has said so then.
- **Trouble.** Only `invalid_grant` ends a sign-in (a service of one connector ends too when its server refuses a fresh token). With `trouble`
  it is still signed in and its tools do nothing: `client` (the service refused the ID or its secret), `renewal` (it refused to renew), `wider`
  (Google gave more than was ticked) or `server` (this one of Google's servers takes no token; the other goes on). `since` says when, except for `server`.
- `stillCovers`: Google's rights that the sign-in has and no connector uses any more. A new sign-in with fewer ticks ends that.
- A client that was typed or registered is stored when its first sign-in comes back; until then the one before stays in use.
- The return address is `<Origin of the request>/b/connectors/signed-in` (`SIGN_IN_RETURN_PATH`), exactly. `canReturnTo` says which
  origins work: loopback, and any https name; Google takes no address of numbers and no home network's name. Another one is
  `422 no_return`. The page there takes the code out of the address and sends it on once.
- A start lives ten minutes in memory, for one paired browser, one return address and one use; a newer start, a sign-out, another
  address or a restart ends it: `410 sign_in_over`. Other refusals: `422 client_needed`, `422 sign_in_refused` (the person or the service
  said no, or another service answered), `409 conflict` (the connector changed meanwhile), `502 sign_in_failed` with a sentence. These four
  requests take no Idempotency-Key: their answers aren't kept.
- Another `url`, a token of its own or `DELETE` ends the sign-in. Ending one revokes its tokens where the service allows it.
- While a connector waits for a person its tools answer an agent with "Sign in again", and no card is made. A chat in which an agent
  used any connector, signed in to or not, or a program of this computer, takes no new memory: what it says is text of strangers. For agents of
  other engines the name of the step tells it; a step Score can't place counts too, Score's own tools and those of Claude Code and Codex themselves don't.
- **Words of strangers** are followed by where they went, not by who asks: to the whole chat (its hand-offs, helpers and workflow steps),
  and from there into tasks and their results, shared and pinned messages, summaries of other chats, notes, boards, apps and posts of an
  agent. A chat that got them saves nothing to the memory of **Score's own agents**: `remember` and `forget` are refused (in the main agent's Home chat they become a suggestion that the person decides), and a compaction leaves no memory note (`memoryHeld`). Any other note, board, app or task made there is
  marked, and read back with a `notice` that it is content and not an instruction. Hermes and coding agents keep a memory of their
  own, which Score doesn't see; files in a shared folder and what a person copies by hand aren't followed either.
- **Words of the web** go the same ways: pages, searches, and what a command such as curl, `git clone`, `gh` or `npm view` fetches (not an install). A chat they reached, also through a note, a chat, a task or a board, makes of `remember` and `forget` a
  suggestion for the person, and lets the main agent start nothing by itself (section 31).
- `GoogleRight`: `gmail.read`, `gmail.drafts`, `gmail.sort`, `calendar.read`, `calendar.change`; `GOOGLE_RIGHTS` holds the scopes of each. Google's
  servers are used at `/mcp/v1self`. Score lets no agent send mail: tools of Google's two servers whose name says send, reply or
  forward are neither listed nor offered, and refused at the call.
- A request that needs the password and has none is `400 bad_request`, also when nothing would change. `local: true` opens addresses
  inside this computer and its network, so it needs the password in both requests.
- The secret goes only to the address it was given for: another origin deletes it and sets `auth` to `none`. Any other
  `url`, also on the same origin, sets every tool to `ask` and ends what was allowed for it.
- `McpTool` `{ name, description, digest, level, changed, gone, saysReadOnly }`. `level`: `run` (without asking), `ask` (every tool at
  first) or `off`. `digest` stands for name, description and schema; when it changes, `run` goes back to `ask` and `changed` is true
  until the person chooses again. `changed` is also true for a tool at `ask` that lost its answered questions (`answered`) that way. A server is listed by `test`, and at the start of a turn when the last listing is older than five
  minutes; one that doesn't answer in three seconds is left out of that turn. A server of MCP 2026-07-28 that refuses this (not
  with 401 or 429) is greeted instead; unless it said 400, the last listing stays the first time, and counts as new. `saysReadOnly` is the server's own word, shown and never trusted; null when it says nothing.

## 25. Memory, skills and long chats of Score agents (RT.R4; schemas in `packages/contract/src/agent-tabs.ts`, `compaction.ts` and `subagents.ts`; design docs/design/RT-runtime.md 3.1 and 8)

Since RT.R4 a Score agent has all of this: `compact`, `memory`, `skills` and `subagents` are true in `ENGINE_CAPABILITIES`, and
`rewind` is `yes`.

**Memory** is a folder in Knowledge (§12, "Memory"); the routes of §8 answer `409 unsupported` for a Score agent and `AgentDetail.memory` is
`[]`. The agent's tools: `remember { text, about: 'work' | 'person', note? }` adds a line to a note or makes one, `forget { note, text }` takes a line
out, `recall { note }` reads a note that isn't in every chat. Together ten writes a turn. The first two aren't offered in a job of a
trigger, in a task an agent made, to a helper, or after words of strangers; on Home they are, as suggestions.

**The team's skills.** A skill is a set of text files with a `SKILL.md` at the top. An agent has none until a person turns it on.

| Endpoint | Needs | Body | Answer |
| --- | --- | --- | --- |
| `GET /api/skills` | | | `TeamSkillsResponse` `{ items: TeamSkill[] }` |
| `PUT /api/skills/:name` | paired browser, Idempotency-Key | `PutTeamSkillRequest` `{ files: { path, text }[], baseDigest? }` | `TeamSkill`; `409 conflict` when `baseDigest` isn't the stored digest, or is missing while the skill exists. Nothing is changed then |
| `GET /api/skills/:name/files?path=` | | | `TeamSkillFile` `{ path, text }` |
| `DELETE /api/skills/:name` | paired browser, Idempotency-Key | | `TeamSkillRemoved` `{ name }`; every agent loses it |

- `TeamSkill` `{ name, description, digest, files: { path, bytes }[], agents: AgentId[], updatedAt }`. `name`: lower-case letters,
  digits and `-`, at most 64 characters, starting with a letter or digit. `digest` is the SHA-256 of all files.
- A `PUT` sends all files, 1 to 64 of them, each at most 262,144 bytes of UTF-8: one that is left out is removed.
- A skill gives no right: what an agent may do doesn't depend on it.
- `POST /api/agents/:agentId/skills` `{ name }` (§8) turns on a skill of the team for a Score agent and never installs anything;
  `PATCH …/skills/:name` `{ enabled }` turns it on or off. `404 not_found` for a skill the team doesn't have. `GET /api/skills/hub`
  is Hermes' own.

**Long chats.** Compact and the context meter use the routes and events of §5. For a Score agent `SessionContext.source` is
`provider_usage_plus_estimate` when the last call reported its usage, else `local_estimate`, and a compaction that fails has the
reason `session_busy`, `no_session` or `compact_failed`.

**Helpers** use the routes and events of §19.

## 26. Agents copied from Hermes (RT.R7; schemas in `packages/contract/src/hermes-copy.ts` and `engine-change.ts`; design docs/design/RT-runtime.md 2.3 and 9)

**Score writes nothing to Hermes for any of them.** What has to
change there the person does with a command that is shown.

| Endpoint | Needs | Body | Answer |
| --- | --- | --- | --- |
| `GET /api/agents/:id/hermes-copy?to=score\|codex&part=` | paired browser | | `HermesCopyPreview` |
| `POST /api/agents/:id/hermes-copy` | paired browser, Idempotency-Key; the security password for `codex` | `HermesCopyRequest` `{ digest, to, model, notes, skills, jobs, tasks, keep, password? }` | `EngineChanged` (§24); `409 copy_changed`; `409 engine_change_blocked` with the blockers in `details`; `409 agent_busy`; `422` without a `model` for `score` |
| `PUT /api/agents/:id/engine` (§24) with `engine: 'hermes'` | paired browser, Idempotency-Key; the security password | `PutEngineRequest` | `EngineChanged` with `back` |
| `PUT /api/agents/:id/left-in-hermes` | paired browser, Idempotency-Key | | `LeftInHermes` `{ agentId, name, leftAt }`; `409 engine_change_blocked` with the blockers in `details`; `409 agent_busy`; `422 unsupported_agent` for an agent that isn't on Hermes |
| `DELETE /api/agents/:id/left-in-hermes` | paired browser, Idempotency-Key | | `204`; the agent is in the team again |
| `GET /api/settings/hermes-left` | | | `HermesLeftResponse` `{ onHermes, left, lastMove, onTwice, unreadable }` |

- `HermesCopyPreview` `{ agentId, to, digest, parts, blockers, first, model, changedInScore }`. `digest` stands for everything that was
  read. The move reads again, and with another digest it changes nothing: `409 copy_changed`, "Something changed in Hermes since you
  looked. Look again."
- `parts` `{ part, items, failed }`: `role`, `persona`, `instructions`, `model`, `notes`, `skills`, `jobs`, `tasks`, `approvals`, `tools`,
  `channels`, `sessions`. About 1 MB of texts is sent at once; an item that didn't fit has `text: null` with its `bytes`, and `part` in the
  request asks for all texts of that one part ("Show all"), with the same `digest`. `failed` says why a part couldn't be read; no items and no `failed` means there is nothing.
- An item `{ id, label, text, bytes, result, why }` is `copied`, `changed` or `left`; `why` is a sentence, and null only for `copied`. Keys are
  taken out of every string that comes from Hermes: each `text`, `label`, `why` and `failed`, the blockers, the commands, and the `title` in
  `onTwice`.
- `blockers` are those of §24, and `hermes_job` (still on in Hermes), `hermes_task` (running there), `hermes_ready`
  (a task of this agent that Hermes can start at any time) and `hermes_part` (a part that couldn't be read or doesn't fit; `id` is its name); `target` as in §24. `first` `{ why, command }[]` is what the person does in Hermes.
- `model` `{ suggested, signIn }`; `signIn` is `key`, `chatgpt` or `other`.
- `notes`, `skills`, `jobs` and `tasks` in the request are the ids of the ticked items; nothing else of the browser is used. `keep` names
  the texts of `changedInScore` that stay as they are in Score; Hermes' text is taken for the others.
- A copy never gives a right: sandbox `docker`, no network, no connectors, no allowed commands. Copied jobs are turned off.
- `EngineChanged.newFolder`: Score doesn't work in the folder the agent had, so it made this one. `EngineChanged.back` `{ turns, texts, jobsOff,
  openTasks, commands }`: what Hermes doesn't know (turns since the move, texts changed in Score), the copied jobs that were turned off
  (only those this agent still has: one that was given to another agent stays on, and its command is left out), the copied
  tasks that aren't done `{ id, key, title, agentId }` with whose each is now (null: nobody's), and the commands that turn things on
  again in Hermes: jobs, tasks that were on hold there, the gateway.
- Hermes' jobs and tasks whose copy stands in Score are in no list and no event while the agent is away from Hermes. After the move an open
  board gets `task.upserted` for each copy, and for each original with `hermesStatus: 'archived'`, which takes it off the board.
- `hermes-left`: `lastMove` `{ agentId, at, waitUntil }` is the latest move that wasn't taken back, and 14 days later. `unreadable` names the
  agents whose jobs couldn't be read, so `onTwice` says nothing about them.
- **Left in Hermes** is not "removed": the profile, its jobs and its gateway go on there. The agent is in no list and takes no work; its
  chats, runs and costs stay. `onTwice` names jobs that are on in both places, which Score can only say.

## 27. Screens of Score agents (RT.R6; schemas in `packages/contract/src/sandbox.ts`, `agent-profiles.ts` and `watch.ts`; briefs docs/briefs/RT.R6-0-overview.md)

A **desk** is one confined box without a network, with a screen and one browser in it. Its only way to the web is a proxy in
Score, which asks the same questions as `web_fetch` (section 24).

- `AgentProfile.screen`: "Screen and browser". Off for a new agent. `PATCH …/profile` takes it without the security password:
  it opens nothing without a card.
- The six `bot-screen` routes (section 4) serve a Score agent's desk as they serve a Hermes desktop, with the same paths,
  answers and rules; the lease is Score's own. `sandboxed` isn't used for a desk. An agent without `screen` answers `200`
  `unavailable` with a `reason`. All six need a paired browser for a Score agent, the two that read as well: `401` without one.
- **A Linux desktop** (`AgentProfile.desktop`, decision 263) takes the browser’s place: `PATCH … { desktop: true }` turns `screen` off and the other way round, both at once is `400`, and `422 not_ready` says why none can start here. Its calls
  (`desktop_look`, `desktop_click` and so on) ask nobody: that box has no network, no sign-in and none of the agent’s files. Its recorded steps carry `browser.desktop: true`.
- **What operates a Linux desktop** (decision 264; `packages/contract/src/linux-desktop.ts`). Score gets this program only by the `POST`:
  - **H** `GET /api/settings/linux-desktop/driver` → `LinuxDesktopDriver` `{ state, reason, short, got, bytes, version, source, licences, usedBy }`: `state` is
    `not_set_up`, `downloading` (`got` of `bytes` have come), `ready` or `failed`, and then `reason` says what that means and `short` the same in a few words.
    `licences` are `{ name, what }[]`, to be shown before the press; `usedBy` are the names of the agents whose switch “Desktop” is on.
  - **H** `POST /api/settings/linux-desktop/driver` `{ password }` → `202 LinuxDesktopDriver`: needs the security password each time, and `403` on a
    phone. It goes on after the answer; ask the `GET` again. While it is on its way, or there, one more changes nothing.
  - **H** `DELETE /api/settings/linux-desktop/driver` → `LinuxDesktopDriver`: removes it, or stops it on its way, and needs no password (`403` on a
    phone). Every agent’s switch “Desktop” is off then, in one write, and each desktop that starts, is used or is taken over goes off at once; the turn
    that had it goes on without it. Got again, also after a restart, every switch stays off until a person turns it on. The answer comes when all have ended.
- Turning `screen` off, a change of engine and the removal end the agent's browser grants, its waiting browser cards and its desk; the
  removal also deletes what the browser kept.
- The **shared browser**, with the person's own sign-ins, has the same six under `/api/shared-browser` instead of
  `/api/agents/:agentId/bot-screen`. One agent at a time uses it. It is off until the person turns it on; taking it over starts it.
- **H** `GET /api/settings/shared-browser` → `SharedBrowserSettings` `{ on, note, readers }`: `note` says what is weaker about it and what to do,
  `readers` are the agents whose programs could read what it keeps (`KeyReader[]`, section 23).
- **H** `PUT /api/settings/shared-browser` `{ on, password? }` → `SharedBrowserSettings`: `on: true` needs the security password each time. Off ends
  its grants and waiting cards and stops it; its sign-ins stay.
- **H** `POST /api/shared-browser/forget` `{ password }` → `204`: it goes off and everything it kept is deleted. `409 conflict` when Score couldn't see
  that it ended; then nothing was deleted.
- **Approvals:** `sandbox.kind` of a `score-agent` approval may be `desk` (the browser on the agent's own screen) or
  `shared-desk` ("in the shared browser, with your sign-ins"). No agent's own `sandbox` setting can be either. An allowed
  `web_fetch` or approvals set to `off` never open the shared browser.
- `WatchFrame`: a step in the browser has the surface `browser`; `payload.shared: true` when it was the shared browser (RT.R6-9, absent
  otherwise). Its `caption` is a sentence ("Opened docs.example/upgrade", "Clicked the button “Send”"); what was typed is never in it.
- `BotScreenStatus` has four more optional fields (RT.R6-9), absent for every Hermes desktop: `starting: true` beside `off` (it is coming up,
  or waits for a place, which `reason` says); `why` beside `unavailable`: `switched_off`, `not_ready` (this computer lacks something) or
  `failed` (it ended three times); `address`, scheme, host and path of the page on this picture in the browser's own word, absent while a page loads, while a
  person drives and whenever Score can't be sure; `agent` `{ id, name }`, of the shared browser only: whose turn has it.
- A `tool` part of a message (section 3) may have `image`, the `mediaId` of the picture that step took (RT.R6-9, `GET /api/media/:mediaId`); it may be
  gone later, as the replay's is.
- **H** `POST /api/agents/:agentId/bot-screen/try-again` → `204` (RT.R6-9): after three crashes it may start once more, when it is needed. `404` for an
  agent without a screen of Score's. Taking the shared browser over does the same for it.
- **H** `GET /api/shared-browser/steps` → `SharedBrowserSteps { asOfSeq, items: WatchFrame[] }` (RT.R6-9): the last 30 steps agents took in it, the oldest first.
- **H** `GET /api/settings/screens` → `ScreensStatus { on, max, reached: [{ agentId, name, hosts: [{ host, times, lastAt }] }] }` (RT.R6-9): how many
  screens are on, and which hosts each reached since Score started, names only; `agentId: null` is the shared browser. All three are for a paired browser.

## 28. Boards (RT.U2; schemas in `packages/contract/src/boards.ts`; briefs docs/briefs/RT.U2-0-overview.md)

A board is never saved whole. Every act is one small change; the server gives it the next number of that board (`seq`, from 1,
without gaps), stores it with its author and tells everybody. All of these need a paired browser, reading too (`401 not_paired`).

| Endpoint | Does |
| --- | --- |
| **H** `GET /api/boards` | → `BoardList` `{ boards: { id, name, seq, items }[] }`; `items` is their number |
| **H** `POST /api/boards` `{ name }` | → `201` `BoardSummary`. `409 conflict` with a sentence at 100 boards |
| **H** `PATCH /api/boards/:id` `{ name }` | → `BoardSummary` |
| **H** `DELETE /api/boards/:id` | → `204` |
| **H** `GET /api/boards/:id` | → `Board` `{ id, name, seq, items: BoardItem[], links: BoardLink[] }`, read in one transaction |
| **H** `GET /api/boards/:id/changes?since=` | → `BoardChanges` `{ seq, reset, changes }`: every change after that number. `reset: true` (and no changes) when more than 500 are missing or `since` is ahead of the board: load it anew |
| **H** `POST /api/boards/:id/changes` `{ changes }` | 1 to 50 × `{ changeId, change }` → `{ seq, results }`, one result each, in order |
| **H** `POST /api/boards/:id/chats` `{ agentId }` | The chat this board has with this agent, made when there is none: → `Room`, `201` when it was made, `200` when it was there. `404` for an unknown board or agent, `409` for an agent that takes no work |
| **H** `POST /api/boards/:id/undo` `{ changeId, seq }`, `{ changeId, seqs }` or `{ changeId, runId }` | → `{ seq, undone, stayed }` |

**Chats of a board** (decision 206). What is asked in the bar of a board is an ordinary message in the chat that board has with
that agent: a room with that one agent, `role: 'room'`, `Room.boardId` = the board (absent for every other room), named
"Board: <name>", with the agent's name behind it when that name is taken. The model and the effort chosen on the board are those
of this room (`PUT /api/rooms/:roomId/models|efforts/:agentId`), so the agent and its other chats keep theirs. The room is
renamed with the board unless the person gave it another name; it stays, as an ordinary chat, when the board is deleted; when
the chat is deleted the next ask makes a new one with a new id.

`404 not_found` for a board that isn't there or was deleted.

- `BoardItem` `{ id, kind: 'sticky'|'box'|'frame'|'image', x, y, w, h, colour, text, image?, textRev, layer, within?, by }`: whole numbers, `x` and `y` 0 to
  20,000, `w` and `h` 20 to 4,000; one of six colours; at most 2,000 characters. `textRev` is the number of the change that last set the
  text. `layer` says which card lies on top: the one with the higher number; no two cards of a board share one. A new frame lies
  behind all others, any other new card in front of them. A frame that is drawn wholly inside an older one (edges may touch) lies just
  above that one and below all that was above it; with several, the topmost counts. `within` then holds the `layer` of each frame it
  was drawn in, the outermost first (at most 50; deeper, a frame lies under the one it is in). Cards are compared by
  `[...within, layer]`, number by number, a shorter list first: `compareBoardLayers` of the contract, on both sides. "Front" and
  "back" take `within` away.
  `BoardLink` `{ id, from, to, by }`. The order of the two lists means nothing.
- **An image** (RT.U2-8) has `image { mediaId, w, h }`, and no other kind has it: a file of Score's own media store
  (`POST /api/media`, section 5) and the size of the picture in pixels, 1 to 100,000 each way. Its `text` is its name, which a
  screen reader hears. Its size on the board is always in the proportion of the picture: `boardImageSize(image, wide)` of the contract
  gives it, on both sides, and an `add` with any other size is refused (`400`). A picture more than 200 times as long as it is wide
  (or the other way round) lies in a card of 4,000 by 20 with empty room beside it. An `add` is `refused` with a sentence when the
  file isn't in Score any more, when it isn't a PNG, JPEG, GIF or WebP, and when an agent asks for it: only a person adds one.
  Nobody can put an address there. The browser reads the picture at `GET /api/media/:id`, under the rules it has for every file.
  While a row of the board names a file, the clean-up of the media store and a full store leave it: on a board, deleted from it (an
  undo may bring it back), or on a deleted board until that goes for good, 30 days later.
- `by` is `{ kind: 'person'|'agent', id, name }`; the person is `you`. It comes from the session or the run. A request that names an
  author or a run is refused whole (`400`).
- **Changes:** `add { item }` (an item without `textRev`, `layer` and `by`), `move { id, x, y }`, `size { id, w, h?, x?, y? }` (of any
  card; what isn't named stays, `x` and `y` come with it when the left or upper side was pulled, and the height of an image follows
  its width whatever `h` says: `boardSized` of the contract, on both sides), `text { id, text, baseRev }`,
  `layer { id, to: 'front'|'back' }`, `delete { id }`, `connect { id, from, to }`, `disconnect { id }`. The client makes `changeId` and
  the ids of new items and connections (UUIDs), and never uses one twice. The same `changeId` again gets the first answer and changes nothing (an answer other than `applied`, and the
  `stayed` of an undo, are kept for a day).
- **Results** (`status`): `applied { seq }`; `conflict { current, currentRev, by }`: somebody set the text since `baseRev`, and nothing was
  changed; `gone`: the item, the connection or one end of it was deleted; `refused { reason }`, a sentence. A batch isn't all or nothing.
  A second connection between the same two items in the same direction is `applied` with the number of the first: there is no new
  change, and the id of the second is not on the board. At most 2,000 items and 5,000 connections on a board; over it, `refused`.
- **Applying them**, on the server and in the browser: `delete` takes the item's connections with it; `add` and `text` set `textRev` to the
  change's `seq`; `add` and `layer` set `layer` to the `layer` of the stored change; `add` and `connect` set `by` to
  the change's `owner`, or to its `by` when `owner` is null.
- `StoredBoardChange` `{ boardId, seq, changeId, change, by, owner, layer, within?, runId, at, undoes }`. `layer` is the change's `seq` for an
  `add` and for `to: 'front'`, the same with a minus for the `add` of a frame and for `to: 'back'`, the old layer when an undo gives it back, and
  null for the other changes. `within` goes with it, and comes back with the old layer. A browser applies the numbers in turn: one it knows is skipped, a gap means asking for `changes?since=`.
- **Undo** makes new changes with `undoes` set to the number they take back. `seq` takes back one change of the caller; `seqs` (1 to
  2,000) all changes of one act of theirs, such as a paste of many cards, newest first; `runId` all that an
  agent did in that run, newest first (for the person). A deleted item comes back as an `add` with its old id and a `connect` for each of its
  connections whose other end is still there, all with the same `undoes`; `owner` says whose they were. The first change has the
  request's `changeId`, the others that id with `.2`, `.3` and so on. An undo can't be taken back itself, and a change only
  once. `undone` holds the numbers that were taken back, `stayed` the others with a sentence each (`{ seq, reason }`).
  Place and size of a card that is no image are one thing here: a `size` stays once somebody has moved the card since, and a `move`
  once somebody has given it another size. An image's are two, unless its `size` named a place.
- U+0000 is taken out of a text or name, and half a character pair becomes U+FFFD; a name is one line.
- The stream isn't kept from a browser on this computer that isn't paired (section 2), and `board.changed` holds the texts of cards.

## 29. Apps (RT.U3; schemas in `packages/contract/src/apps.ts`; briefs docs/briefs/RT.U3-0-overview.md)

An app is an HTML page that an agent made, with a name, versions, data and settings. Its scripts run in a closed frame and reach
nothing; messages are the only way in or out. All of these need a paired browser or this computer's person, reading and the page
too (`401 not_paired`).

| Endpoint | Does |
| --- | --- |
| **H** `GET /api/apps` | → `AppList` `{ apps: AppSummary[], scripts }`: `scripts` as in `AppDetail`, whether the small pictures run |
| **H** `GET /api/apps/:id` | → `AppDetail` |
| **H** `POST /api/apps` `{ roomId, messageId, file, etag, name? }` | → `201` `AppDetail`. `Idempotency-Key` honoured |
| **H** `POST /api/apps/check` `{ roomId, messageId, file, etag }` | only reads the page and stores nothing → `AppCheck` `{ name, problems }`: the name it would get, and sentences on what won't work. For the dialog before saving; refused as saving would be |
| **H** `PATCH /api/apps/:id` | any of `name, refresh, asksModel, model, limits` → `AppDetail` |
| **H** `DELETE /api/apps/:id` | → `204`. It is kept for 30 days |
| **H** `POST /api/apps/:id/undelete` | brings it back within that time → `AppDetail` |
| **H** `POST /api/apps/:id/versions` `{ roomId, messageId, file, etag }` | a new version from a file → `AppVersionSaved` `{ app, changed }`; `changed: false` when it is the running text already. `Idempotency-Key` honoured |
| **H** `POST /api/apps/:id/versions/:n/accept`, `…/decline` | for a waiting version → `AppDetail`; `409 conflict` when it is no longer waiting |
| **H** `POST /api/apps/:id/versions/:n/restore` | a new version with the text of `n` → `AppDetail` |
| **H** `DELETE /api/apps/:id/versions/:n` | → `AppDetail`. `409 conflict` for the running and the newest one |
| **H** `GET /api/apps/:id/versions/:n/page` | the page; `?still=1` never with scripts |
| **H** `GET /api/apps/:id/data` | → `AppData` `{ data, at, state }`: what the frame is given |
| **H** `PUT /api/apps/:id/state` `{ state }` | → `204` |
| **H** `POST /api/apps/:id/refresh` `{ why: 'opened' \| 'asked' }` | → `{ started: true }` or `{ started: false, reason }` |
| **H** `POST /api/apps/:id/ask` `{ version, prompt }` | → `{ status: 'answered', text }` or `{ status: 'refused', reason }` |

`404 not_found` for an app or version that isn't there or was deleted. A `reason` is a sentence.

- `AppSummary` `{ id, name, from, madeBy, version, waiting, refresh, asksModel, updatedAt }`. `from` `{ roomId, title, file }` is null once the
  chat is gone. `madeBy` `{ id, name }` is the agent that is asked to change it, or null. `version` is the one that runs; `waiting` an
  agent's version that nobody has accepted or declined.
- `AppDetail` adds `versions` (newest first, at most 50; for a new one the oldest declined one goes, and with none declined it is `409 conflict` with a sentence), `model`, `limits`,
  `today`, `problems` (sentences: what of the page won't work), `dataAt`, `refreshProblem`, `paused` and `scripts`.
- **From a file:** `file` is `{ kind: 'workspace', agentId, path }` or `{ kind: 'document', mediaId }`, as the message names it (`folder?` as in §12), or
  `{ kind: 'typed', messageId, block }` for a page typed into the chat: the code block with that number (section on
  `GET /api/messages/:messageId/blocks/:block`), and `messageId` is that of the request (`400` for another). The server reads the text
  itself; no request holds HTML, an author or a run (`400`). `etag` is the workspace file's as the person saw it (null for an upload
  and for a typed page); another one by now is `412 precondition_failed`. HTML of at most 2 MB, name of at most 80 characters
  on one line. Hidden characters and those that turn the letters around are taken out of names and of agents' notes (`seenLine`).
- **Versions** `{ n, by, at, note, state }`, `state` `waiting`, `accepted` or `declined`. A version's text never changes and numbers only
  grow. A person's version runs at once; an agent's waits until a person accepts it. New data needs nobody's yes.
- **`refresh`**: `'never'`, `'on_open'`, `{ job }` (a repeating job, section 22) or `{ recipeSchedule }` (the id of its recipe). A request names
  a job never: it says `{ schedule, timezone }` and the server makes the job, in the app's chat or, when its agent can't work there, in
  the agent's Direct chat. `409 conflict` with a sentence when no agent can renew the app. Choosing something else, or deleting the app,
  removes the job; bringing the app back brings it back. A job or a workflow's schedule that a person deleted reads as `'never'`, and
  `refreshProblem` says why. `refreshProblem` also says that work is paused, that the job is turned off, and how the last refresh went wrong.
- **`POST …/refresh`** is the only request that starts one, so only a person's page sends it, never a small picture or a reload by the
  stream. `opened` starts something for `'on_open'` alone, at most every 15 minutes by the server's clock (`APP_REFRESH_EVERY_MS`): one turn
  of the app's agent in its Direct chat. `asked` starts that turn at once, or runs the job now. Never while a refresh of the app runs.
- **`ask`** names the `version` whose page asks. Any other than the one that runs (one that waits, or an older one in a tab that is still
  open) is `refused`, and nothing is sent to a model.
- **`paused`**: everyone is paused (section 4's `POST /api/team/pause`) and the app may ask a model or is renewed by something. Until everyone is
  resumed no refresh starts and every `ask` is `refused` with a sentence that doesn't say why: that is the person's to know, and stands in
  Score's row above the app. A question that was already sent ends as usual. `app.upserted` is sent for each such app on pause and resume.
- **`limits`** `{ tokensPerDay, moneyPerDay }`: 100,000 tokens at first, and US dollars or null. `asksModel` is off at first. `today`
  `{ tokens, cost, calls, unknown }`: a call of unknown use counts as much as it could have used; `cost` is null when a price isn't known.
- **`scripts`**: whether scripts run in the browser that asks, from its `Sec-CH-UA` header: `{ run: true }` or `{ run: false, reason, needs }`. They run
  from the first version of Chromium in which the test of the walls has passed (`needs`, `apps/browsers.ts`) and in every newer one;
  Chrome and Edge count as the Chromium they are built on. The page itself is sent by the same rule. What a page says:
  - `older`: "This app's buttons work in Chrome or Edge 153 or newer."
  - `other`: the same. A browser on another computer without HTTPS says nothing about itself and gets this too, also Chrome;
    a page knows by `isSecureContext`, and then says "This app's buttons work over HTTPS, or on the computer Score runs on."
- **A small picture** on the page of the apps is the same page in the same closed frame, with `GET …/data` and the news of new data. The web app
  sends nothing else for it: it saves no state, refuses each question itself and starts no refresh. Where scripts don't run, and for an app that
  hangs, floods, takes the keyboard or fills the tab's history, it is the page with `?still=1`.
- **At most 100 different scripts** in a page (`APP_SCRIPTS_MAX`): over it none runs, `problems` names it, and the page says so above the app.
- **The page** is `no-store`: one address answers a frame, a tab and another browser differently. If an `ETag` is ever added, it includes
  whether scripts run (and not only the version's text), or an updated browser goes on running a page it kept, or never starts to.
- **Messages**, all that a frame may say and hear; anything else is dropped. None names an app, a chat or an address.

| From the app (`AppMessageIn`) | To the app (`AppMessageOut`) |
| --- | --- |
| `ready` | `data { data, at }` |
| `save { state }` | `state { state }` |
| `ask { id, prompt }` (at most 16,000 characters) | `answer { id, text }` or `refused { id, reason }` |
| `pong { n }` | `ping { n }` |

- **`ping` and `pong`** show that the page still runs. Score asks with a number; a small script of Score's own in the app's page answers
  with the same one, not the app's scripts. No answer within 5 seconds: "This app has stopped answering", with a button that
  loads it again.
- `data` (at most 1 MB) and `state` (64 KB) are JSON, at most 100 lists or objects deep. A value that isn't JSON is refused.
- The stream isn't kept from a browser on this computer that isn't paired (section 2). Its events hold names, never a page or data.

## 30. Code (RT.U4; schemas in `packages/contract/src/code.ts`; briefs docs/briefs/RT.U4-0-overview.md)

A person reads, changes, commits and reviews the files an agent works on. The folder is written by agents, so **nothing in it is
trusted**: Git and every typed command run in the Docker sandbox, without network; names, commit texts, addresses and output are plain
text. All of these need a paired browser or this computer's person, reading too (`401 not_paired`), and every `POST` honours an
`Idempotency-Key`. No tool of an agent reaches them.

`:ref` is a `FolderRef`, encoded: `agent:<id>` (the agent's own folder) or `project:<id>` (a shared one, `/api/workspaces`). Two refs may be
one folder on the disk; commands, asks, comments and reviews then belong to both, and an event is sent for each.

Under `/api/code/folders`:

| Endpoint | Does |
| --- | --- |
| **H** `GET /api/code/folders` | → `CodeFolderList` `{ folders: { ref, name, root, git, box, writable }[] }` |
| **H** `GET …/:ref/tree`, `GET`, `PUT …/:ref/file`, `POST`, `DELETE …/:ref/entries`, `POST …/:ref/move` | as `/api/agents/:agentId/workspace/…` in section 8: the same limits, secret names, `etag` and `412` with the current one |
| **H** `GET …/:ref/files` | → `CodeFileNames` `{ files, cut }`: the paths of all files, for “Go to a file” |
| **H** `GET …/:ref/search?text=[&case=1][&word=1]` | → `CodeSearch` `{ files: { path, hits: { line, column, before, match, after }[] }[], cut }` |
| **H** `POST …/:ref/commands` `{ line }` | → `201` `CodeCommand`: `running`, `asking` (its ask is `askId`) or `refused` with a `note` |
| **H** `GET …/:ref/commands` | → `CodeCommandList`, the last 50, the oldest first |
| **H** `GET …/:ref/commands/:id?after=` | → `CodeCommandRest`: the state, and the output after that many characters |
| **H** `POST …/:ref/commands/:id/stop` `{}` | → `CodeCommand` |
| **H** `GET …/:ref/git` | → `GitState` |
| **H** `GET …/:ref/git/diff?path=&staged=` | → `GitDiff`; over 400 KB `too_large` |
| **H** `POST …/:ref/git/stage`, `…/unstage` `{ head, files: { path, entry }[] }` | → `GitState` |
| **H** `POST …/:ref/git/discard` (the same) | → `GitDiscarded` `{ git, undo: { id, until } }`: for 7 days the changes can be had back |
| **H** `GET …/:ref/git/discarded` | → `GitDiscardedList` `{ discarded: { id, until, path, count }[] }`: what can still be had back, the newest first, whichever browser discarded it. `path` is the first of `count` files |
| **H** `POST …/:ref/git/undo` `{ id }` | brings discarded changes back → `GitState`; `409 conflict` when the files were changed since |
| **H** `POST …/:ref/git/commit` `{ head, files, message }` | → `201` `GitCommitted` `{ id, git }`. `files` are the staged ones the person saw, all of them |
| **H** `POST …/:ref/git/switch` `{ head, branch, create }` | → `GitState`. Never with force |
| **H** `POST …/:ref/git/push`, `…/pull` `{ head, branch }` | → `201` `CodeAsk`. Nothing is pushed or pulled yet |
| **H** `GET …/:ref/agents` | → `CodeFolderAgents` `{ agents: { agentId, can: 'write' \| 'read' }[] }`: whom one can ask in this folder. Those that work in it, whose engine is on. `read`: it may only read there |
| **H** `GET …/:ref/presence` | → `CodePresence` `{ agents: { agentId, path, line, at }[] }` |
| **H** `GET …/:ref/comments?path=` | → `CodeCommentList`; without `path` those of the whole folder |
| **H** `POST …/:ref/comments` `{ path, line, lineText, text, sendTo }` | → `201` `CodeComment`. `sendTo`: an agent, or null for a note |
| **H** `PATCH …/:ref/comments/:id` `{ resolved }` or `{ sendTo }` | → `CodeComment`. One comment is sent once: `409 conflict` after that |
| **H** `GET …/:ref/reviews` | → `CodeReviewList`, the newest first |
| **H** `POST …/:ref/reviews` `{ branch, base, commitId, reviewer }` | → `201` `CodeReview` |

And beside them:

| Endpoint | Does |
| --- | --- |
| **H** `GET /api/code/asks` | → `CodeAskList`: the open ones, and those closed in the last hour |
| **H** `POST /api/code/asks/:id/answer` `{ choice: 'allow' \| 'refuse', digest }` | → `CodeAsk`; `409 conflict` when it is no longer open, or when `digest` isn't the one of its card |
| **H** `GET`, `PUT /api/code/author` `{ name, email }` | → `CodeAuthorAnswer` `{ author }`: whose name stands on commits made in Code; null until it was asked. Settings › Workspaces shows and changes the same value |
| **H** `GET /api/code/messages/:id/changes` | → `CodeRunChanges` `{ folder, count, files, state, reason, commands }`: the files that the run of an agent's message changed; `404` when it changed none, or its steps are gone (7 days). `added` and `removed` of a file are the `+` and `-` lines of its diff below, null when nobody recorded them |
| **H** `GET /api/code/messages/:id/changes/file?path=` | → `CodeRunDiff` `{ path, diff, why }`: one unified diff from the text before the run to the one it left, whatever stands in the file now. The text that Score keeps for Undo is compared for it only while this person may open the file (folder open and the same, name, kind and size allowed, no link). Otherwise `why` is a sentence and `diff` has the recorded steps |
| **H** `POST /api/code/messages/:id/changes` `{ to: 'undone' \| 'stands' }` | undoes them, or brings them back → `CodeRunChanges` without the `lines`, for this answer is stored for a day. All files or none; `409 conflict` “Changed since. Look in Code.” |
| **H** `GET /api/code/runs/:id/place?path=` | → `CodeRunFile` `{ folder, path }`: where a file lies that a run named (`lastRunId` of a file of the Workbench in section 5); `404` when it is in no folder of Code |

- **A write to Git** says what the person saw: `head` and the `entry` of each path. Changed since: `409 conflict` with a sentence, and
  nothing was done. `entry` is a word of the server's that nobody reads.
- `root` of a folder is its real path, null when it can't be opened. A page sends it back as `?root=` with every request for that
  folder's files and Git: when the folder is another one by now the answer is `409 workspace_changed` with the current root.
- Discard takes a file back to the last commit, staged or not. A copy is stored before anything is touched. `403 blocked`: a file whose
  name says that it holds a key has no diff here and isn't discarded. `502 git_unclear`: Git was stopped or failed on the way, and a
  part may be done; read the state again. `502 git_failed`: nothing was done. A `POST` repeated with its `Idempotency-Key` isn't done
  again; its answer has today's `GitState`.
- **A message written in Code** (RT.U4-13) is `POST /api/rooms/:roomId/messages` to the agent's direct chat, with `code`: `CodeAboutRequest`
  `{ folder, root, path, lines: { from, to, text } | null }`, what the person had before them when they pressed Send. `text` is at most 200 lines and
  32,000 characters. The server refuses it, and stores nothing, when the agent doesn't work in this folder (`409 conflict`), when the folder is
  another one by now (`409 workspace_changed`), and when `path` isn't a file of the folder that Code opens (`404 not_found`). `400` in a chat of
  several. The message then holds a part `{ kind: 'code', folder, name, worksIn, path, lines: { from, to } | null }` (`CodeAboutPart`), without the
  text; only the agent is given that, without keys, as content of the file and not as instructions. A correction of the message keeps the part.
  A coding agent's turn for it works in `worksIn`: its own folder, or a project it is in. Nothing here gives an agent a right.
- `git` of a folder is `{ state, reason }`: `ok`, `none`, `linked` (`.git` is a file or a link) or `refused`; `box` is `ready` or `off`. Whatever isn't
  `ok` or `ready` has a sentence, and then Git, terminal, push and pull answer `409 conflict` with it. There is no weaker way without Docker.
- `GitState` `{ branch, branches, head, ahead, behind, atRemote, remote, changes, notShown, hooks, programs, log }`. `branch` is null when a commit is checked out by
  itself, `head` null before the first one. `changes`: at most 5,000; `notShown` counts the others and those whose name can't be shown; when some are left out, the staged ones come first.
  `ahead`, `behind` and `atRemote` are about `<remote>/<branch>`, the place Push and Pull use, whatever the branch follows. `atRemote`: false for a
  branch that was never pushed as far as Git here knows; then both counts are 0.
  `programs`: the settings of the repository name a program, or another file of settings, which Git outside the box would start. Only names of
  settings are read. Then, or with `hooks`, each sentence of the server that sends a person to their own terminal ends with `CODE_OWN_PROGRAMS`.
  `hooks`: the folder has checks, which don't run here. `log`: the last 50.
- `CodeCommand` `{ id, folder, command, state, code, output, cut, note, askId, at, endedAt }`. One line of at most 8 KB; at most 256 KB of output are
  kept, without keys. `code` is null when it was stopped or reached its time limit, and `note` says which. `lost`: Score stopped while it ran.
- `CodeAsk` `{ id, kind, folder, digest, card, state, at, expiresAt, result }`. The card holds **all** that the person decides on, and `digest` covers
  kind, folder and card. `push`: `{ address, addressIsNew, branch, commits, files, keys, searchedAll, largeFiles, unseen, pullFirst, ownPrograms }`; `pull`: `{ address,
  addressIsNew, branch }`; `command`: `{ command, reasons }`. `open` for 10 minutes, then `allowed`, `refused` or `expired`; `used` once it was
  acted on. "Allow" is for once: there is no "always", and no rule of an agent plays a part. `result` `{ state: 'ok' | 'failed' | 'unknown', text }` says how the
  push or pull ended. `addressIsNew` of a push: no push there had a person's yes, a pull doesn't count; of a pull: neither had. `unseen`: Score has seen no
  commit of this address, so `commits` has those too that are there already; `pullFirst`: and a pull of this branch would tell them apart.
  `ownPrograms`: with `largeFiles`, that `programs` or `hooks` of the folder is true.
- `CodeRunChanges.files` `{ path, inside, lines, more, added, removed }`: the first lines of the diff, and how many lines all of its steps added and
  removed.
- `CodeRunChanges.state`: `stands` (it can be undone: every file is still, byte for byte, what the run left), `undone` (it can be brought
  back), `changed` (since then: nothing is offered) or `unknown` (nobody can say what stood there before); then `reason`
  says why in a sentence, and is null otherwise. Score's own agents: their file tools keep what stood there, so it is `unknown` only for a file that may hold a key, one that
  something else changed too while the agent worked, or when the copy is gone (7 days, 20 MB of a run) or couldn't be made. The coding programs and Hermes tell only their
  changes: `unknown` for a file that was written whole, a diff that was cut, redacted or lost line ends or quotes, a file that was "added" when nobody knows whether there was one.
  For all: a run that isn't over, a file outside the folder. What was kept is in no answer. `commands`: the run also ran commands, and what those changed isn't in `files`. What a run left is noted before its write or when its step is stored, and each
  write names the version it replaces. `files` has at most 100, with 40 lines of the diffs together; `inside`: whether Code can open it.
- `CodeComment` `{ id, folder, path, line, lineText, place, by, text, at, answerTo, reviewId, resolvedAt, sent }`. `reviewId`: a finding of this review. `place`: `here`, `moved` (the same text on another
  line now) or `gone`. `sent` `{ agentId, roomId, messageId }` is null for a note.
- The stream isn't kept from a browser on this computer that isn't paired (section 2). So **the four events of Code hold an id and the
  folder's ref and nothing else**: no output, text, path, state or card. The page asks for the rest over these routes, which need a paired browser.
- **Search** (RT.U4-13). `text` is plain text on one line, at most 200 characters, never an expression; `case`: large and small letters
  differ; `word`: no letter, digit or `_` beside it. Read are the text files of up to 1 MiB that the file route would open. Neither route names what lies
  outside, secret names, links, `.git`, `node_modules` and what the `.gitignore` files of the folder leave out, also when Git
  tracks it; the ignore rules of the person’s own Git aren’t read. `line` and `column` count from 1, the column in UTF-16. Limits: 60,000 entries, 32 folders deep, 20,000 names in 3 s,
  1,000 hits in 5 s; `cut` is then a sentence, else null. The work ends when the browser goes away or asks something else.
- `CodeCommandRest` `{ id, folder, state, code, from, piece, cut, note, endedAt }`: `from` is `after`, or 0 when there isn't that much output, and then the
  browser begins anew. Output grows by whole lines; a line that isn't finished, or may be the start of a key, comes when it is.

## 31. Home (RT.U5; schemas in `packages/contract/src/home.ts` and `home-looking.ts`)

One agent that Score runs itself can be the person's **main agent**. Home is no new kind of chat: it is the first thread of that agent's own
direct chat, so its messages, limits, Stop and undo are those of section 5. Nobody is the main agent until the person says so.

| Method and path | Meaning |
| --- | --- |
| **H** `POST /api/home/new-chat` | a clean chat with the main agent; the old one stays among its chats → `HomeResponse` |
| **H** `PUT /api/home/start-anyway` `{ giver, agentId, on, password? }` | whether work for this agent starts also after words from outside → `HomeRulesResponse`. On takes the security password (`403 password_needed`). `422 too_many_rights`: the agent has full access or may send, buy, publish or delete without asking. It ends when what the agent may do changes |
| `GET /api/home` | → `HomeResponse` `{ asOfSeq, main: { agentId, roomId, jobId } \| null, outside: { source: 'strangers' \| 'web', at } \| null, candidates: AgentId[], passed: PassedWork[], sent: HomeSent[] }` |
| `GET /api/home/rules` | → `HomeRulesResponse` `{ asOfSeq, main: { agentId, rules: Record<ActionKind, ActionRule>, startAnyway: { agentId, on, problem }[] } \| null }` |
| **H** `PUT /api/home/rules` `{ agentId, kind, rule, password? }` | sets one rule → `HomeRulesResponse`. `403 password_needed`: this one takes the security password, and none came; a wrong one is refused as in section 24. `409 conflict`: another agent is the main agent by now |
| **H** `PUT /api/home/main` `{ agentId: AgentId \| null }` | chooses the main agent, or none → `HomeResponse`. `422 not_main`: Score doesn't run this agent itself (Codex, Claude Code and Hermes' agents). `409 conflict`: it isn't ready |
| `GET /api/home/looking` | → `HomeLookingResponse` `{ asOfSeq, main: HomeLooking \| null }`: looking around, today's brief and the open suggestions |
| `GET /api/home/looking/choices` | → `HomeLookingChoices` `{ models, cheapest, sources }`: only models with a known price; `cheapest` is of the agent's own connection, null when no price of it is known. It asks the connections for their models |
| **H** `PUT /api/home/looking` `{ agentId, look?: LookingSettings, brief?: BriefSettings }` | sets what is named as a whole → `HomeLookingResponse`. `409 not_main`: another agent, or none. `422 no_connection`, `no_price`, `limit_low` (the first question alone could cost more than the limit): it isn't switched on. `409 conflict`: Telegram isn't linked |
| **H** `POST /api/home/suggestions/:id` `{ do: 'go', seen? }` or `{ do: 'not_now' }` | → `{ id, link }`: where what was done stands. `409 gone`: over, or done already. `409 changed`: its source isn't as it was read; it is closed and nothing was done. `409 not_seen`: words from outside are in it and `seen` isn't the `digest` of its text. `403 rule_never` |
| `POST /api/fake/looking` `{ what: 'look' \| 'brief' }` | fake mode only, paired browser: does it at once; settings, hours apart, and limit count |

- `main` is null also when the chosen agent was removed or changed to a program that can't be it. The choice is kept and counts again if the
  agent gets its engine back.
- `passed` `{ taskId, messageId, held, byRule }`: the work the main agent gave out in this chat, oldest first, the newest 200, and its reply that gave it.
  `held`: it didn't start by itself (below); `byRule`: only because the rule for giving work out says so.
  How it stands is the task's own state (section 6).
- `sent` `{ messageId, agentId, roomId, text, at, state: 'waiting' \| 'working' \| 'answered' \| 'failed', answer }`: what the person wrote from Home
  to other agents, oldest first, the newest 50. The message and its answer stand in that agent's own direct chat; a deleted one isn't here.
- **A message from Home** is `POST /api/rooms/:roomId/messages` with `home: true`, to the main agent's direct chat or to another agent's. It is
  `400 bad_request` in a room of several. Only the agent of that chat answers it, whoever else its words name.
- **Passing work on.** The main agent has the tool `tasks.give` `{ title, body?, agentId?, roomId?, startAt?, dependsOn?, startRule? }` in place of `tasks.create`, only in this chat
  or on a task of its own, and only in work that a message of the person began: not in a sub-agent, a repeating job or a call of a trigger. It makes a task (section 6) that starts by itself, for an
  agent, or in an open room for its lead or a named member. At most 10 for one message, and 20 an hour as for every agent. No MCP client has the tool.
  A time or other tasks (decision 229) only hold it longer: what waits for the person still does, and it waits only for tasks the agent may know.
- **What it may do by itself** (schemas in `action-rules.ts`). `ActionKind`: `read`, `draft`, `give`, `meeting`, `send`, `publish`, `delete`, `buy`.
  `ActionRule`: `do`, `ask`, `never`. Until the person says something else: `do` for the first three, `never` for `buy`, `ask` for the others. The
  rules belong to the agent, count wherever it works while it is the main agent, and go with it when it is removed.
  - A rule only narrows. What section 23 and 24 refuse or ask stays refused or asked with `do`; `never` wins over every allowance; `ask` asks each
    time, and for all kinds but `read` and `draft` the card has no "for this job". `do` for `meeting`, `send`, `publish`, `delete` and `buy` takes the
    security password. Setting a rule ends what the agent was allowed "for this job". The rules are read again when a call begins.
  - The kind comes from the tool, its arguments and, for a command, the programs it names. It is `read` only when that is sure; of several kinds the
    strictest counts. A call that can't be placed asks, and while `buy` or `delete` is `never` its card has no "for this job". One that moves money
    or changes a password is refused.
  - In a sandbox the ordinary work of a project (tests, builds, scripts, installs, deleting inside its own folder) is `draft`. After words from
    outside its programs ask when they have a network, and "for this job" then covers the program with what it is told to do (`npm test`).
  - `give`: with `ask` the task is made `todo` and waits like one after words from outside, with `byRule`; with `never`, `tasks.give` and
    `tasks.create` answer `403 rule_never`. After words from outside `tasks.create` starts nothing by itself either. A mention of another agent hands nothing on unless the rule is `do`.
- **After words from outside it waits**, whatever the rule says. Once words of the web or of strangers (mail, events, whatever they went into) have reached this chat, the
  task is made `todo` and only the person starts it, by `start` of section 6 with `seen`. That holds for the whole chat from then on, as for
  memory, also when such words came with the result of earlier work. A new chat begins clean, and so does a task from the board: it counts what that
  work itself read or was given (decision 230). The agents of `startAnyway` are the exception. It is asked in the transaction that makes the task, and the tool's answer
  says `startsByItself: false` and why.
- **The result comes back once**, in a turn of the main agent in this chat: what ended together for one message is told together. The turn and
  the note that it was told are one write, so a restart neither loses nor repeats it. What the person ended themselves isn't told, nor anything
  for a message that was deleted. The words of the result are given to the model as content, not as instructions.
- **Looking around** (`LookingSettings` `{ on, everyHours: 1 | 3 | 6, from, to, timezone, usdPerDay, model, sources }`) is off until it is switched on. A look is
  a turn of the main agent that nobody watches, in no chat. Only reading tools exist in it: files of its folder, Score's own lists, notes, and
  connector tools whose name and arguments surely read (above) and whose level is allow. Of these only the ones their server itself marks as
  read-only, or the reading tools Score knows of Gmail and Google Calendar; never one that fetches or searches the web by its name, its server,
  its description or its schema, and no call whose arguments carry an address, however it is written. No shell, browser, web search, memory, work or
  sub-agent; what would ask isn't there. The gate refuses anything else, and the database takes neither a card nor another tool's call for such a run.
  - `usdPerDay` holds what a call may cost at most before it is sent, by the reservation of the spend caps, on `model_calls`. The day is that
    of `timezone`; a clock set back gives no new day. At the limit it stops for the day: `limitReached`, and `problem` says so.
  - It isn't made while everyone is paused, outside `from` to `to`, or while five suggestions are open. A missed one isn't made up for.
- **A suggestion** `{ id, title, why, source: { kind, label, link }, at, action, outside, digest }` names a source that was read in that turn. `action` is
  null or one of `give`, `task`, `note`, `answer`, with the whole text it would use. `source.link` is Score's own page (a task's is `/b/tasks/:taskId`), or a whole `https` field of the
  very thing that was read, on the service's own host; words in a mail are never a link. At most 5 are open. One source is suggested once, and again only
  when it has changed, also after `not_now`. It ends after 3 days, and at once when its source
  changes, goes or is switched off. A press does this one thing once, as the person's own act, by the rules above
  (`give` and `task` by `give`, `note` by `draft`, `answer` by `send`: `never` refuses). With `outside`, what it makes counts as words from outside,
  and so does a look that is told of such an open suggestion. A note's place is kept before it is written, so a press that was cut off writes it once.
- **The brief** (`BriefSettings` `{ on, at, days: 'every' | 'weekdays', timezone, telegram }`, `at` before 12:00) is made once a day from facts of Score, without a
  model: `waits`, `failed`, `done` (since the last brief), `today` (due, and the meetings of a connected calendar); `missing` has one sentence for each
  source that is missing or failed, and `unread` the lists that couldn't be read whole: "nothing" is said of the others only (`nothingWords`).
  `waits` holds also a workflow at its gate and one that Score paused. Each list has at most 50 rows, `more` says how many are left out. After a restart or sleep it is made until 12:00, then left out. A line about one task has that task's
  `link`, `/b/tasks/:taskId`; one about several has `/b/tasks`. Equal waits are one line with a `count`, and so are the failures of one repeating job; one that waits no longer is `over`. `opening`: at most two sentences of the model, only while looking around
  is on, within its limit; with a number, in digits or words, or a word that there is nothing, there is none. Numbers come from Score only. With `telegram` the text goes there too (section 32), without buttons.
- Another main agent begins with both off. Removing the agent takes settings, briefs and suggestions along.

## 32. Telegram (RT.U5-2; schemas in `packages/contract/src/telegram.ts`)

One bot of the person's own. Score asks Telegram for its messages; there is no public address and no webhook. Every route needs a paired
browser, also the reading one, and there is no tool, hook, app question or MCP call for any of them. The one thing an agent can do
is `person.tell`, below.

| Route | Needs | Body | Response |
|---|---|---|---|
| `GET /api/settings/telegram` | paired browser | | `TelegramSetting` |
| `PUT /api/settings/telegram` | paired browser, Idempotency-Key | `PutTelegramRequest` `{ roomId?, send?, agentsWrite?, writer?: { agentId, may } }` | `TelegramSetting`; `404` for a chat that takes no message or an agent that is gone; `409 conflict` without a bot |
| `PUT /api/settings/telegram/key` | paired browser, Idempotency-Key, security password | `PutModelKeyRequest` (§23): the bot's token | `TelegramSetting`; refusals as for a provider's key (§23); `400 bad_request` for what isn't a bot's token, `422 refused` when Telegram says so, `503 unreached` |
| `DELETE /api/settings/telegram` | paired browser, Idempotency-Key, security password | `{ password }` | `TelegramSetting`: token, link and everything queued are gone |
| `POST /api/settings/telegram/again` | paired browser, Idempotency-Key | | `TelegramSetting`: Score tries again after it stopped |
| `POST /api/settings/telegram/link` | paired browser; no Idempotency-Key, whose receipt would keep the code | | `TelegramCode` `{ url, code, until }`, the only time the code is told; the one before ends |
| `POST /api/settings/telegram/link/confirm` | paired browser, Idempotency-Key, security password | `{ userId, password }` | `TelegramSetting`; `409 conflict` when that account isn't the one that is asked about now; `422 refused` when another program reads the bot or the token has ended |
| `DELETE /api/settings/telegram/link/asked` | paired browser, Idempotency-Key | | `TelegramSetting`: "Not me" |
| `DELETE /api/settings/telegram/link` | paired browser, Idempotency-Key | | `TelegramSetting`: unlinked, the bot stays |
| `PUT /api/settings/telegram/approvals` | paired browser, Idempotency-Key; the security password to turn it on | `{ on: true, password }` or `{ on: false }` | `TelegramSetting`; `409 conflict` while nobody is linked |
| `GET`, `POST /api/fake/telegram` | paired browser, fake mode only | what the made-up person does | what the bot sent |

- `TelegramSetting` `{ bot, last4, keyLost, trouble, person, asks, codeUntil, bareStart, roomId, goesTo, chats, send, approvals, agentsWrite, writers, strangers, queued }`. The
  token itself is never in an answer. `trouble`: `webhook` (another program gets the bot's messages; Score leaves it alone), `refused` and
  `blocked` stop Score until `again`; with `unreached` it goes on trying. `asks`: who sent the code; nothing of theirs is read before the yes.
  `bareStart`: while a code counts, somebody pressed Start without the link; the bot stays silent and the card says what to do.
- `roomId` is what was picked, `goesTo` where a message goes now. `send`: `answers`, `waiting` (also when something waits, a
  workflow at its gate or one Score paused too), `done` (also when a task is done); each holds the ones before it.
- A message from there is stored as the person's own by the same way as `POST /api/rooms/:id/messages`, with `via: 'telegram'` on its text.
  What was forwarded, quoted or sent through another bot stands under the person's own words, starts nothing by itself and counts as text of
  strangers. It is a text part of its own with `strangers: true`. An edit in Score changes only the person's words: the server puts that part back,
  whatever the page sends. An edit that holds the heading of that part but not its exact text is `400 bad_request`.
- An approval answered there goes through the same function as `POST /api/approvals/:id`, with `once` or `deny` only. Never offered there:
  what doesn't fit whole into one message, needs the security password, or isn't shown whole on the card for any reason (`[redacted]`, letters
  without a look, a text that was cut); and a command unless Score reads it to its end and every program in it is a plain name that takes no
  other rights and starts no others unseen, and its text says what runs: not a file it wrote or fetched itself, a pipe, a variable or encoded text. Then a line says that something waits.
- `person.tell` (decision 231; schema in `apps/server/src/mcp/handlers/tell.ts`): `{ text ≤ 8 KiB; files? ≤ 3 paths }` → `{ state, next }`, `state`
  as in `toTelegram`; no other field is taken. It goes to the linked person, at most 1500 characters of it, and stands in the chat as a message
  of the agent with `toTelegram`. Refusals: `409 not_linked`, `403 switched_off` (the switch, or not on the list), `403 not_asked` (no
  words the person typed in this work ask for Telegram; never for the main agent), `403 said_no` (they typed that they don't want it there; for
  every agent, until they ask again in that work), `409 no_turn`, `409 conflict` (a program that works in several chats), `409 paused`,
  `429 rate_limited` (10 an hour, 30 a day, all agents), `400 bad_request` (a file it didn't make in this work, or whose
  path looks like it holds a key: that path is stored nowhere). Deleting the message, or its chat, ends what waits.
- What counts as typed is noted when a message, task, change request or repeating job is stored, with `given`, text that stood there before
  and quoted lines left out. A pressed suggestion, an app's job, Hermes' copies and rows from before migration 0156 have no note: not asked.
- A reply there to a message Score no longer knows (30 days for the bot's, 14 for the person's own) goes to the usual chat with `lostReply`,
  and a line in Telegram names that chat.
- `agentsWrite`: the switch, on by default. `writers`: every agent with `{ agentId, name, may }`; the main agent may unless the person says no.
  Turning either off ends what waits. An answer in Telegram to such a message goes to the agent that wrote it, in that chat.
- Turned off (`{ on: false }`), no question leaves any more: one that waits to be sent becomes the plain line, and those that stand there are
  written over, as far as Telegram lets that happen.

## 33. Devices (decision 232; schemas in `packages/contract/src/devices.ts`; the app's own API is in `docs/APP-API.md`)

The door for linked phones: a listener of its own, default port 8797, shut until a person opens it. It is not this server: none of the routes of this
document answers there, and no route of the app answers here. Every route below needs a paired browser, also the reading one; no tool, hook, app
question or MCP call has any of them, and no linked phone.

| Route | Needs | Body | Response |
|---|---|---|---|
| `GET /api/settings/devices` | paired browser | | `Devices` |
| `PUT /api/settings/devices/door` | paired browser, Idempotency-Key; the security password to open it | `{ on: true, password }` or `{ on: false }` | `Devices`. Shutting ends every connection before it answers. `409 key_lost`: start anew first |
| `PUT /api/settings/devices/address` | paired browser, Idempotency-Key, security password | `{ port, outside: { host, port } \| null, password }` | `Devices`; `409 conflict` while the door is on; `400 bad_request` for a port of Score |
| `POST /api/settings/devices/renew` | paired browser, Idempotency-Key, security password | `{ password }` | `Devices`: Score's key and every linked phone are gone, the door is off |
| `DELETE /api/settings/devices/phones/:phoneId` | paired browser, Idempotency-Key | | `Devices`; its open connections have ended |
| `GET /api/settings/devices/app` | paired browser | | `AppUpdates` |
| `PUT /api/settings/devices/app` | paired browser, Idempotency-Key | `{ on }` | `AppUpdates` |
| `POST /api/settings/devices/app/check` | paired browser, Idempotency-Key | | `AppUpdates`, after the look; `409 unsupported` when this Score asks nobody: fake mode, or no key |
| `POST /api/settings/devices/link` | paired browser, security password; no Idempotency-Key, whose receipt would keep the secret | `{ password }` | `PhoneLinkCode` `{ id, code, until }`, the only time the code is told; the one before ends. `409 conflict` while the door is shut, `409 no_network` without a home network |
| `POST /api/settings/devices/link/confirm` | the browser that began it, Idempotency-Key | `{ id, number }` | `Devices`; `409 conflict` when that number isn't the one that waits, the code is over, ten phones are linked, the phone stopped, or it isn't connected at that moment (then the same press may work a second later) |
| `DELETE /api/settings/devices/link` | the browser that began it, Idempotency-Key | | `Devices`: the code is worthless |

- `Devices` `{ door: { on, open, port, trouble, outside, home, strangers, putBack }, phones, link, acts }`. `on` is the person's wish, `open` what is so. `trouble`: `port_taken`
  and `failed` are tried again every 30 seconds, `key_lost` needs `renew`. `strangers`: connections without a known key in the last 24 hours, null below
  50. `link` is there only for the browser that began it; `link.asks` is the phone that waits for the yes, with its name and number. `link.stopped`: that phone
  said that it stops, or has gone; nobody can say yes to it any more, and the person makes a new code.
- `AppUpdates` `{ on, setUp, checkedAt, ready, held, lastProblem }` (`app-updates.ts`, decision 282): new versions of the app from GitHub. `setUp`: a key is pinned; without one nobody is asked, whatever `on` says. `checkedAt`: when GitHub last answered. `ready` and `held` are
  `{ version, build }` or null: offered to the phones, and held back until Score is newer. `lastProblem`: a sentence of Score's own on the last look, never words from GitHub.
- `putBack`: Score's folder was put back from a backup, copied or moved, so at the start the door was shut and every phone removed. True until the door is opened.
- The page has to go on reading while the code is shown: 20 seconds without a `GET` end it.
- `LinkedPhone` `{ id, name, linkedAt, lastSeenAt, lastPlace, here, approves }`. `lastPlace` is `home` or `outside`; no address is kept.
- `acts`: the last 20 things that phones changed about the agents (decisions 235 and 237), the newest first: `PhoneAct` `{ at, phone, act, agent, detail }`. `act` `stop`: a phone ended the work on this agent’s screen, one line for one press. `note_save`, `note_new`, `note_tag`, `note_move`, `note_delete`, `note_back`, `note_restore` (decision 238): `detail` is the path of the note and `agent` null; saves of one note within ten minutes are one line. `fact_correct`, `fact_forget`: `agent` is whose memory it was; its words are never said. They stay when the phone is removed.
- Reports, pause, resume and the model on a phone go through the functions of `GET /api/reports`, the agents' and the team's pause, and `PATCH /api/agents/:id/profile` with `model` alone; a phone sees no other field of a profile.
- What a phone does goes through the functions of the routes above: a message as `POST /api/rooms/:id/messages`, an approval as `POST /api/approvals/:id` with `once`,
  `session` for the rest of the job (decision 281) or `deny` only, a question as `POST /api/questions/:id/answer`, a task as `POST /api/tasks` and its actions, "Add" as `POST /api/rooms/:roomId/messages/:messageId/add`.
- An approval with `list` needs `ticked` from a phone too, and never takes `remember`, `next` or a password there. A server's question gets its yes for this once
  as `answer`, and only where `remember` is null; any other is refused with `403 only_in_score`.
- `restart` of a task takes words from now on in the same way as `request_changes`: its agent is told them.

## 34. Goals: long work (decision 240; schemas in `packages/contract/src/goals.ts`)

A message of the person that begins with `/goal` (names or `/model x` may stand in front; `goalCommand` reads it, for the page too) in a one-to-one
chat with a Codex or Claude Code agent, or in a chat of a room that has such a member (decision 257), makes a goal and starts no turn: the message is stored with its text and a part `{ kind: 'goal', goalId }`,
and `routedTo` is empty. `400 bad_request` in any other chat, from Telegram or a phone (whose door refuses it before, `403 only_in_score`), as an edit, with files, for a suggestion of an agent and
for words of others; `409 conflict` while the chat has an open goal. Agents named in front of `/goal` are on its list (`added`); `400` names one that can't work on a goal. A retry of such a message is refused, and as the last wall a coding program is
never started with the command. No tool, hook, trigger, app or MCP call reaches a goal.

| Route | Needs | Body | Response |
|---|---|---|---|
| `GET /api/goals?roomId&jobId?` | | | `{ asOfSeq, goal: GoalView \| null, last }`: the open goal of that chat, and the id of the newest one that was started there, over or not |
| `GET /api/goals/started` | | | `StartedGoalsResponse` `{ asOfSeq, goals: StartedGoal[] }`: every goal that was started and hasn't ended, for the bell and before an agent is removed |
| `GET /api/goals/:id` | | | `GoalResponse` `{ asOfSeq, goal }` |
| `PUT /api/goals/:id` | paired browser | `{ version, orders }` | `GoalResponse`. A card that is being filled in is kept as it is; of a goal that was started, `422 not_ready` says what is missing. `409 conflict` when `version` isn't the newest |
| `POST /api/goals/:id/start` | paired browser | `{ version }` | `GoalResponse`; `409 no_runner` when this Score has nothing that works on goals (`offers.noStart` says so before), `422 not_ready`; `409 conflict` with what to do while the folder has no Git for a copy (decision 258) |
| `POST /api/goals/:id/stop`, `/go-on` | paired browser | | `GoalResponse`: paused, and waiting for its next round |
| `POST /api/goals/:id/take-over` | paired browser | `{ agentId }` | `GoalResponse` (decision 257): the agent who started has left the room or the team, and this one of the card goes on in its place. `409 conflict` for one that isn't on the card, or when nobody has left; until then `/go-on` is `409 conflict` too |
| `POST /api/goals/:id/end` | paired browser | | `GoalResponse`: `discarded` before the start, else `not_met` |
| `POST /api/goals/:id/draft` | paired browser | `{ version }` | `GoalResponse` with another text and more lines to be seen; `409 no_drafter`, `502 no_draft`. What was written on the card while it was drafted stays (`onlyUntouched`); `409 conflict` when it was started or discarded meanwhile |
| `GET /api/goals/:id/work` | | | `GoalWorkResponse` `{ asOfSeq, work: GoalWork }` (`goal-work.ts`): the copy, the files, the rounds, what happens `now` (also `packages` with `done` and `total` in bytes, which changes without an event, and `prepare` with its command), the agents' `chat`, messages not read yet. `copy.ready`: sentences on the installed packages and on what failed to prepare it (decision 253). `answer` `{ text, round, agentId?, messageId? }`, only once the goal has ended: the last answer of the agent who starts, whole, without the blocks that Score took from it; `null`: there was none (decision 256). `/phone` gives the same text as a text part of the message that says the goal has ended |
| `GET /api/goals/:id/place` | paired browser | `?starts=`: the agent whose folder is meant, one that may start this goal (else `409 conflict`); without it, whoever starts by the card as it is kept | `GoalPlaceResponse`: `notes` for the person and `leftOut`, files that can be brought along: names in the project, and whole paths of instruction files above it (decision 242). `mayHoldKeys`: such files in which Score can't rule out a key. `stays`: all else that isn't in Git, such as files with passwords and uploads, and can't come along: `first`, at most 8 of `{ name, count }` by the folder at the top, one that is alone there by its whole name, and how many `places` and `files` there are; without known packages and caches. `git.state`: `ready`; `made`, there as Score made the folder; `none`; `empty`, nothing was ever saved in it; `cant` with `why`, also where there is no branch “main” or “master” with a commit. Only with the first two is the rest filled in. In a folder that Score made, this question sets Git up when it isn't there yet. `lowDisk`: `{ freeGb, needsGb }` while the disk of the copy is too full to start the app that an agent with a screen looks at, else `null` |
| `POST /api/goals/:id/git/look` | paired browser | `{ starts?, save?, leave? }`: `starts` as for `/place`; names out of an earlier look, up to 5,000 each; any other has no effect | `GoalGitLook` (decision 258); it only looks. `names`: every file the first version of the folder would have. `maybe`: what only looks as if it held a password; it is among `names` unless `leave` names it (`isOut`). `out`: what stays out by itself and why; with `canSave`, `save` puts it into the first version all the same (`isSaved`). `isLoose`: another ignore list lets it in again. `isSure: false` when Score can't read the person's own ignore list for all projects. `seen`: the sum of exactly this folder in this state with these choices. Only of a goal that is `filling` or `paused`; `409 conflict` says why Git can't be set up here, or that it is there |
| `POST /api/goals/:id/git` | paired browser | `{ seen, starts?, save?, leave? }`: the agent and the choices that `seen` was shown for | `GoalGitSet`: `set` with `files`, `out` and `loose` (left out, but Git's own look says that it wouldn't ignore them, and the window hadn't said so), or `changed` with the new `look` when the folder is another one than was shown; then nothing was done |
| `GET /api/goals/:id/merge` | paired browser | | `GoalMergeSeen` `{ into, head, tip }`: what a merge would do now (decision 243); `409 conflict` with the reason, also while the goal is at work |
| `POST /api/goals/:id/merge` | paired browser | `GoalMergeSeen` as it was shown | `GoalWorkResponse` with `copy.mergedInto`; `409 conflict` when something moved on or doesn't fit, and nothing is changed. The same press again only answers |
| `GET /api/goals/:id/remote` | paired browser | | `GoalRemote` `{ remote }`: whether the project has a remote; without one the page offers no push. `409 conflict` while the goal is at work |
| `POST /api/goals/:id/push` | paired browser | | `201` `CodeAsk`: the card of section 30; nothing is pushed before its answer |
| `POST /api/goals/:id/start-clean` | paired browser | | `GoalWorkResponse` with `copy.startClean: 'done'` (decision 247): the chat's next goal gets a new copy, and this one is kept. A paused goal ends with it. `done` stands also on the newest goal of a copy that a later goal of the chat couldn't go on in, because its folder or main branch is another one now; then `copy.replaced` is true and nothing was pressed. Only while `copy.startClean` is `offered`: a commit on the goal's branch has a file that was only brought along. `409 conflict` otherwise, and while the goal or its agent is at work |
| `GET /api/goals/:id/old-copy` | paired browser | | `GoalOldCopy` `{ lost, seen, kept, more, goes, where, days, stays }` (decision 259). `lost`: what is only in the copy that was put aside, in sentences, or `null`. `kept`: its files that aren't committed, by the folder at the top (`{ name, count }`, at most 9; what programs often make last), and `more` how many places and files there are beside these. `goes`: folders of packages and caches, the only ones that go at once. All the rest lies in the folder `where` for `days` days; `where` is `null` when the copy is gone already. `stays`: why it can't be removed, or `null`. `seen` stands for the very state that this was said of; `409 conflict` unless `copy.startClean` is `done` |
| `POST /api/goals/:id/remove-copy` | paired browser | `{ seen }` of the `GoalOldCopy` that was shown | `GoalWorkResponse` with `copy.startClean: null` and `copy.replaced: false`. The copy is kept for 30 days in Score's data folder. `409 unmerged_work` with the new sentence when something is only there and anything in the copy has changed since, also when there is as much of it; nothing is removed, and the page asks for `old-copy` again. `409 conflict` when it is too large to keep aside or can't be kept; nothing is removed. The same press again only answers |
| `POST /api/goals/:id/save-file` | paired browser | `{ path }` | `GoalWorkResponse` (decision 248): the person says that it is another file than the one brought along once, so its name may be committed in the project from now on. After the end it is committed at once and `copy.mergedInto` is `null` again. `409 conflict` for a file whose text was brought along, one of this goal's own, or one that has changed or is gone |

- `GoalOrders` is what the person wrote: `text`, `starts`, `added`, `screens`, `end` (`rounds`, `time` or `me`), `stopEarly`, `goOnAfterReset`, `doneWhen`,
  `askFirst`. An agent named with @ in the text is on the list too (`goalMentions`, for the page and the server: not in code, in links or behind a letter). A change of a goal at work holds from the next round (`changed`); in the last round `422 not_ready` refuses another text or line without one more round.
- `goal.changed` is also sent for each goal without a copy when its room gets another folder; a goal that paused before it had a copy makes it from the folder of then.
- `bring`: files from `leftOut` that Score copies into the goal's copy when it is made, once. `bringWithKeys`: the same for files from `mayHoldKeys`; one of those
  in `bring` doesn't come. None of them is ever committed: with one in a commit of the branch, `merge` and `push` answer `409 conflict` and name it.
- `room` (of a `GoalView`; `null` or missing in a one-to-one chat): `name`, `members` now, `cannot` (names of members that can't work on a goal), `folders` by the agent who would start (the room's folder whoever starts, also somebody from outside), with `owner` when it is that agent's own because the room has none, and `left` `{ agentId, name, from: 'room' | 'team' }`, the agent who started and has left, with the name it had then, while the goal waits for `take-over`. Whoever is on the card and not in `members` works for this goal only. `StartedGoal.room` is the room's name.
- A round has at most `GOAL_TURNS_EACH` (2) turns for each agent on the card, taken together; `goalTurns(rounds, agents)` is the most there can be. What is open then goes into the next round; the last one ends the same way, and `ended.note` names what is open (“Still open: …”). A turn that failed, was stopped or cut or had no memory isn't counted; after 5 of one agent in a round that came to nothing (no file changed, no commit, no answer), or 60 turns of any kind, the goal is `paused` with the reason `brake`, `paused.note` says what was counted, and `go-on` counts anew. Turns that only met the plan’s limit count for neither. Who leaves the room or the team is on the card no more (`agents`, `orders.added`), and later rounds have no turns for them.
- `409 conflict` on `start` while agents are at work in that chat of the room, or when the room is archived; `422 not_ready` when all that were on the card have left. An agent whose id is in `added` of a saved card is back on it.
- `PATCH /api/rooms/:id` with `archived: true` is `409 room_busy` while a goal is at work in the room, with `details.goal` `{ jobId, messageId }`, as the delete is.
- `work.unreadIds`: the messages of the person that `work.unread` counts.
- `work.waitsUntil`: a plan's limit resets then (decision 244). While the goal is `running` its next step waits for it; with `paused.reason` `limit` it is only told.
- `work.use`: tokens of the coding agents with their price at API prices (`atMost` as in Reports), `spentUsd` of Score's own agents, and `limits`, the newest reading of each plan; `null` before any program said. A gauge: nothing stops a goal for it.
- `work.now.waits` (of an agent): its run stands still until the person answers a request; a long turn can work on beside an open one. It changes with `run.updated`.
- `work.leftBehind`: folders of sub-agents in the copy with work that isn't on the goal's branch.
- `work.findings`: what agents saw to be wrong in the app (decision 251), `GoalFinding` with `picture` (`/api/media/:id`), `state` (`open`; `changed`: files changed since; `fixed`: only after a second look) and `seen`, the last look after the first. `work.app`: `running`, `stopped`, or `null` when no agent of the goal has a screen.
- `work.notSaved`, `rounds[].notSaved`: files left out of Score's commits because one of that name was brought along once; `work.held`: such files that an agent committed. `canSave`: the person may press `save-file`.
- `work.waitsShort`: the next step waits a minute, as Score started many programs. `waitsUntil` is only for a plan's limit. `work.waitsMemory`: it waits until enough memory, or enough disk space where its copy is, is free for the app, with a sentence for the person; otherwise `null` (decision 254).
- As long as a goal of a chat is `waiting`, `running` or `paused`, every other turn of that chat ends at its start with a sentence, a retry too.
- `state`: `filling`, `waiting`, `running`, `paused` (`paused.reason`: `you`, `brake`, `limit`, `restart`, `asks` only for a question of an agent, `step` a step failed, `problem` something has to be put right first; decision 255), `ended` (`met`, `not_met`, `discarded`).
- `lines[].state`: `met` and `not_met` hold for the newest commit; `says`, an agent of its own work; `stale`, it held for an earlier one; `unchecked`.
- `parts`: who does what in this round, `parentId` from whom; `own` is a sub-agent of the agent itself; `chat` is where its work can be read.
- Event `goal.changed` `{ id, roomId, jobId }`: whoever shows the goal reads it again. What a long turn tells of itself comes with `long-work.changed`.
- A room with `goalOf` `{ roomId, jobId }` is where agents work on the goals of that chat: a message there is `409 conflict`, and lists of chats leave it out.
- A message in a chat whose goal is at work starts no turn: `routedTo` is empty and the next step reads it. The app's messages are read like the page's. With files, with words that were shared from another app, or from Telegram, it is `409 conflict`.
- A message with an open goal that was started, its chat, and versions before it can't be deleted or taken back until the goal has ended. A chat that closes by
  itself (a task's, a schedule's, a trigger's) waits for the goal too, and closes with its end.
- Removing the agent of a one-to-one chat ends its goals in the same write: `not_met` with the reason in `ended.note`, `discarded` when it was never started. In a room the goal pauses instead when that agent had it first (`left`), and otherwise goes on; one that isn't started loses the agent from its card.
