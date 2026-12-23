# Score plan

Every task is ≤ half a day. **Operating model:** since the owner's decision of 2026-10-08 (decision 99), Sonnet
builders implement, Codex CLI (`gpt-6.1-sol`) only audits and cross-checks each branch, and Claude (lead) writes the
brief, reviews every diff, integrates, commits and releases (CLAUDE.md "Task loop"). Items are ticked ✅ when merged;
the 2026-10-19 audit verified phases 1–9 against TASKLOG/CHANGELOG/code. The owner labels below are historical (from the
original Codex-implements model of 2026-10-06):
- **Lead**: integration-heavy or design-sensitive. Claude writes a detailed brief and reviews line by line;
  Claude may take it over if Codex fails twice.
- **Codex**: isolated and well-specified. Standard brief and review.
- **Gemini**: whole-repo review, run manually by you at phase gates.

Rules for every task: Claude reviews the diff and runs `pnpm check` before merging. Before merging a phase, run
a fresh Codex code review at `max` against `main` and the phase-gate Gemini review. Rejected review findings are noted in the task log
(`docs/TASKLOG.md`) with the reason.

Test commands: `pnpm test` (Vitest, all packages), `pnpm typecheck`, `pnpm lint`, `pnpm e2e` (Playwright vs.
fake adapter), `pnpm check` (= lint + typecheck + test + license), `uv run pytest` (in `hermes-plugin/`).

---

## Phase 0: Setup and plan ✅ (this phase)
Toolchain, reference study, spike, architecture, contract, plan, AGENTS.md / CLAUDE.md, empty scaffold.
Open items: Codex plugin enablement, the architecture adversarial review, and live tests L1–L5 (all need you).

## Phase 1: Foundation
**Plan approved by the owner on 2026-10-06.**
Revised after the architecture review (ARCHITECTURE v0.2). Section refs like D1 point to ARCHITECTURE.md.

**1.1 Contract package** ✅ · Lead
- Goal: zod schemas + inferred types for API-CONTRACT §1 (shared types), §2 (stream envelope, control frames, event union) and §11 (bridge protocol).
- Files: `packages/contract/src/{types,stream,bridge,index}.ts`, `packages/contract/test/*.test.ts`
- Done when: every type in §1, §2 and §11 has a schema; round-trip tests pass for one fixture per type; control frames are a separate union from durable events.
- Test: `pnpm --filter @score/contract test`

**1.2 Server skeleton + session pairing** ✅ · Lead
- Goal: Fastify app factory, config (`SCORE_HOME`, port, mode), error shape, CSRF guard, `GET /api/system` (fake), pairing (`/api/session*`, one-time token printed to the server terminal, hashed at rest), and an **H** route guard (D7.1).
- Files: `apps/server/src/{app,config,errors}.ts`, `apps/server/src/http/{system,session}.ts`, `apps/server/src/auth/*`, tests
- Done when: `inject()` tests cover the error shape, a 403 without `X-Score-Client`, a 401 `not_paired` on an H route, a successful pairing, token reuse rejected, and the cookie flags.
- Test: `pnpm --filter @score/server test`

**1.3 score.db + migrations** ✅ · Lead
- Goal: `node:sqlite` wrapper (WAL, busy timeout), forward-only migrations, infrastructure tables (`events` with `epoch`, `ingest_keys`, `ingest_checkpoints`, `gaps`, `command_intents`).
- Files: `apps/server/src/db/*`, `apps/server/migrations/0001_infra.sql`
- Done when: fresh DB migrates; re-run is a no-op; the epoch is created once; tests use temp dirs.
- Test: `pnpm --filter @score/server test -- db`

**1.4a Ingest path** ✅ · Lead · *adversarial review before merge*
- Goal: single-writer ingest queue; each observation applies dedupe + projection updates + event append + checkpoint in **one transaction**; terminal-state guards (D1, D2.3).
- Files: `apps/server/src/hub/{ingest,projections}.ts`, tests
- Done when: tests prove duplicates are dropped by ingest key; out-of-order delayed observations can't regress terminal states; a crash mid-transaction leaves neither the event nor the projection; snapshot reads return projection + `asOfSeq` from one read transaction.
- Test: `pnpm --filter @score/server test -- hub/ingest`

**1.4b `/api/stream` with subscription fence** ✅ · Lead
- Goal: SSE endpoint: register-buffer → head H → replay `(since,H]` → release; control frames without IDs; epoch/retention/future-cursor resets; byte budget + write timeout; retention prune (D1).
- Files: `apps/server/src/hub/{sse,fanout}.ts`, `apps/server/src/http/stream.ts`, tests
- Done when: a concurrency test with producers writing during replay shows no gap and no duplicate; slow-client disconnect doesn't block others; each reset reason is covered.
- Test: `pnpm --filter @score/server test -- hub/sse`

**1.4c Ingest-key retirement** ✅ · Codex (added after the 1.4a review)
- Goal: keep `ingest_keys` from growing forever without re-enabling duplicates. Per source, retire keys strictly below a durable acknowledged floor: the checkpoint position for monotonic sources; for bridge producers, the incarnation's acked counter after the producer is gone for longer than the spool lifetime. Keep a per-source floor row so anything at or below the floor is still rejected as a duplicate.
- Files: `apps/server/src/hub/retire.ts`, migration if a floor table is needed, tests
- Done when: after retirement, redelivery at or below the floor is still rejected; keys above the floor are untouched; retirement runs in bounded batches.
- Test: `pnpm --filter @score/server test -- retire`

**1.5 HermesPort + fake adapter** ✅ · Lead
- Goal: adapter interface (domain calls + observations into the ingest path) and a scripted fake with the four neutral agents, including approvals of all three origins and a gap interval.
- Files: `apps/server/src/hermes/{port,index}.ts`, `apps/server/src/hermes/fake/*`, boundary lint rule + boundary test
- Done when: `SCORE_MODE=fake pnpm dev` streams the scenario; the boundary test fails if non-adapter code mentions Hermes paths, URLs or event names.
- Test: `pnpm --filter @score/server test -- fake boundary`

**1.6 Web shell** ✅ · Lead
- Goal: tokens (CSS vars), @fontsource fonts, top nav (6 destinations + "Now" dot), route stubs, ⌘K stub, avatar.
- Files: `apps/web/src/{main,App}.tsx`, `apps/web/src/styles/tokens.css`, `apps/web/src/shell/*`
- Done when: each route renders its title; no network requests to font CDNs (asserted in e2e); matches the nav in `docs/design/*.png`.
- Token source: `docs/design/html/*.html` inline styles. Most-used values: ink #12131A, muted #5E626C / #6E727C, hairline #DFE2E8, ground #ECEEF2, subtle #F4F5F8; agent tints #ECE8FF / #DDF6EE / #FFF1D1 / #FFE3E9 with text #4A2FD9 / #00694F / #8A5A00; radii 999px (pills), 28px (cards), 20/16/14/8px.
- Test: `pnpm --filter @score/web test && pnpm e2e -- shell`

**1.7 `useStream` with per-query resync** ✅ · Lead
- Goal: one EventSource per tab; per-query `asOfSeq`; buffer during refetch; apply `seq > asOfSeq`; drop superseded fetches; handle `stream.hello` epoch and `stream.reset` (D1, contract §2).
- Files: `apps/web/src/data/{stream,resync,queryClient}.ts`, tests with a mock EventSource and controllable fetches
- Done when: tests cover a delta arriving during refetch (not lost, not double-applied), a stale fetch resolving last (ignored), an epoch change → full resync, and unknown event types ignored and logged.
- Test: `pnpm --filter @score/web test -- stream`

**1.8 AgentGlyph component** ✅ · Codex
- Goal: render an agent as color + shape (8 shapes), sizes S/M/L, accessible name, high-contrast outline mode.
- Files: `apps/web/src/components/AgentGlyph.tsx` + test
- Done when: a snapshot per shape; `aria-label` includes the agent name; the shape is distinguishable in a grayscale test.
- Test: `pnpm --filter @score/web test -- AgentGlyph`

**1.9a SQLite readers + checkpoints** ✅ · Lead
- Goal: read-only readers for `kanban.db` and per-profile `state.db`; tail `task_events.id` and `messages.id` per DB incarnation; never timestamps (D2.4).
- Files: `apps/server/src/hermes/live/{sqlite,kanban,sessions}.ts`, fixture DBs built from `docs/spike/*-schema.sql`
- Done when: tests cover carried rows with older timestamps, same-millisecond rows, DB replacement (incarnation change → re-baseline), and `mode=ro` opening.
- Test: `pnpm --filter @score/server test -- live/sqlite`

**1.9b Session reconciliation** ✅ · Codex
- Goal: reconcile recently active sessions by `message_uid`/`tool_call_uid` (edits, `active`/`compacted` flips, rewind, compaction) into ingest observations.
- Files: `apps/server/src/hermes/live/reconcile.ts` + fixtures
- Done when: fixtures for rewind, compaction and edit produce the expected observations with no duplicates on re-run.
- Test: `pnpm --filter @score/server test -- reconcile`

**1.10 Upstream SSE client** ✅ · Codex
- Goal: robust SSE parser/client (multi-line `data:`, comments, `id:`, retry, `Last-Event-ID` resume, abort, `replay.truncated` surfaced).
- Files: `apps/server/src/hermes/live/sse-client.ts` + tests
- Done when: WHATWG event-stream parsing cases pass; resume test against a local server; truncation produces a typed signal.
- Test: `pnpm --filter @score/server test -- sse-client`

**1.11a Gateway runs** ✅ · Lead
- Goal: start/stop/steer via `/p/{profile}/v1/runs` with `Idempotency-Key` = `score_turn_id` through `command_intents`; status polling; truncation/restart → gap interval + reconciliation; credential generations (D2.5, D2.4).
- Files: `apps/server/src/hermes/live/{gateway,translate,intents}.ts`, `apps/server/src/hermes/live/credentials.ts`
- Done when: recorded-fixture tests (L2/L3/L4) pass; a crash after admission reconciles via idempotency without a double run; an unknown event is counted, not fatal.
- Test: `pnpm --filter @score/server test -- live/gateway`

- Note from 1.9b (applies to the task that wires session reconciliation into ingest, Phase 2): reconciliation
  revisions can repeat (rewind then undo: A→B→A), so they must not be used directly as ingest identities. That task
  compares each revision with the projection's stored revision, emits an observation only on
  change, and builds the identity with a per-message version counter (`message:<…>:<logicalId>@v<n>:<revision>`).

**1.11b Compatibility fingerprint gate** ✅ · Codex
- Goal: compute the fingerprint (D2.2), compare against `tested-fingerprints.json`, expose `SystemStatus.compatibility`, disable features with `feature_disabled`.
- Files: `apps/server/src/hermes/live/fingerprint.ts`, `apps/server/src/hermes/tested-fingerprints.json`
- Done when: tests cover tested, unknown and partial (bridge private API missing) fingerprints.
- Test: `pnpm --filter @score/server test -- fingerprint`

**1.12 Live tests L1–L5** · ✅ done 2026-10-06 (SPIKE.md). Remaining: convert `docs/spike/*.json` into server fixtures (part of 1.9a/1.11a).

**1.13a Bridge plugin: handshake, events, redaction, spool** ✅ · Lead · *adversarial review before merge*
- Goal: Python plugin with `hermes_private.py` (all private calls), `hello` handshake (isolation mode, private API availability), hooks → batched events with `(incarnation, counter)`, mandatory `redact_sensitive_text(force=True)` before truncation, bounded on-disk spool, fail-open (D2.1, D2.4, D6).
- Files: `hermes-plugin/score_bridge/{plugin.yaml,__init__.py,client.py,spool.py,redact.py,hermes_private.py}`, `hermes-plugin/tests/*`, `hermes-plugin/pyproject.toml`
- Done when: pytest covers batching, Score down (spool, then drain, drop counter), secret fixtures redacted in every hook payload, host-isolation mode reported; manual install steps are in SETUP.md.
- Test: `cd hermes-plugin && uv run pytest`

**1.13b Bridge: gateway approvals with exact targets** ✅ · Lead · *adversarial review before merge*
- Goal: report `requestId` only when provably exact (D4.2); poll leased decisions and resolve by exact id only; never `register_gateway_settle` (D4.4); live check. Gate ids and the ledger come from 1.14b.
- Files: `hermes-plugin/score_bridge/approvals.py`, `apps/server/src/hermes/bridge.ts`, tests
- Done when: tests show no FIFO path exists; a missing id → non-actionable; delivery only to the reporting producer; a live check on scoretesta (manual mode) resolves the exact request.
- Test: `cd hermes-plugin && uv run pytest && pnpm --filter @score/server test -- bridge`

**1.13c Bridge: Kanban denials, view-only (rescoped 2026-10-07, owner decision)** ✅ · Lead
- Goal: verified unattended-denial detection in the plugin; view-only "Needs you" cards linked to the task; a `hermes`
  CLI runner; `POST /api/tasks/:taskId/actions` for `comment` (Deny) and `unblock` (with a note) (D4.3). No grants.
- Done when: positive/negative denial detection tests; a card per (task, run, digest), closed when the task leaves
  `blocked`; the two actions run the CLI with exact argument arrays and map rejections to 409; a live check on
  scoretesta (a blocked worker appears in Score; Deny comments; Unblock re-dispatches).
- Test: `cd hermes-plugin && uv run pytest && pnpm --filter @score/server test`

**Order change (2026-10-07):** 1.13b and 1.13c need the server side of the bridge, so the next step is 1.14a, then
1.14b, then 1.13b, then 1.13c.

**1.14a Bridge server: handshake, producer tokens, event ingest** ✅ · Lead
- Goal: `~/.score/bridge.token` bootstrap; `/bridge/v1/hello` (producer registry, hashed short-lived producer tokens,
  enabled features); `/bridge/v1/events` → ingest observations with D2.3 identities, gap handling, `ackedThrough`;
  bridge tool calls into a session-keyed projection plus `log.line`; approval-hook signals kept for 1.14b;
  `SystemStatus.bridge`.
- Files: `apps/server/src/hermes/bridge/*`, migration `0004_bridge.sql`, `src/http` wiring, tests
- Done when: contract §11 request/response tests; auth scoping (a bootstrap token can't post events; a producer token
  can't call /api); dedupe on redelivery; gap → `gap.recorded`; the Python plugin talks to a real server (lead check).
- Test: `pnpm --filter @score/server test -- bridge`

**1.14b Approvals ledger + delivery outbox** ✅ · Lead (was 1.14)
- Goal (design: docs/briefs/1.14b.md after two design reviews): gate-id correlation in the plugin; operations with phases; `approval_deliveries` outbox (`intent → delivering → applied | not_pending | failed | unknown`); attribution only on confirmed delivery; `/api/approvals*` (H); origin dedupe (D4).
- Files: `apps/server/src/domain/approvals.ts`, `apps/server/src/http/approvals.ts`, migration
- Done when: tests cover a double decision (409), an answer from another surface first (`not_pending` → "answered elsewhere", never deny), a Score crash between intent and apply, guardian escalation linking, and a non-actionable card rejecting decisions.
- Test: `pnpm --filter @score/server test -- approvals`

**Phase 1 gate** · Codex code review at `max` against `main` + Gemini whole-repo review (you)
  **Done 2026-10-08:** Codex gate review (fail → 13 + 3 findings fixed, merged); Gemini review **skipped by the owner**.

## Phase 2: Chat, Tasks, Team, Settings

**Execution (owner, 2026-10-08):** independent tasks run in parallel, each in its own worktree with its own Codex CLI
session (gpt-6.1-sol, high). The lead assigns migration numbers up front, reviews and merges one at a time, and
resolves integration conflicts. Migrations from Phase 1 end at `0007`; numbers below are reassigned per brief.

**2.1 Rooms + messages store/API** ✅ · Lead: migrations `0003_rooms.sql`; `/api/rooms*`; tests. Done when §5 room endpoints pass contract tests.
**2.2 Mention + slash parser** ✅ · Codex: `apps/server/src/domain/parse.ts` (pure). Done when table-driven tests cover all §5 command syntaxes and edge cases (emails, code spans, unknown agents).
**2.3 Routing engine** ✅ · Lead: unaddressed → lead; @mention → run; reply mentions → hand-off; hop limit + ping-pong guard. Done when fake-adapter tests show bounded hand-offs.
**2.4 Message streaming** ✅ · Lead: `message.delta` from run deltas; completion; tools summary part. Done when e2e shows streaming text.
**2.5 Chat UI: rooms list + thread** ✅ · Lead: `apps/web/src/routes/chat/*`. Done when it matches `chat.png` layout with fake data; keyboard navigable.
**2.6 Composer** ✅ · Lead: To chips, @autocomplete, slash menu (`GET /api/commands`), Plan first toggle, attach. Done when e2e sends a message and a `/assign`.
**2.7 Inline approval card + plan card** ✅ · Lead. Done when approve/deny from Chat resolves the ledger item and updates the Now card live (e2e).
**2.8 Chat side panels** ✅ · Codex: Files in play, Learned here, Also reachable on (pure presentational from `GET /api/rooms/:id`). Done when component tests pass.
**2.9 Tasks API** ✅ · Lead: status → column mapping, detail, actions via `hermes kanban` CLI (execFile, arg arrays). Done when tests with a stubbed CLI cover every action.
**2.10 Steps model** ✅ · Lead: parse/write `- [ ]` checklist in task body. Done when round-trip tests preserve the rest of the body.
**2.11 Tasks board UI** ✅ · Lead: columns, filter chips, card variants. Done when it matches `tasks.png`.
**2.12 Task drawer** ✅ · Lead: details, steps, activity, approval CTA, "See it in Flow". Done when e2e approves from the drawer.
**2.13 Profiles reader** ✅ · Lead: agents list/detail from profile dirs + `hermes profile show`. Done when fixture profiles produce `AgentDetail`.
**2.14 Team overview UI** ✅ · Lead: header band, tabs, overview cards. Done when it matches `team.png`.
**2.15 SOUL/AGENTS editor** ✅ · Lead: get, preview diff, put with etag. Done when a conflicting edit returns 409 and the UI shows the diff.
**2.16 Model, skills, memory, tools** ✅ · Lead (+ Codex for the skills-hub search list component). Done when each tab reads and edits through the adapter.
**2.17 Routines** ✅ · Lead: cron jobs via `/api/jobs` or `hermes cron`. Done when create/pause/run-now work against fake + stubbed live.
**2.18 Permissions + team rules** ✅ · Lead · *adversarial review*: map Go ahead / Ask me / Never to Hermes approval config; per-agent stricter-only. Done when tests reject loosening.
**2.19 Settings: providers + connections** ✅ · Lead. Done when status renders without ever reading secrets (test asserts no access to `.env`/`auth.json`).
**2.20 Settings: advanced config** ✅ · Codex: config search index + diff preview UI. Done when search finds keys by name and comment; apply requires a matching diff hash.
**Phase 2 gate** · Gemini + `/codex:review --base main` — **done 2026-10-08**: lead review (Codex out of credits; owner: "do it yourself"), pass after 6 fixes
(`docs/reviews/2026-10-08-phase2-gate-lead.md`); Gemini not run (owner's call).

## Phase 3: Score, Flow, Reports

**3.1 Lanes + hand-offs builder** ✅ · Lead: server computes `LaneBlock[]`/`Handoff[]` from tasks, runs, Score runs and events. Done when fixture timelines produce the blocks shown in `now-score.png`.
**3.2 Score timeline UI** ✅ · Lead: time axis, lanes, blocks, connectors, now line, hatched future, legend. Done when visual e2e snapshot matches with fake data.
**3.3 Now page cards** ✅ · Lead: headline, thread, "X is asking", Made today, composer, Pause everyone. Done when e2e covers approve-from-Now.
**3.4 Briefs model** ✅ · Lead · *adversarial review*: what a brief is (room message → plan → tasks); `/api/briefs*`. Done when a fake scenario yields one brief with nodes and edges.
**3.5 Flow auto-layout** ✅ · Codex: pure layered layout (seed: Studio's Kahn layering, MIT, attributed) with edge routing for back-edges ("sent back"). Done when property tests show no overlaps for ≤50 nodes.
**3.6 Flow canvas** ✅ · Lead: SVG nodes and edges, pan/zoom, fit-to-screen, scrollable area, zoom % control. Done when e2e zooms and fits; keyboard focus moves across nodes.
**3.7 Flow inspector + live log + stats** ✅ · Lead. Done when it matches `now-flow.png` with fake data.
**3.8 Reports aggregations** ✅ · Lead: tasks finished, runs, first-pass rate (review without `request-changes`), median time, spend (`state.db` cost columns), approvals. Done when fixture DB tests produce known numbers.
**3.9 Stacked bar chart** ✅ · Codex: `TasksByDayChart` (SVG, per-agent color + pattern for accessibility). Done when component tests pass.
**3.10 Time-split bars + tables + approvals card** ✅ · Lead. Done when it matches `reports.png`.
**3.11 CSV export** ✅ · Codex. Done when the CSV columns match the on-screen table.
**3.12 Profile management** ✅ · Codex · *adversarial review* (owner request, 2026-10-08): create (blank or cloned) / rename /
describe / delete agents from Team via `hermes profile …`; a new agent is ready for Score (per-profile API key, bridge
plugin, gateway); delete needs the typed name and keeps an export first. Done when create → drive → delete works on test
profiles and every Hermes write is an exact, tested CLI call.
**3.13 Remote access mode** ✅ · Codex · *adversarial review* (owner request, 2026-10-08: "allow private network and plain LAN
address"): opt-in listen address (Tailscale/WireGuard interface or LAN), pairing required for every request and the stream,
Host/Origin allowlist (DNS rebinding), optional TLS with the owner's certificate, a clear warning when serving plain HTTP
beyond loopback. Done when an unpaired LAN client gets nothing but the pairing page and loopback behaviour is unchanged.
**3.14 Visual QA pass** ✅ · Lead audit → Codex fixes (owner: "button and arrow alignment are off"): every screen against
its design HTML at 1440, 1024 and 390 px; fix alignment of buttons, arrows, icons and baselines. Done when the audit list is
empty and screenshot e2e covers each destination.
**Phase 3 gate** · Gemini + `/codex:review --base main` — **done 2026-10-08**: lead review per the owner ("review the code yourself"), pass
(`docs/reviews/2026-10-08-phase3-gate-lead.md`).

## Phase 4: Watch

**4.1 Frame capture** ✅ · Lead: translate bridge `pre/post_tool_call` into `WatchFrame`s (terminal, editor diff, browser). Done when fixture hooks produce frames; size caps enforced.
**4.2 Diff builder** ✅ · Codex: unified diff from patch/write tool args (pure). Done when table tests pass.
**4.3 Media store** ✅ · Lead: `/api/media/:id`, quota, cleanup. Done when quota tests pass.
**4.4 Watch UI panes** ✅ · Lead: terminal, editor, browser panes; "you're watching" banner; approval bar. Done when it matches `watch.png` with fake data.
**4.5 Scrub timeline** ✅ · Lead: markers by kind, drag to replay, "Live" snap. Done when e2e scrubs back and returns to live.
**4.6 What she's doing + Other screens** ✅ · Codex (presentational). Done when component tests pass.
**Phase 4 gate** · Gemini + `/codex:review --base main`

## Phase 5: Hardening
Packaging (`pnpm build && pnpm start`), a11y audit, perf (1k events/min), Hermes-upgrade drill (re-run fixtures against the newest Hermes), docs.

**5.1 Packaging** ✅ · `pnpm build && pnpm start` serves the built app and API from one loopback port, a `score` launcher
script, a systemd user unit example, upgrade-safe data in `$SCORE_HOME`. Done when a fresh clone builds, starts and passes
a smoke e2e against the built app.
**5.2 Accessibility audit** ✅ · Lead audit (keyboard, focus, names, contrast, reduced motion) → fixes. Done when the audit
list is empty.
**5.3 Performance** ✅ · 1k events/min sustained through ingest → SSE → web; budgets for ingest latency, stream lag, page
render, DB growth. Done when a repeatable load test meets the budgets.
**5.4 Hermes upgrade drill** ✅ · Re-run recorded fixtures and the fingerprint against the newest Hermes; record breakages.
**5.5 Docs** ✅ · README user guide (install, demo, live setup, remote access, agents, troubleshooting).
**5.6 Verify a new Hermes version** ✅ · After a Hermes update, Settings says approvals in Score are paused until the new
build is checked, and offers "Check this Hermes version": print the fingerprint, compare schemas, capabilities, hooks and
pattern keys with the tested version, and record the build (union of pattern keys and config keys) only when they match;
otherwise show what changed. Done when an update with unchanged internals is re-enabled by one confirmed click and a
changed one stays off with a clear report.
**5.7 Stream batching** ✅ · Apply stream events in the browser once per animation frame (per query), so bursts don't block
the main thread. Done when the load test's browser budgets pass at 1,000 events/min on an idle machine.
**5.8 Agent Channels and History tabs** ✅ · Channels: the messaging platforms this agent is reachable on (gateway state),
with connect commands; History: the agent's past runs (outcome, duration, cost, task/brief links, Watch replay). Done when
both tabs match team.png's tab style with fake data and live adapters read only.
**5.9 Plugins and look + New task** ✅ · Settings › Plugins and look: Hermes plugins per profile (list, enable/disable via the
CLI) and Score's theme (light, dark, system); Tasks › New task dialog on the existing create path. Done when each works in
fake mode with tests and e2e.
**5.10 Sign in from the browser** ✅ · Settings › Models and keys: device-code providers sign in with a link and code shown in
Score (status followed until connected), key-based providers take a pasted API key (stdin to `hermes auth add`; never stored,
logged or echoed; plain-HTTP remote needs an explicit acknowledgement). The terminal command stays as the fallback
(ARCHITECTURE D2.7). Done when both work in fake mode with tests and e2e, and live on `scoretesta` (a device sign-in started
and cancelled; a dummy key added and removed).
**5.11 Model picker** ✅ · `GET /api/models` from Hermes's model options (connected providers only); a searchable picker in Add
agent and the agent's Model tab; picking sets model and provider. Done when typing "gpt" lists matching models from each
connected provider with availability and price, and a created agent has both set (fake + tests + e2e).
**5.12 Attachments to agents** ✅ · Image attachments in Chat reach the addressed agents' runs as image parts (Hermes
`/v1/runs` list input; ≤ 6 MB raw per message, a note for what didn't fit). Done when tests and a fake e2e show it.
**5.13 Pause covers new tasks** ✅ · Children linked to a paused brief, tasks assigned to a paused agent, and tasks created
while the team is paused are held too (parked on arrival, released with the pause). Done when each path has a test.
**5.14 Plan start survives a restart** ✅ · Plan start is a durable operation (steps recorded before the CLI calls); startup
finishes or reports it. Done when a crash between steps is recovered in a test.
**5.15 Spend per day** ✅ · Score snapshots each Hermes session's cumulative cost so Reports can split a session's spend
across days (cost deltas per window); history before the first snapshot stays unknown. Done when a session crossing
midnight is split correctly in tests.
**5.16 Recover expired runs' results** ✅ · When Hermes no longer knows a run, Score reads the session's final answer from
Hermes's own records (read-only) and completes the reply, else marks it interrupted. Done when both paths are tested.
**5.17a Kanban attempts as runs (read-only projection; v3 splits it into 5.17a-1 Kanban DB only and 5.17a-2 bridge provenance)** ✅ · Kanban worker attempts become runs in Flow, Now and Reports with
exact provenance (merged 2026-10-09 in stages 1, 2a and 2b; see docs/briefs/5.17.md). Done when fixtures cover synthetic rows, restore/rollback,
A→B→A revisions, pruned claims, short gaps, unknown states, host isolation and requested changes.
**5.17b Kanban Stop** · removed from Score's list (owner 2026-10-19, decision 112): an upstream Hermes design issue; Score keeps saying Stop is unavailable for Kanban attempts and wires it in only if Hermes adds an attempt-fenced stop (draft: docs/proposals/hermes-attempt-fenced-stop.md) · Needs an upstream Hermes operation (docs/proposals/hermes-attempt-fenced-stop.md, to be extended
with durable intent and fenced launch registration). Until then Score says Stop is unavailable for Kanban attempts.

**5.18 HTTPS-only remote access** ✅ · Owner 2026-10-09: remote mode serves the app only over HTTPS; plain HTTP gets an
HTTPS setup guide (`/setup/https`), the API answers 426. `scripts/score tls` makes a local CA + server cert. Done when the
brief's tests pass (docs/briefs/5.18.md) and the live LAN deployment runs on HTTPS.

**5.19 Owner feedback round 1** ✅ · Model saves fast with clear feedback; config reads cached by file signature; Model tab
shows the current model; Settings model edit fixed; plugins move to each agent's page; Advanced collapsible
(docs/briefs/5.19.md).

**5.20 Owner feedback round 2** ✅ · Messaging setup from the browser (tokens via `hermes config set`), delete messages
(Score-side, with Undo), a task-first Now (chat replies as a band, close blocks grouped) (docs/briefs/5.20.md).

**5.21 Reports: instant ranges and a custom range** ✅ · Reports stops waiting on Hermes CLI reads (agent ids from Score's DB),
loading state + prefetch, `range=custom&from&to` (docs/briefs/5.21.md).

**5.22 Tailscale certificates** ✅ · Owner 2026-10-09: devices connect through Tailscale with a real (Let's Encrypt) certificate
for the ts.net name, while the LAN address keeps Score's own certificate; Score picks by SNI, renews daily, reloads
without a restart (`scripts/score tailscale`, `SCORE_TLS_NAMES_DIR`). Done by the lead.

**5.23 Responsiveness and save feedback** ✅ · Owner 2026-10-09: pages answer from Score's agent projection with a
background Hermes refresh (live mode); the first read after an agent-affecting write is fresh; `config set K` keeps cached
answers for unrelated keys; Advanced search never shows non-matching settings while loading; security password: Check
button (`POST /api/session/security/check`) and a confirmation when set. Done by the lead. HTTP/2 deferred (stream code
uses HTTP/1 response internals).

**5.24 Chat message actions** ✅ · Actions under each message (no overlap with the timestamp): own messages Edit (edit and
resend; original marked edited), Copy, Delete; agent replies Copy, Retry, Delete (docs/briefs/5.24.md).

**5.25 Chat (learned from hermes-webui, owner 2026-10-09)** ✅ · Agent replies render as Markdown (react-markdown + GFM,
sanitised; code blocks with syntax highlighting and a Copy button; Mermaid diagrams); a Stop button in the composer for a
reply in progress; tool-call cards (name, arguments, result snippet, expand/collapse all) and collapsible thinking cards;
a context meter (tokens, cost, fill) with `/compress`, `/model`, `/usage`; Hermes `clarify` questions answered with
inline buttons; voice input (Web Speech API). After 5.24 (same files).
**5.26 Conversations** ✅ · Rooms: pin, archive, projects (named, coloured groups), `#tags`, search message content;
export a room as Markdown or JSON; read-only share link (sanitised snapshot, revocable, owner-confirmed); bring in
sessions started outside Score (CLI, Telegram…) and continue them in a room.
**5.27 Workspace and agents** ✅ · Workspace: rendered Markdown preview, syntax highlighting (CodeMirror), git branch and
changed-files badge, `workspace://` links in chat that open the file, resizable panel; a live todo panel from the
agent's todo tool.
**5.28 Phone** ✅ · Installable app (PWA: manifest, service worker, offline shell), notifications for approvals, finished
routines and agent errors (Notification API over HTTPS); passkeys (WebAuthn) as an alternative to pairing links;
phone-friendly Enter (newline on touch) and a send-key setting.

**5.29 Small wins** ✅ (owner 2026-10-09, ideas from the owner's description of ekko-studio; no code or docs read) · QR code
for "Pair another device"; a log viewer (Score's log, filter by level and keyword, redacted); Reports: cache hit rate,
currency toggle, 30-day trend chart.
**5.30 Documents** ✅ (docs/briefs/5.30.md) · Attach and preview documents (drag, drop or paste PDF, DOCX, XLSX, CSV, HTML, text, images), inline
previews in chat and workspace, attach workspace files to a message.
**5.31 Model settings** ✅ (docs/briefs/5.31.md) · Fallback chains, aliases, hide unused models, speech-to-text and text-to-speech model settings
(per agent, through Hermes).
**5.32 Profile import** ✅ (docs/briefs/5.32.md) · Restore an agent from an exported bundle (export exists), with a preview of what it contains.

**5.33 Rewind a conversation** ✅ · Owner 2026-10-09: editing or deleting your message hides it and everything after it as a
previous version (switcher to view), and rewinds each agent's Hermes session to before it through the bridge plugin
(Hermes's own session rewind, as /undo). Refuses while agents are answering; memory is not rewound (docs/briefs/5.33.md).

**5.38 Writing pass** ✅ · (owner 2026-10-11) One writing guide (docs/WRITING.md) applied to every string, server error and agent tool text. Done.

**5.39 Live feel** ✅ · (owner 2026-10-11, inspired by an "agent loop" explainer video) A live status line on working agents,
a soft glow on the active step, counters that tick up live, approvals that turn into a green check in place, a short
summary when a run ends; in the workflow editor, the live state of a running run on the canvas and a **Preview** that
plays the drawn workflow with no agents and no tokens (docs/briefs/5.39-live-feel.md).

---

## First five tasks
1. **1.1** Contract package
2. **1.2** Server skeleton + session pairing
3. **1.3** score.db + migrations
4. **1.4a** Ingest path (adversarial review before merge)
5. **1.4b** `/api/stream` with subscription fence

None of them need the live Hermes install.

## Phase 6: Workspace and Knowledge (owner request 2026-10-09; design docs/briefs/6.0-workspace-knowledge.md)
**6.1 Workspace** ✅ · Team › agent › Workspace: browse, preview, edit the agent's `terminal.cwd`; set the folder. Path safety
and blocked list per the design. Done when the design's tests pass on the fake adapter and a live check on a test profile.
**6.2 Knowledge server** ✅ · `~/score-vault` (git), index + FTS5 (migration), notes/search/backlinks/history API, stream event.
**6.3 Knowledge web** ✅ · Knowledge destination: editor, preview, wikilinks, backlinks, history, search.
**6.4 Agent knowledge tools** ✅ · score_bridge tools (search/read/list/write/append) over the bridge, attributed, limited.

## Phase 7: larger features (owner 2026-10-09; each needs a design + security review before building)
**7.1 Workflow builder** ✅ · Reusable multi-agent pipelines on a canvas extending Flow: nodes per agent/runtime, branches,
human approval gates, budgets and deadlines, pause/resume/stop, replay, JSON export/import.
**7.2 Coding agents as team members** ✅ (Claude Code, Codex, Antigravity; OpenCode dropped by the owner 2026-10-19, decision 111) · Claude Code and Codex as room participants next to Hermes agents.
**7.3 Web terminal** ✅ · A terminal on the server in the browser (paired, HTTPS only; security design first).
**7.5 Orchestrator** ✅ · (owner 2026-10-10, before 7.1) A lead agent runs a goal as an agentic workflow through Score tools (hand a step to an agent, wait for its result, ask the person at a gate, check budget, report); Score validates every request against limits, budgets, gates and permissions. Design + security review first.
**7.7 Coding agents as orchestration and workflow workers** ✅ · (owner 2026-10-11) Claude Code, Codex and Antigravity take
steps handed out by a Hermes lead or drawn in a workflow; design and adversarial review first (orchestrator journal,
stop, recovery and spend semantics for coding runs). Done in 7.7a–c (v1.1.0–v1.3.0); workflows still refuse
Antigravity and OpenCode steps.
**7.4 Backlog** ✅ (7.4a room summaries, 7.4b pop-out, 7.4c journey graph, 7.4d Score MCP tools; merged 2026-10-09/10) · Long rooms auto-summarise at a token threshold; pop-out window per agent; journey graph (tasks,
memories, skills over time); Score as an MCP tool server for its agents.
**6.5 Knowledge editor** ✅ · (owner 2026-10-10) Obsidian-style live preview in CodeMirror (Markdown rendered inline except the edited line; files stay byte-exact), notes open rendered by default, split view on wide screens, styled tables/code/quotes/task lists/callouts.
Not planned (owner): full-screen voice stage; multiple user accounts with roles.


## Phase 8: reading and living with it (owner 2026-10-16)
**8.1 CLI quota meters** ✅ · Team › coding agent (and the agent picker) shows each CLI's own quota as meters: Antigravity
from its `/usage` answer (per model group, 5-hour and weekly, resets in the owner's timezone); Claude Code from the
`rate_limit_event` every turn already sends (5-hour and 7-day utilisation and resets, "as of the last turn"); Codex from
the `rate_limits` line in Codex's own session log of runs Score started (located by the run's thread id, read-only,
never other Codex files; unknown if the format changes). No extra CLI calls.
**8.2 Memory notes from compaction** ✅ · When a Hermes session is compacted (5.36), Score saves the summary as a Knowledge
note `Memory/<agent>/<YYYY>/<MM>/<YYYY-MM-DD> <room>.md` (frontmatter: date, agent, room, session, weight 1–5 default 3,
changeable in the note), never overwriting; a monthly index note per agent lists that month's notes, highest weight
first. Written through the vault (history, the 6.x write rules); agents can read them like any note.
**8.3 Theme packs** ✅ (became built-in themes in Phase 9, 9.2/9.5) · Settings › Look offers built-in themes (3–4) that change colours, fonts, corner radius, spacing
density and a few layout variants (e.g. side navigation vs top navigation), switched live and remembered; a theme is a
small file of design tokens plus a layout choice; today's look stays the default theme. Design first.
**8.4 Chat-first user view** ✅ · (reference: a Grok-style chatbot app) a second interface for the same owner: a chat
window with a sidebar of rooms and conversations, a composer that can start an orchestration, and progress arriving as
chat messages; no Reports, Team or Settings. The current interface stays as the admin view; switch in the avatar menu,
optionally guarded by the security password. Single owner (multi-user accounts stay not planned). Design first.
**8.5 Model picker for coding agents** ✅ · (owner 2026-10-16) Creating or editing a coding agent offers the CLI's
available models instead of a free-text field: Antigravity from `agy models` (id + name, effort levels); Codex from its
own model cache `$CODEX_HOME/models_cache.json` (only `models[].slug/display_name/description/visibility/
supported_reasoning_levels`; nothing else from that file, never `auth.json`); Claude Code from its documented aliases
(no list command); every list keeps "CLI default" and "Other…" (free text). Lists cached for a few minutes, refreshed on
open; unknown/unreadable ⇒ free text as today. Builds on 8.1's coding-agent page.
**8.6 Quota guard for coding agents** ✅ · (owner 2026-10-17; decision 91; brief docs/briefs/8.6-quota-guard.md) a coding
worker whose limit is below a floor (default 10%) isn't given new steps: the lead is told and re-plans; if it can't, the
step is held with a Needs-you card (use anyway / wait for the reset / stop). Workflows wait with the same card. Done
when: the brief's tests pass; e2e in fake mode; `pnpm check`.
**8.7 Coding agents' sub-agents** ✅ · (owner 2026-10-17; decision 92; brief docs/briefs/8.7-subagents.md) fix: a Claude
Code turn that used a sub-agent ended with `loss` (unknown `task_*` system records); sub-agent activity nests under the
Agent tool card in Chat, Flow and Watch. Done when: the real captured turn replays with `loss: null`; e2e in fake mode.
**8.8 Role and personality for coding agents** ✅ · (owner 2026-10-17; decision 94; brief docs/briefs/8.8-coding-personality.md)
role + "Personality and instructions" stored in Score, handed to the CLI each session (Claude Code via
`--append-system-prompt-file`, Codex/Antigravity as the session's opening instructions); nothing written to the workspace.
**8.9 Agent page cleanup** ✅ · (owner 2026-10-17; decision 97; brief docs/briefs/8.9-agent-page.md) one layout for Hermes
and coding agents following docs/design/team.png: header actions, 3-column grid, capped lists, coding cards edited in place.
**T1 Fix the load-flaky tests** ✅ · (lead 2026-10-18; brief docs/briefs/T1-flaky-tests.md) fix the timing-flaky unit and
e2e tests at their cause; 20/20 under load.

## Phase 9: Themes and the Customizer (owner 2026-10-17; design docs/briefs/9-themes.md; decision 90)

Owner: "like joomla etc cms or wordpress, freely configure the outlook". Declarative theme packages (theme.json + CSS,
fonts, images; no scripts), a live Customizer, stored in Score and applied everywhere with a per-device override.

**9.1 Theme storage, API, import/export** ✅ · Contract §16 + `packages/contract/src/themes.ts` (lead writes the schemas
first); migration 0071 `themes`; routes per design §5; zip import with the Knowledge import guards; server-side safety
re-checks (§4.1, §10.2); `look.changed` event. Done when: import/export round-trips the example theme; every rejection in
§10.4 has a test; `pnpm check`.
**9.2 Theme engine and safety** ✅ · manifest → attributes, token sheet, font faces, theme CSS link; CSS sanitiser;
protected surfaces with layered `!important`; `?look=safe`, Ctrl+Shift+0, ⌘K entry, `scripts/score look reset`; boot
cache; per-device override; 8.3 packs as built-in themes. Done when: Score default pixel-identical; a hostile test theme
(fake Approve overlay, hidden Needs-you, escaped `content`, external `url()`, `!important`) changes nothing protected
(e2e); escape hatches e2e.
**9.3 Layout model** ✅ · nav top/left/right/launcher, content width, menu order/labels/hidden (Settings never hidden), Now
card grid, chat bubbles/plain and room-list position, component variants (elevation, surface, border, radius, density),
user-view overrides. Done when: each option has e2e + visual baselines; phone width works for every nav position.
**9.4 Customizer** ✅ · full-screen live editor per design §8 with save/export/import, drag-and-drop menu and Now cards
(keyboard alternative), undo/redo, contrast warnings, sanitiser report. Done when: e2e builds a theme from scratch,
saves, exports, re-imports; a11y checks pass.
**9.5 Built-in themes and author guide** ✅ · three new clearly different themes, `docs/THEMES.md`, example zip. Done
when: visual baselines for each (light, dark, phone; Now, Chat, Settings, user view); guide examples import cleanly.
**9.6 Phase gate** ✅ · lead review + adversarial review of the safety model; full e2e; release.

## Phase 10: owner requests after 1.8 (2026-10-19)

**10.1 Settings as pages** ✅ (owner 2026-10-19: "use navigation page instead of 1 whole column scroll down … model,
connections, especially logs extending too long") · brief `docs/briefs/10.1-settings-pages.md`. Each Settings section
is its own page at `/settings/<section>` with the design's left section list as navigation (phone: the Section picker
navigates); `/settings` opens the first section; old `/settings#<id>` links redirect. Done when: every section reachable
by link, keyboard and the palette; old anchors redirect; protected surfaces and ways back unchanged; e2e + visual
baselines updated; `pnpm check` and full e2e green.

**10.2 Agent looks** ✅ v1.10.0 (owner 2026-10-19; decisions 105–108; preview
https://claude.ai/artifact/2cSwUQMAEnz9jpwoTaij6B) · brief `docs/briefs/10.2-agent-looks-v2.md` (supersedes
`10.2-agent-looks.md`). Marks: 20 shapes, cut-out (default) or ring, calm moods, eyes follow the pointer. Pet packs:
activity-named animations uploaded per agent (ZIP or files), played by mood with idle fallback and overlays, mark badge;
Lively / Calm / Still. 10.2a server (migration 0078, pack routes and store), 10.2b web, 10.2c liveliness.

**10.3 A previewed zip isn't sent twice** ✅ v1.11.0 (owner 2026-10-19) · brief `docs/briefs/10.3-staged-zip.md`. Knowledge's zip
preview keeps the zip on the server; Keep and Unzip use it (`POST /api/knowledge/files-from-staged`), so a big zip goes
up once. Done when: a previewed zip is kept or unzipped with no second upload (one PUT in the network log); a `409
exists` retry also sends nothing; an expired or unknown stage falls back to sending the file, with progress; staging is
bounded (8 zips, 256 MB, 30 min), cleaned on start, and holds files under random ids only.

**10.6 Big files in Knowledge** ✅ v1.11.0 (owner 2026-10-19: "the knowledge limit is 25mb", after a pet-pack zip over 64 MB) ·
brief `docs/briefs/10.6-knowledge-large.md`. Files up to 256 MB are stored (zips: 1 GB unpacked, 256 MB per extracted
file); text is read, indexed and previewed only up to 25 MB (`textStatus: 'too_large'` above). Done when: a 100 MB
upload, a 100 MB zip's preview + unzip, and a 100 MB download work in tests without the server reading a big file into
memory more than once per request; a big PDF is stored with `too_large` and never sent to the text worker.

**10.4 Upload progress everywhere** ✅ v1.11.0 (owner 2026-10-19: "also include upload progress for big files") · brief
`docs/briefs/10.4-upload-progress.md`. Every upload shows what is being sent and how far it is (percent and megabytes),
then what the server is doing: agent import (up to 200 MB), chat attachments, workspace uploads, theme zip installs and
Knowledge editor images, as Knowledge files (1.9.5) and pet packs (1.10.0) already do. Done when: each of those shows
a live percentage while sending and a named step after, with tests that drive the progress events.

**10.8 Pet-pack portraits everywhere** ✅ v1.11.0 (owner 2026-10-19: "the agent is still represented by the shape instead of the
avatar?" → "Everywhere") · brief `docs/briefs/10.8-pack-portraits.md`. An agent with a pet pack appears as a portrait
from its idle animation wherever `AgentGlyph` draws it; colour and shape still identify it (mark badge, or the
portrait inside the shape at the smallest size). Done when: every `AgentGlyph` use shows the portrait for a pack agent
and the mark otherwise; the idle file is decoded once per page, not per glyph; Still/reduced motion never animates;
theme protection covers the portrait; Team card and agent header keep the full pet.

**10.10 Room stage** ✅ v1.12.0 (owner 2026-10-19: "let the avatar move around … a group of avatar on top of the room they're
in" → preview → "the header concept is good to go"; decision 110) · brief `docs/briefs/10.10-room-stage.md`. A strip
under each chat room's title where its members live: pets wander and take breaks, marks hop; the stage shows who is
thinking, working or waiting for you; click a member to @mention it; hide per device; Lively / Calm / Still. Done
when: the brief's behaviours work against live room state in tests, theme protection covers the stage, and the Chat
visual baselines are regenerated once and reviewed by the lead.

**10.11 Room activity means busy now** ✅ v1.12.2 (owner 2026-10-19, after 10.10) · `Room.activeAgents` (the sidebar's icons next
to each room) becomes the members busy in the room right now — a streaming reply there, or a pending actionable approval
tied to the room (or to none) — instead of "wrote in the last 10 minutes", so the sidebar agrees with the room stage and
header. Done when: the server computes it so, rooms update live when a reply starts/ends or an approval opens/closes,
and the sidebar shows the same members as the stage's thinking/working/waiting moods.

**10.12 Drop OpenCode** ✅ v1.12.2 (owner 2026-10-19: "drop opencode"; decision 111) · Remove the unsupported OpenCode runtime from
the contract, server drivers, workflow rules and web. Done when nothing offers or names OpenCode and the suites pass.

**10.13 Score as a service** ✅ v1.13.0 (owner 2026-10-20: "should we include install as service part of the setup?" → "yes") ·
brief `docs/briefs/10.13-service.md`. `scripts/score service install|status|uninstall` installs Score as a systemd user
service (restart on failure, starts at boot with linger), with the settings in a private env file; `start/stop/restart/
status/pair/logs` drive the service when it is installed; SETUP.md documents it as a setup step. Done when: install,
restart, crash-restart and uninstall work in tests against a fake systemctl and a temp unit folder, the launcher can
never run a second copy beside the service, and the owner's live Score is switched over by the lead after release.

**10.14 Offer the service on first start** ✅ v1.14.0 (owner 2026-10-20: "add that prompt") · brief `docs/briefs/10.14-service-prompt.md`.
The first `scripts/score start` in a terminal, where a systemd user manager is reachable, asks whether to run Score as a
service; yes installs it with the settings just used, no is remembered; never asks without a terminal. Settings › About
says whether Score runs as a service, with the command to turn it on.

## Phase 11: the bold rework (owner 2026-10-23/24; design docs/briefs/11.0-bold.md; review docs/reviews/2026-10-24-11.0-bold-design-lead.md)

Proposal `docs/proposals/ui-rework-bold.md` (§6 order, §8 D1–D13, §9 D14–D18), parity list
`docs/proposals/ui-rework-bold-parity.md`, designs `docs/design/bold/` (prototype + boards). **Roles (owner
2026-10-24, CLAUDE.md):** **Lead** = Opus codes it; **DeepSeek** = `CODEX_PROFILE=deepseek scripts/codex-task.sh`, the
lead reviews and merges. Every task also gets a Sonnet findings-only review; `pnpm check` (+ `pnpm e2e` for UI) is the
gate. **11.5 is DeepSeek's pilot** and runs before any other DeepSeek task; its result decides the split for the rest
(CLAUDE.md). UI tasks build in the new shell behind its switch, ship Playwright specs (fake adapter, phone width,
reduced motion) and screenshots the lead compares with the named boards. Migrations: 0080 jobs + sessions,
0081 exchanges, 0082 budgets and pauses, 0083 pins (11.2); later ones (job sources + triggers, workbench comments,
recipes) take the next number when they merge: the runner refuses gaps. 10.15 stays paused.

**11.0 Design + review** ✅ · **Lead** · brief `docs/briefs/11.0-bold.md` v1.1. Done when: the brief settles jobs,
sessions, exchanges, agent actions, context, one-to-ones, references, sources/triggers/report-back, shell rules and
migration; every parity row has a home, a task or an owner-approved drop (§11); the adversarial review is committed;
the owner has seen this plan and the open decisions (§12).

**11.1a Jobs and per-job sessions** ✅ (merged, not deployed) · **Lead** · contract (jobs, `job.upserted`) → `packages/contract` → server;
migration 0080 (team room, `rooms.role`/`routing`, `jobs`, `messages.job_id`, `job_sessions`, `job_reads`, job-scoped
summaries, search and shares); `sessionFor` replaces every `score-<room>-<agent>` derivation; ARCHITECTURE D3.2/D3.3.
Done when: every existing room migrates to `older` with one job holding all its messages and its exact old session
keys (fixture DB test with counts); rewind, compaction, coding-session forget and outside-session continuation use the
job's session (tests); a grep test fails on any other `score-${` session derivation; one active turn per (room, agent)
across jobs (test); old UI and older rooms behave exactly as before (full suite green); the migration was run on a
copy of the live DB with counts recorded in TASKLOG before deploy.

**11.1b Exchanges and agent actions** ✅ (merged, not deployed) · **Lead** · **prerequisites from 11.1a** (before any room gets a second job):
rewind, summaries, unread, search, shares, coding CLI sessions (`coding_sessions` per job), compaction's busy check and
active agents become job-scoped; every `message_runs` writer records job sessions (or `sessionOwner` derives them); a
default job's title follows a room rename; the team room is created (hidden from the old shell). Then: contract (`Exchange`, `exchange.upserted`, action receipts) →
server; migration 0081; bridge plugin tools `score_handoff|ask|review|approve|send_back|reply` (pytest);
`score-action` block for coding agents; per-turn `xtc_` capability; staged actions applied at turn completion;
`jobRunInput` context (brief §4–§5). Done when (fixture tests, fake adapter): a builder → reviewer → send_back →
builder → review → approve loop completes over 2 rounds; a prose `@reviewer` starts nothing and shows the mention
marker; an `ask` answer returns to the asker; a failed turn applies none of its staged actions; a second routing
action in one turn is refused; a capability from another turn, an ended turn or in text is refused; a coding agent's
single `score-action` block routes and two blocks route nothing with a notice; context holds only this job's messages
since the agent's last turn, pins and references (snapshot test); older rooms still route by @mention.

**11.1c Budgets, pause-and-ask, step in** ✅ (merged, not deployed) · **Lead** · brief §4.5–§4.6, migration 0082 (numbers after it moved up one, 2026-10-24). Done when: an exchange pauses at 8 of 8
turns with a needs-you card; "Give 4 more", "Let lead decide" (lead extends once, never as a participant), "Step in"
and "Stop" each work (tests); the job-wide 40-turn limit stops nested asks and repeated hand-offs; spend cap and
unknown cost pause before admission; Pause everyone holds exchanges without spending turns; every row of brief §4.6
ends in a visible card (one test per row).

**11.1d Job sources, webhook triggers, report-back** ✅ (merged, not deployed) · **Lead** (security) · brief §7, D13/D17/D18, migration 0083;
starts with a spike: can the adapter list a profile's MCP server tools without Score reading credentials (result in
TASKLOG; fallback: tool picked by name). Done when: `POST /hooks/<id>` accepts only valid Standard Webhooks signatures
within ±5 min, is idempotent on `webhook-id`, refuses non-JSON, > 256 KB and > 60/min (tests); remote mode exposes only
`/hooks/*` beyond today's list; the secret is sealed at rest and shown again only to a paired browser; a mapped call
starts a job with `source` and the "Started by" data; a call missing a field still starts and says which; payload text
reaches the lead only quoted and redacted (snapshot test); report-back runs as a constrained lead turn and is
"Reported back" only on a matching tool-call record, otherwise "not confirmed" with Try again; `docs/SETUP.md` gains
"One Score per team" (D14–D16).

**11.2 Contract and fake data for the new screens** ✅ · **Lead** · one-to-ones as jobs in direct rooms (privacy rules),
references, share to room, pins (migration 0084), `GET /api/jobs/:id/results` and its derivation from watch frames,
tool calls and exchange outcomes (brief §6, §10); fake-adapter fixtures that produce a team room with jobs, exchanges,
results, one-to-ones and a paused exchange. Done when: contract doc + schemas + server routes with `inject()` tests;
a direct room's summary runs on its own agent and no team-room input contains one-to-one text (test); a reference sends
only the frozen summary; the fake adapter's seeded team room renders every board state the UI tasks need.

**11.3 New shell** ✅ (protection; Look switch and pairing restyle → 11.9a) · **Lead** · dark tokens under `[data-ui=bold]` (README values), light alternative, Room · Team ·
Settings + Search (⌘K) frame, side-panel dropdown slot, team dock with rings, pairing page restyle, per-device switch
(`Settings › Look`, `?ui=bold`); AGENTS.md design rules updated once the owner confirms dark default. Done when: both
shells run from one build; the old shell is pixel-identical to its baselines; the new frame matches boards 01 and 18 at
desktop and phone width; the protected-surface list includes the new decision surfaces and the hostile-theme e2e passes
on the new shell; reduced motion stops every glow and dot.

**11.4a Team room: stream, tabs, composer** ✅ · **DeepSeek** (after the pilot) · boards 01, 09; prototype room. Job tabs
with unread and filter chips (needs you · working · done, D10), the main stream (requests, result cards, capsules,
requests for you), composer "To:" with `@name`, `+` (attach with progress, voice) and `/` commands, hover row (edit
with rewind and ‹ 2 / 3 ›, copy, save to Library, pin, delete, D5), deleted show/hide. Done when: e2e for each,
screenshots vs 01/09.

**11.4b Pinned needs-you** ✅ · **DeepSeek** · approvals (More: this session, always for <agent>; delivery failed → retry;
answer in Hermes), questions, paused exchanges, run-safety cards (quota guard, not confirmed ended, retry / try again /
remap, spend not settled, D2), answerable in place. Done when: each card kind has an e2e on fake data and is
protected; decisions need a paired browser as today.

**11.4c A job's thread** ✅ · **DeepSeek** · board 11. Rounds, exchange states and "5 of 8 turns", step-in box, thread
header (pause/stop, steps, unblock, comment, context meter + compact, job history, D10), plan card, streaming,
reasoning/tool cards, coding sub-agent cards, stall notice, recipe-run cards. Done when: e2e incl. a paused exchange
answered from the thread; screenshots vs 11.

**11.4d Room dropdown and job menu** ✅ · **DeepSeek** · board 21; prototype. Team room, older rooms, Elsewhere
(read-only, "Bring into a job"); job menu rename, close, export, share read-only link, delete with undo. Done when: e2e
for each; older rooms open read-write with today's routing.

**11.5 Side panel › Results (DeepSeek pilot)** ✅ · **DeepSeek** · boards 01, 02 (Results tab); prototype Work ›
Results; data from 11.2, mounted in 11.3's side-panel slot (the room itself comes in 11.4). Cards: live preview, "What changed" in plain words, drafts, small live screens; each links to
its Workbench tab; never opens on raw code; empty state (09). Done when: e2e on the fake team room, phone width,
reduced motion; screenshots vs 01/02; TASKLOG records fix rounds, Sonnet findings (real vs rejected) and the lead's
rework, and the owner is told the pilot result.

**11.6a Workbench data** ✅ · **Lead** · `GET /api/jobs/:id/workbench`: per-line authorship from ordered diffs
(`line-diff.ts`), review comments on lines from `review`/`send_back` (migration 0085), last edit position, drafts,
latest screen frame; Hermes Bot Screen frames read-only when present. Done when: authorship test over interleaved edits
by two agents; comments survive later edits or are marked outdated; nothing exposes a keyboard or takeover path.

**11.6b Workbench and an agent's screen** ✅ (workspace:// wiring with 11.4a) · **DeepSeek** · boards 02, 12. Diffs with the agent's colour bar, comments
on lines, cursor, `workspace://` links, file tree/editor from today's workspace; the agent's screen page with plain-step
log, time bar, markers, step keys, Live, approval bar, "Open in terminal" (replaces Watch). Done when: e2e; screenshots
vs 02/12.

**11.7 One-to-ones** ✅ · **DeepSeek** · boards 01 (one-to-one), 19. Agent-coloured panel, "Only you and <agent> see
this", earlier chats with search and New chat, reference chips, Share to the team room, "Take it aside", Add someone,
context meter. Done when: e2e for each; screenshots vs 01/19.

**11.8a Where an agent runs and "Runs on"** ✅ (API; the card lands with 11.8b) · **Lead** (adapter) · D3, D15: read/set the profile's terminal backend
through the `hermes` CLI; verify on a test profile which tools Docker/SSH confines and record it; update D7.1. Done
when: fixture tests for the CLI calls; nothing writes `~/.hermes` directly; the confinement result is in TASKLOG and the
API says exactly what is confined.

**11.8b Team page and agent page** ✅ · **DeepSeek** · boards 04, 06, 20; prototype Team › agent (D3, D4). Four up front
(how it works with SOUL/AGENTS editor + diff + conflict, model + fallback + engine, where it works, asks you first),
More (memory, skills + hub search, tools + helper count, plugins and MCP, workspace, repeating jobs, todo, danger zone
with export); coding agents on the same page (permission, quota floor, password, Codex ack). Done when: every tab of
today's agent page is reachable; e2e; screenshots vs 04/06/20.

**11.8c Add an agent** ✅ · **DeepSeek** · board 07: new, copy from, import a Hermes profile (progress), coding CLI
(install + version check); 20 shapes, taken colours fade, preview of changes. Done when: e2e for each path.

**11.9a Settings › Connections and Look** ✅ (trigger follow-ups on main) · **DeepSeek** · boards 15, 16: Hermes, providers (local endpoint),
channels, your phone; tool servers + Tools and triggers UI (D18 four steps, data from 11.1d); Look (dark/light/match,
motion, text size, per-device vs shared, send key, currency, New look switch). Done when: e2e; screenshots vs 15/16.

**11.9b Settings › System and the rest** ✅ · **DeepSeek** · board 17 + prototype: team rules editor (guardian mode, go /
ask / never, diff), service, updates, backups, logs, pause everyone, Notifications, Library access, Shares, Advanced,
Remote access and security (paired browsers, passkeys, password, Where agents run card from 11.8a), Terminal page.
Done when: every current Settings section reachable; e2e; screenshots vs 17.

**11.9c Usage** ✅ · **DeepSeek** · board 05, D12: headline numbers, tasks per day stacked per agent with patterns, spend by
agent, first-time pass rate, time waiting on you, approvals, CSV, "Show as table", range. Done when: numbers equal
today's Reports API for the same fixtures; e2e; screenshots vs 05.

**11.9d Themes and Customizer on the new shell** ✅ · **DeepSeek**, lead reviews protection · preview pages for the new
screens, seven built-in themes re-checked, escape hatches. Done when: visual baselines per theme (dark, light, phone;
Room, Team, Settings); hostile-theme e2e still green.

**11.10a Phone** ✅ · **DeepSeek** · boards 03, 18–20: job list with pinned request and unread, a job's chat, one-to-ones,
team; tab bar Room · Team · Settings; sheets. Done when: e2e at phone width; screenshots vs 03/18–20.

**11.10b First run and empty room** ✅ (empty room with 11.4a) · **DeepSeek** · boards 08, 09: Hermes found, pick agents, pick the lead, keep
Score running; starter recipes. Done when: e2e from an empty SCORE_HOME in fake mode.

**11.10c Start a job** ✅ · **DeepSeek** · board 10 + prototype: recipe (lead decides / saved / none), When (once,
schedule, webhook, D13; routines carried over), ask-me-before, turn budget, spend cap, deadline, agents allowed,
before-it-starts checklist (D2), save as recipe; maps onto today's orchestration/workflow start APIs (migration 0086
for When if needed). Done when: e2e starts each kind; a routine appears as a scheduled job.

**11.10d Recipe editor** ✅ · **DeepSeek**, lead reviews against 7.1 rules · D1: step list (agent steps, gates, branches,
joins, ends, retries 0–2, failure paths, `{{nodes.*}}`/`{{inputs.*}}`, live checking, undo/redo), versions (immutable,
conflict, start from older), export (scrubbed), optional read-only graph. Done when: every 7.1 editor e2e has a
step-list equivalent; saved recipes run unchanged on the workflow engine.

**11.10e Library** ✅ · **DeepSeek** · board 13: notes, who wrote them and in which job, search, links, backlinks,
properties, history, upload ≤ 256 MB with progress, zip preview/keep, files view, folders, export. Done when: today's
Knowledge e2e pass against the Library panel.

**11.10f Search** ✅ · **DeepSeek** · board 14: jobs, one-to-ones, Library, messages, actions, settings sections, "Reset
look", `/` commands. Done when: e2e for each result kind and keyboard use.

**11.11 Retire old destinations** ✅ · **Lead**, only with the owner's OK · switch the default to the new shell; move
older rooms to `routing = exchanges`; remove Now/Flow/Score timeline, Tasks board, `/u` and admin view, room stage, pet
packs and stored packs, Cut-out/Ring/eyes, Lively, pop-outs (D8, D9, D11); keep data the new screens read. Done when:
removed code has no route or import left; a copy of the live DB migrates and every parity row still works; the owner
approved the removal list.

**11.12 Phase gate** ✅ · **Lead** (Codex `gpt-6.1-sol` max if it has quota) · code review against `main` in a fresh
session, every parity row checked off against the brief's §11, full e2e, then the owner's own review (no Gemini review, decision 119); release.

## Post-release list (after the Phase 11 release; owner, 2026-10-25)
Not started before the new Score is live. Each item gets a plan task with a brief when it's picked up.

**P1 Upgrade Hermes Agent v0.21.5 → v0.22.5** ✅ (2026-10-26: latest main d778246c, Score 2.1.0; decision 126; the feature list below is next as 2.1.x) (installed: git install in `~/.hermes/hermes-agent`, commit `e97923c3`,
2026-09-24; latest release v0.22.5, 2026-10-22; ~8.3k commits). Not before the Score release, so the release doesn't
test two big changes at once. Steps:
1. Back up `~/.hermes` (system step: the lead gives the exact command, the owner OKs it). The state schema goes 31 → 32
   and may be one-way.
2. Upgrade (owner's OK), then test on the test profiles (`scoretesta`, `scoretestb`) before any live profile: the
   plugin loads and `score_bridge/hermes_private.py`'s self-check passes; Score's read-only session/usage SQLite readers
   against schema 32; approvals list/resolve; a `/v1/runs` + `/v1/events` stream; kanban CLI verbs (incl.
   `request-review`, `request-changes`, `reviewer`) and the new task statuses (`timed_out`, `interrupted`) in Score's
   mapping; rewind and compaction (`context_compressor` changed ~700 lines, `plugins.py` ~390); profile export, import,
   describe and `purge-identity`.
3. Fix what breaks at the adapter boundary (lead: `apps/server/src/hermes/`, `hermes-plugin/score_bridge/`), with
   recorded fixtures for the new version.
Opportunities after the upgrade: the `post_compaction` and `on_session_delete` hooks, MCP event webhooks, the
`kanban-stream` community plugin.

**P2 Bot Screen in the agent's screen page** ✅ (shipped as the Live screen in 3.3.0, 2026-10-26, decision 135: Score reads the screen's own RFB socket, pictures only) (parity row "Watch › live Bot Screen", PLAN 11.6b "when present"). Hermes
already has it (`tools/bot_desktop/`, `hermes computer-use screen`): an RFB-over-WebSocket viewer at the dashboard's
`/api/display/ws`, behind a single-use ticket from `display.observe` and an input lease. Score would show it read-only
(never take the lease). A new boundary: design and adversarial review first (ARCHITECTURE D2.1), then the build.

**P1 2.0.3: remove connections, local providers for every agent** ✅ (owner on live, 2026-10-25: "no way to remove
normal agent or invalid connection?", "if i have a local lmstudio or ollama, going through score is not sufficient?").
Remove a provider (local: from every profile; hosted: its stored credentials), a tool server or a messaging channel
from bold Settings, through Hermes's own commands and verified after; a local provider added in Score is copied into
every agent's profile, and choosing one for an agent copies it first; "Remove agent…" on the agent page. Shipped
together with 2.0.2 as v2.0.3.

**P1 2.0.2: kept classic pages inside the new shell** ✅ (decision 123; shipped in v2.0.3). The workflow list and editor, run pages
(`/runs/:id`), Watch (`/watch/:agent`) and the Customizer open under `/b` with the new shell's chrome; old paths
redirect; Back returns to the room. Their insides stay v1 until the rebuild below.

**P2 Removing an agent whose setup stopped** ✅ (3.3.0: Remove agent… works on a setup that stopped) (owner on live 2.0.5, 2026-10-25: g3's create stopped at `model` with the
pre-2.0.3 local-provider refusal; its delete preview is blocked by "An operation already holds this agent."). 2.0.6 puts
the stopped operation and its Retry on the agent page and in the Remove panel. Still missing: a way to abandon a create
whose retry keeps failing (delete allowed from `needs_attention` after a create: export what exists, delete the profile,
retire). Lifecycle change at the adapter boundary: lead, with a short design note first.

**P2 Rebuild the remaining v1 pages in the new design** ✅ (2.5.0–2.8.0, decision 131; classic shell removed, decision 132) (decision 123): runs as a Runs view in the side panel and a run
as a job thread with its steps; the workflow list in Recipes; Watch folded into the agent's screen page; the Customizer
restyled. Design pass first (prototype additions), then build.

**P3 Deferred phase-gate review items** (decision 121; each was judged safe to ship and is logged in TASKLOG):
`hold()` refusing or merging when an exchange already holds a turn; report-back `tool` limited to reporting tools (or a
warning for others); listing and deleting triggers that were never called (orphans of a retried create); the
"Imported from" rooms created by Elsewhere previews; the chat-rooms fence e2e made deterministic. The bold Team
screenshot test (`themes-bold-visual` phone Team) depends on the fake's agent order after other specs ran: make the
order fixed in that test. Removing messaging channels clears only Score's field table keys (no Hermes verb exists).

## Hermes v0.23.0 list (checked 2026-11-09 against upstream main 109fd816; installed 557254fa; nothing started)
A code comparison only, not run against the new Hermes. Owner: "keep them in a list first".

**H.1 Update Hermes** from Settings › System, with the check on gem38 (owner's call: it changes `~/.hermes`). Static check:
the private APIs compared are unchanged, the others still exist; all 16 hooks, the kanban verbs and the update flags are
there; schema 32 → 33 is data-only.

**H.2 Browser capture in Watch** (a real gap today). Hermes deleted the built-in `browser_*` tools on 2026-10-23
(68500d9f); `browser_exec` reports `screenshot_path`. Score's plugin (`sender_capture.py`) and bridge (`translate.ts`)
capture only `browser_vision`, and the captions in `watch-tool-frames.ts` rely on the old names. Live has no browser frames
yet. Deploying means updating the plugin on the owner's profiles: ask first.

**H.3 Stop a running routine** through `hermes cron cancel` (installed; Score can only start one).

**H.4 Refresh ongoing chats after a `SOUL.md` edit** through `hermes sessions refresh-prompts` (installed).

**H.5 Lock a skill** through `hermes curator lock`, and **update plugins from Settings** through `hermes plugins update`
(both installed).

**H.6 Paid MCP tool prices on approval cards:** check whether Score shows the cost and running total Hermes now has.

**H.7 After the update:** use the public `redact_sensitive_text` plugin API instead of the private call; consider the
official stored-session reads and the compaction-stable `conversation_id`. Check that the new settings in Score's config
list (prepared compaction, plugin auto-update) can be changed from Settings. Hermes's Bot Mode Group Chats overlap with
Score's rooms: nothing to adopt.

## Subagents instead of named swarms (owner 2026-11-09; decision 173; design docs/briefs/SA-subagents.md; nothing built)
A named agent spins up its own subagents; chat rooms, hand-offs, named recipe steps and votes stay as they are. Default on,
up to 4 at once, with `/subagents`, a job and recipe setting, and an agent ceiling. First the note's checks and review, then
**Done in 3.32.0–3.32.1, except rolling the plugin out to the owner's profiles, which needs their OK; left over: per-step limits in a saved recipe, "Held back by the limit" on the map, a live cost during a turn.** **SA.1 safety** (`delegation.gateway_mode: inline` on every profile with the owner's OK, a warning, children blocked from
Score's room tools), **SA.2 limits**, **SA.3 UI** from an approved mock-up, **SA.4 retire the helpers picker**.

## Code structure (owner 2026-11-07; decision 168)
Owner: "tidying the entire code structure, making each file dedicated function with code map (not more than 450 lines
of codes) so it will help with troubleshooting, optimizing and less token wastage". Rules in AGENTS.md "File size and
the code map"; working rules in CLAUDE.md "Ground rules". Coding: DeepSeek v4.1 Flash (NanoGPT); reviews: Sonnet with
an Opus advisor; the machine kept at about 80% while building.

**CS.1 Code maps and the size limit** (brief docs/briefs/CS.1.md). `docs/CODEMAP.md` (web, server,
contract, plugin, scripts, e2e: one line per folder and per key file); ESLint `max-lines` 450 with
`scripts/size-exceptions.json` (today's larger files, each with a reason; the list only shrinks); a `pnpm check` step
that fails when a source folder is missing from the map or a file over 450 lines is not on the list. Done when
`pnpm check` enforces both and a new 451-line file fails it.

**CS.2 Split the large files, in waves** (DeepSeek; behaviour-preserving moves only, one or two files per change, tests
green before and after, the map and the exception list updated in the same change). Wave 1, over 2000 lines:
`server/domain/orchestration/executor.ts`, `web/bold/BoldStartJob.tsx`, `server/hermes/fake/fake-port.ts`,
`server/runtimes/coding/service.ts`, `server/runtimes/coding/unit-backend.ts`, `web/bold/room/bold-room.css`,
`web/bold/bold-settings.css`, `web/routes/chat/chat.css`. Wave 2, 1000–2000 lines (vault, RoomMenus, BoldRecipes,
Composer, knowledge.css, BoldAddAgent, live-port, bold-recipes.css, fence, chats.css, orchestrations.css, Customizer,
http/rooms, BoldTriggers, BoldLibrary, journal, bold.css). Wave 3, the large test files (split by feature). Wave 4 (owner 2026-11-07): every remaining file of 451–999
lines (about 100 source, 70 tests), batched by folder (two to four related files per task), so the exception list ends
empty except for the long declarative lists the rule allows (schemas, fixtures, data tables).

**CS.4 Test cleanup, before wave 3** (owner 2026-11-07, decision 170). Remove what no longer earns its place before the
test files are split: screenshot baselines no spec uses, fixtures nothing loads, helpers nothing imports, skipped tests
(fixed or deleted with a reason), tests of removed features (step diagram, old run pages, retired routes), and duplicate
coverage where another test keeps the behaviour. A read-only audit lists each candidate with proof; the lead approves
item by item; DeepSeek removes the approved list. No test that guards live behaviour is deleted or weakened. Done when
`pnpm check` and a full e2e run are green and the TASKLOG lists every removal with its reason.

**CS.5 The specs that still fail in a full run** (after CS.3): bold-room-tools at 390 (Unpin), orchestrations job-map dots,
themes-bold(-visual), terminal, bold-room-files, bold-message-actions, bold-try-another, and the stale README screenshot
spec. Same method as CS.3; brief `docs/briefs/CS.5.md`. Done when two full runs have none of them failing.

**CS.3 Independent e2e specs.** The specs that pass alone but fail in a full run (bold-room-menu, one-to-ones,
room-chat, team choice, workspace, tablet, + menu, take-over) stop depending on what other specs leave on the shared
fake server: their own rooms, agents and state. Done when three full runs in a row have no such failure.


## EG — Engineering goals across the whole codebase (owner, 2026-12-07)

The owner asked for four goals on a branch (`task/eg-goals`): make Score 100× faster, delete half the code without breaking
anything, turn every bug ever fixed into a property test, and find all implicit invariants and prove them or find
counterexamples. These are stretch goals: each task reports measured numbers, not slogans. fast-check 4.11.0 (MIT) is the
property-test library for TypeScript, with a fixed seed in each package's test setup (`FC_SEED` overrides). The Python
plugin uses seeded loops: Hypothesis is MPL-2.0 and would need the owner's approval.

**EG.1–EG.6 Fixed bugs become tests** (DeepSeek, one task per range of non-merge commits on `main`: 1–470, 471–940,
941–1410, 1411–1880, 1881–2350, 2351–2804). Each lists every bug fix in its range in `docs/bugs/fixed-bugs-N.md` (bug, commit, the
test that pins it or why none can) and adds a property test (fast-check) wherever the input space allows, else a regression
test. Done when every listed bug has a test or a reason, and a sample of new tests fails when its fix is reverted.

**EG.7–EG.8 Implicit invariants** (DeepSeek; EG.7 server and contract, EG.8 web and plugin). `docs/INVARIANTS.md`: each
invariant with a status that is exactly PROVEN (exhaustive / types / database / static check), PROPERTY-TESTED, or a
COUNTEREXAMPLE (fixed with a test, or open with why). Static checks go in `scripts/structure-check.mjs`. A counterexample at
the contract, the Hermes boundary, security or migrations goes to the lead.

**EG.9 Unused code** (DeepSeek, the CS audit method, decision 171): every candidate with its proof; code used only by tests,
loaded dynamically or named in a config is listed, not removed. Done when `pnpm check` and a full e2e run are green.

**EG.11 Slow server tests** (Sonnet fallback, brief docs/briefs/EG.11.md): the 30 slowest server test files wait less, with
no assertion loosened; before/after in docs/reviews/EG.11-slow-tests.md.

**EG.10 Speed** (the lead): the check (baseline 400 s; server tests 322 s, web 116 s) and the e2e run (baseline 7.2 min), cold
and warm, without weakening any check.

## RT — Score's own runtime, v2 (owner, 2026-12-21/22; decisions 189–193; design docs/design/RT-runtime.md)

Built on branch `v2`. Task branches start from `v2` and merge into `v2`, never `main`; fixes to 3.x are merged from `main`
into `v2`. The owner decides when `v2` replaces `main`. Order matters; each task passes the full check.

**Every RT task is done only when** (decision 194) its files are at or under 450 lines and in the code map; each bug it
fixed has a test that failed before the fix and a row in `docs/bugs/v2.md`; each rule its code relies on has a row in
`docs/invariants/v2-runtime.md` with a proof, a property test or a counterexample; and no earlier test of a bug or
invariant was weakened. Every brief repeats this, and every review checks it.

**RT.P0 Decisions and design** (lead). Decisions 189–193, this list, the design note, a test of the provider libraries, an
adversarial review at max effort. Done when every review finding has an answer in the note's review log.

**RT.E1 Engines off** (lead: contract and refusal point; Sonnet: screens and tests). Claude Code and Antigravity cannot be
added or started, in chats, live sessions, jobs, recipes or schedules. Old runs that name them still open. Done when each
refusal point has a test, a server test proves that neither program is ever spawned, Add agent offers no such engine, and
no safety test of the coding launcher was weakened or skipped.

**RT.U1 Baseline UI**. The v2 shell from `docs/design/v2/`: icon rail, chat list, room, resizable panel with full screen that
resets on navigation, one-line steps, phone layout; Recipes become Workflows and Groups become Rooms, with old links
redirected. Done when each changed screen matches the prototype at 1440, 1000 and 390px, keyboard and reduced motion work,
and protected cards are unchanged.

**RT.R1a Moves only**. Run records and approval rules leave `hermes/`; dead code found by the audit goes. Done when the line
comparison shows only moves.

**RT.R1b Engine registry**. One engine per agent, with the capability table in the contract. Also the setting for the agents'
workspace base folder, which v2 needs before it runs in live mode.

**RT.R1c What an engine lacks, on the web** (after RT.U1-7). `ENGINE_CAPABILITIES` decides what each screen draws for an agent,
and the web's own engine comparisons go. Done when every screen that shows an agent says plainly what its engine lacks, the
list of web comparisons in `scripts/engine-comparisons.test.mjs` is empty or holds only names shown as text, and a missing
`engine` is looked up, never read as Hermes.

**RT.R2 Model layer and the first Score agent**. Providers, sealed keys, price job, profiles, transcripts, a fake provider,
a text-only loop. Done when a Score agent answers in a Direct chat with tokens and cost, on recorded fixtures and in one
live check.

**RT.R3 Tools and approvals**. Shell in Docker, files, web, MCP, Score's own tools; one approval ledger; a Score agent leads.
Done when (proposed, the owner may change it), in fake mode and once live, a Score lead splits a job, a second Score agent runs a
command and edits a file in Docker, a dangerous command waits for a card, "Don't" and a restart leave it not run, and nothing on
the way reads a key.

**RT.R4 Session, memory, skills, subagents.** Done when (proposed, the owner may change it), in fake mode and once live, a chat of
200 turns goes on after a summary; a rewind across that summary gives the old text back; an agent uses in a second chat what it was
told to remember in the first; it follows a skill; and two helpers work at once, one of them waits for a card, and Stop ends all three.

**RT.R5 Schedules and tasks off Hermes**. Score keeps and does the tasks and repeating jobs of its own agents. Done when, in fake
mode and once live, with the Hermes gateway stopped, a job repeats twice in its chat, a missed one is shown and not run, a plan of
three tasks is done in order by two agents, one waits for a card, Pause and Resume hold, and a restart in the middle starts nothing
twice.

**RT.R6 Screens run by Score.** Done when, in fake mode and once live, a Score agent opens a page after a card, reads it, fills a form after
a second card, the person takes over, signs in and gives back, and from inside the desk nothing on this computer or its network can be
reached. Fake mode: done with RT.R6-8. Live: `docs/briefs/RT.R6-8-live-checks.md`, still to do.

**RT.U2 Boards.** Several boards on which people and agents draw at the same moment (`docs/briefs/RT.U2-0-overview.md`). Done when, in
fake mode, two browsers and an agent change one board at the same moment, one browser loses its connection in between, and at the end
all three have the same board with every change in it and its author; and the whole page can be used without a mouse.

**RT.M The move from 3.x**, after R6: one rehearsed copy with a way back (design section 11). Not part of any other task.

**RT.R7 Agents copied from Hermes, then Hermes removed.** **RT.E2 Unused engine code deleted**, when the owner says so.

Migration numbers: 0114 model_prices, 0115 provider keys, 0116 agent_profiles, 0117 transcripts, 0118 approvals from Score
agents, 0119 onwards for later tasks.
