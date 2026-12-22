# Invariants: apps/server and packages/contract

EG.7 (owner, 2026-12-07: "find all implicit invariants, formally prove them or find counterexamples"). Each row is a rule
the code assumes, in plain words, with where it lives, a status and the evidence. A status is exactly one of:

- **PROVEN (exhaustive)**: checked for every value of a finite domain (every event type, every state pair, every day of
  a range, every migration file, every registered mutating route).
- **PROVEN (types)**: the TypeScript types make a violation impossible (how is said in the row).
- **PROVEN (database)**: a SQLite constraint in `apps/server/migrations` enforces it (named in the row).
- **PROVEN (static check)**: a check reads every relevant source file and finds no violation; it runs in
  `pnpm structure:check` (`scripts/server-invariants-static.mjs`).
- **PROPERTY-TESTED**: fast-check (fixed seed) found no counterexample. This is not a proof.
- **COUNTEREXAMPLE**: an input breaks it. `FIXED` has a test; `OPEN` says why it was left (the contract, security and
  migrations are the lead's).

"Exhaustive" means exhaustive over the stated domain only (for example 2026–2028 and four named zones), not for all time.

## Counts

| Status | Rows |
|---|---|
| PROVEN (exhaustive) | 18 |
| PROVEN (types) | 2 |
| PROVEN (database) | 6 |
| PROVEN (static check) | 7 |
| PROPERTY-TESTED | 23 |
| COUNTEREXAMPLE (FIXED) | 3 |
| COUNTEREXAMPLE (OPEN) | 4 |
| **Total** | **63** |

## Table

| # | Invariant, in plain words | Where (file) | Status | Evidence (test path / proof) |
|---|---|---|---|---|
| 1 | Every stream event type name is unique | `packages/contract/src/stream.ts` | PROVEN (exhaustive) | packages/contract/test/stream.invariants.test.ts |
| 2 | No stream event type reuses a control frame type (`stream.hello`, `stream.reset`) | `packages/contract/src/stream.ts` | PROVEN (exhaustive) | packages/contract/test/stream.invariants.test.ts |
| 3 | Every event type is lower-case `noun.verb` (or a lone noun) | `packages/contract/src/stream.ts` | PROVEN (exhaustive) | packages/contract/test/stream.invariants.test.ts |
| 4 | Event types are named in the past tense (AGENTS.md). Counterexample: `log.line`, `message.delta`, `system.status`, `task.activity`, `typing`, `watch.frame`. Renaming changes the wire contract, so it is the lead's call; the test pins the six so a seventh fails | `packages/contract/src/stream.ts` | COUNTEREXAMPLE (OPEN) | packages/contract/test/stream.invariants.test.ts |
| 5 | Every event type has a schema and a fixture: the fixture table is typed `{ [Type in StreamEvent['type']]: … }` with `satisfies`, so a missing or extra type does not compile | `packages/contract/test/stream.test.ts` | PROVEN (types) | `satisfies` table in packages/contract/test/stream.test.ts (pnpm typecheck) |
| 6 | `parse(serialise(event)) = event` for every event type, and bad data or seq 0 is refused for every type | `packages/contract/src/stream.ts` | PROVEN (exhaustive) | packages/contract/test/stream.test.ts (describe.each over every type; existing) |
| 7 | `parse(serialise(event)) = event` for any positive seq and any ISO timestamp | `packages/contract/src/stream.ts` | PROPERTY-TESTED | packages/contract/test/stream.invariants.test.ts |
| 8 | A sequence number is accepted exactly when it is a positive safe integer | `packages/contract/src/stream.ts` | PROPERTY-TESTED | packages/contract/test/stream.invariants.test.ts |
| 9 | A frame of an unknown type is reported `unknown`, never thrown, whatever its payload | `packages/contract/src/stream.ts` | PROPERTY-TESTED | packages/contract/test/stream.invariants.test.ts |
| 10 | The server can append to the event log only a `DomainEventDraft`: a contract event type with that type's payload (a made-up type or wrong payload does not compile) | `apps/server/src/hub/ingest.ts` | PROVEN (types) | apps/server/test/hub/draft-types.invariants.test.ts (`@ts-expect-error` cases, pnpm typecheck) |
| 11 | Event seqs are 1,2,3… in commit order, each committed event reaches a listener once and in order, and a repeated identity adds no event (sequential and concurrent submits) | `apps/server/src/hub/ingest.ts` | PROPERTY-TESTED | apps/server/test/hub/ingest.invariants.test.ts |
| 12 | `events.seq` never repeats, even after rows are deleted | `apps/server/migrations/0001_infra.sql` | PROVEN (database) | `seq INTEGER PRIMARY KEY AUTOINCREMENT`; apps/server/test/db-schema.invariants.test.ts |
| 13 | Resuming the stream from any cursor (query `since` or `Last-Event-ID`) delivers exactly the later events once each and in order, then the next live event. Domain: one six-event log, every cursor 0..6, by both routes | `apps/server/src/hub/sse.ts` | PROVEN (exhaustive) | apps/server/test/hub/sse.invariants.test.ts (plain loop over the whole domain; says nothing about longer logs) |
| 14 | Run lifecycle: reflexive, transitive, terminal states (`completed`, `failed`, `cancelled`, `interrupted`) never leave, `queued` is never re-entered, `running` ↔ `waiting_for_approval` is the only two-way pair | `apps/server/src/domain/engine/run-records.ts` | PROVEN (exhaustive) | apps/server/test/hub/lifecycles.invariants.test.ts (all 7×7 state pairs and triples) |
| 15 | Tool-call lifecycle: reflexive, transitive, antisymmetric, terminal states `ok`/`error`/`blocked` never leave | `apps/server/src/hermes/bridge/translate-schemas.ts` | PROVEN (exhaustive) | apps/server/test/hub/lifecycles.invariants.test.ts (all 4×4 pairs) |
| 16 | A guarded upsert never rewrites a terminal row and never moves a state backwards; `refreshTerminal` rewrites only with the same terminal state (both lifecycles) | `apps/server/src/hub/projections.ts` | PROVEN (exhaustive) | apps/server/test/hub/lifecycles.invariants.test.ts (every from/to pair against a real table) |
| 17 | `redact` is idempotent on arbitrary text | `apps/server/src/redact.ts` | PROPERTY-TESTED | apps/server/test/redact.invariants.test.ts |
| 18 | `redact` is idempotent on text assembled from credential-shaped fragments (tokens, bearer, URLs with passwords, pairing links, query secrets) | `apps/server/src/redact.ts` | PROPERTY-TESTED | apps/server/test/redact.invariants.test.ts |
| 19 | `redact` removes every distinctive token (`sk-`, `scm_`, `orc_`, `xtc_`, `ghp_`) wherever it sits. Counterexample: `sk-aa0-a---` (a short key ending in `-`) survived, because the trailing `\b` cannot match after `-`. Fixed by dropping that `\b` | `apps/server/src/redact.ts` | COUNTEREXAMPLE (FIXED) | apps/server/test/redact.invariants.test.ts ("removes every distinctive token shape") |
| 20 | `redact` removes an AWS key id (`AKIA…`/`ASIA…`) wherever it sits. Counterexample: `ASIAIOSFODNN7EXAMPLE_x` and `xASIAIOSFODNN7EXAMPLE` passed through unchanged (the pattern was bounded by `\b` on both sides). Fixed by the lead: no boundaries for AWS key ids, no trailing `\b` for `ghp_` tokens, in the server and the plugin's `redact.py` alike | `apps/server/src/redact.ts`, `hermes-plugin/score_bridge/redact.py` | COUNTEREXAMPLE (FIXED) | apps/server/test/redact.invariants.test.ts ("glued to other text"); hermes-plugin/tests/test_invariants_redact_glued.py |
| 21 | `redact` replaces the value of `password`/`secret`/`token`/`api_key`/`Authorization` assignments | `apps/server/src/redact.ts` | PROPERTY-TESTED | apps/server/test/redact.invariants.test.ts |
| 22 | `redact` leaves a safe string (words and spaces) unchanged | `apps/server/src/redact.ts` | PROPERTY-TESTED | apps/server/test/redact.invariants.test.ts |
| 23 | `redact` grows a string by at most a factor of ten (one `[redacted]` per replaced character at worst) | `apps/server/src/redact.ts` | PROPERTY-TESTED | apps/server/test/redact.invariants.test.ts |
| 24 | `redactBounded` stays within its byte budget and returns a prefix of the redacted text | `apps/server/src/redact.ts` | PROPERTY-TESTED | apps/server/test/redact.invariants.test.ts |
| 25 | `redactBounded` scrubs before cutting: a secret never leaves as a truncated prefix | `apps/server/src/redact.ts` | PROPERTY-TESTED | apps/server/test/redact.invariants.test.ts |
| 26 | `redactValue` is idempotent on arbitrary JSON | `apps/server/src/redact.ts` | PROPERTY-TESTED | apps/server/test/redact.invariants.test.ts |
| 27 | `redactValue` replaces every string under a credential-named key | `apps/server/src/redact.ts` | PROPERTY-TESTED | apps/server/test/redact.invariants.test.ts |
| 28 | Every mutating `/api` route (every POST, PUT, PATCH, DELETE in the registered route table of a full fake-mode server (terminal off)) answers 403 without `x-score-client: web` (live-mode `/bridge/v1/*` and `SCORE_TERMINAL=1` routes are not in this table) | `apps/server/src/auth/csrf.ts` | PROVEN (exhaustive) | apps/server/test/csrf-routes.invariants.test.ts (the route table read from Fastify; local mode only: in remote mode `/hooks/trg_…` webhooks are exempt by design and signed) |
| 29 | Every mutating `/api` route answers 403 to a foreign origin even with the client header (checked on a fake-mode server: the live-mode `/bridge/v1/*` routes and the `SCORE_TERMINAL=1` routes are not in this table) | `apps/server/src/auth/csrf.ts` | PROVEN (exhaustive) | apps/server/test/csrf-routes.invariants.test.ts |
| 30 | In a fake-mode server no mutating route lives outside `/api` (where the guard applies). Live local mode also registers `/bridge/v1/*` mutating routes on the browser app; they are outside this check and rely on their own producer authentication | `apps/server/src/auth/csrf.ts` | PROVEN (exhaustive) | apps/server/test/csrf-routes.invariants.test.ts |
| 31 | The CSRF guard is installed in `app.ts` before any route is registered, and covers POST, PUT, PATCH and DELETE | `apps/server/src/app.ts` | PROVEN (static check) | scripts/server-invariants-static.mjs (run by `pnpm structure:check`); scripts/server-invariants-static.test.mjs proves the check fails on a violation |
| 32 | A loopback web origin allows the three loopback spellings (`127.0.0.1`, `localhost`, `[::1]`) on its port and nothing else; a non-loopback origin is matched exactly | `apps/server/src/auth/csrf.ts` | PROPERTY-TESTED | apps/server/test/csrf-origins.invariants.test.ts |
| 33 | `unseal(seal(x, c), c) = x`; another context or key gives null; a one-character edit never gives a different plaintext | `apps/server/src/auth/sealing.ts` | PROPERTY-TESTED | apps/server/test/auth/sealing.invariants.test.ts (not a proof of AES-GCM) |
| 34 | A sealed value is canonical (one string per sealed value). Counterexample: the last character of the tag carried 4 unused bits, so 16 spellings of the same tag unsealed to the same plaintext (no forgery). Fixed by the lead: `unseal` accepts only the canonical base64url spelling of each part and exactly four parts (the review found `.extra` after the tag was ignored); `seal` always wrote that form, so no stored value stops opening | `apps/server/src/auth/sealing.ts` | COUNTEREXAMPLE (FIXED) | apps/server/test/auth/sealing.invariants.test.ts ("exactly one string form") |
| 35 | The session cookie Score sets is read back as the same id and always carries `HttpOnly`, `SameSite=Strict`, `Path=/` | `apps/server/src/auth/cookies.ts` | PROPERTY-TESTED | apps/server/test/auth/cookies.invariants.test.ts |
| 36 | A session cookie sent twice selects no session, and `readCookie` never throws | `apps/server/src/auth/cookies.ts` | PROPERTY-TESTED | apps/server/test/auth/cookies.invariants.test.ts |
| 37 | Outside `apps/server/src/hermes/`, the only import into `hermes/` is its `index.ts` | `apps/server/src` (all files) | PROVEN (static check) | scripts/server-invariants-static.mjs |
| 38 | Outside `hermes/`, no code names a Hermes path (`~/.hermes`, `HERMES_HOME`, `hermes-agent/`) | `apps/server/src` (all files) | PROVEN (static check) | scripts/server-invariants-static.mjs |
| 39 | Outside `hermes/`, no code names one of the Hermes hook or bridge event names listed in `HERMES_NAMES` (`on_session_start`, `on_session_end`, `subagent_start`, `subagent_stop`, `pre_approval_request`, `post_approval_response`, `on_human_input_request`, `on_human_input_resolved`, `on_kanban_*`) | `apps/server/src` (all files) | PROVEN (static check) | scripts/server-invariants-static.mjs |
| 40 | Outside `hermes/`, no code runs the `hermes` CLI | `apps/server/src` (all files) | PROVEN (static check) | scripts/server-invariants-static.mjs |
| 41 | No server code spawns through a shell: no `shell: true`, no `exec`/`execSync` import | `apps/server/src` (all files) | PROVEN (static check) | scripts/server-invariants-static.mjs |
| 42 | Local-zone calendar APIs (`getHours`, `setHours`, `toLocale*`, …) appear only in the three places that mean "local midnight" (`knowledge/agent-api.ts`, `domain/now.ts`, `runtimes/coding/quota.ts`); all other time is UTC | `apps/server/src` (all files) | PROVEN (static check) | scripts/server-invariants-static.mjs (`LOCAL_TIME_ALLOWED`) |
| 43 | A cron schedule's next fire is strictly after `after`, within eight years, and the fires chain strictly forward, for six named schedules (`0 8 * * *`, `30 2 * * *`, `0 0 29 2 *`, `15 9 * * 1-5`, `0 */6 * * *`, `45 23 31 * *`) at two instants on every day of 2026–2028 in UTC, Singapore, New York and Lord Howe (daylight-saving changes included) | `apps/server/src/domain/schedule-next.ts` | PROVEN (exhaustive) | apps/server/test/domain/schedule-next.invariants.test.ts |
| 44 | A daily schedule fires at its wall-clock time in the zone, `0 8 * * *` only, at midnight UTC of every day of 2026–2028 in the four zones | `apps/server/src/domain/schedule-next.ts` | PROVEN (exhaustive) | apps/server/test/domain/schedule-next.invariants.test.ts |
| 45 | `every N unit` fires on the anchor grid, strictly after `after`, at most one period later (for `after` at or past the anchor) | `apps/server/src/domain/schedule-next.ts` | PROPERTY-TESTED | apps/server/test/domain/schedule-next.invariants.test.ts (fast-check: five periods, offsets up to 30 days) |
| 46 | Local days tile time: each day starts after the previous one, `dayKey(startOfDay(k)) = k`, the instant before is the previous day, and a day lasts 22.5–25 hours; every day of 2026–2028 in five named zones (UTC, Singapore, New York, Lord Howe, Kiritimati) | `apps/server/src/domain/reports-time.ts` | PROVEN (exhaustive) | apps/server/test/domain/reports-time.invariants.test.ts |
| 47 | `addDays` on calendar keys inverts itself and moves exactly one day at a time (every day of 2026–2028) | `apps/server/src/domain/reports-time.ts` | PROVEN (exhaustive) | apps/server/test/domain/reports-time.invariants.test.ts |
| 48 | A report window (today, 7d, 30d) never runs backwards, lists consecutive days ending today, and starts at the first day's start (one instant, 13:05 local, on every day of 2026–2028, five zones) | `apps/server/src/domain/reports-time.ts` | PROVEN (exhaustive) | apps/server/test/domain/reports-time.invariants.test.ts |
| 49 | Message pages partition a room's messages: no gaps, no overlaps, each page within its limit, newest first, the last page has no cursor | `apps/server/src/domain/rooms-pages.ts` | PROPERTY-TESTED | apps/server/test/http/messages-paging.invariants.test.ts |
| 50 | Hand-offs between agents never target the sender and never repeat a target. Until decision 197 they also never went straight back nor past four; see NT-13 in `v2-runtime.md` | `apps/server/src/domain/routing.ts` | PROPERTY-TESTED | apps/server/test/domain/routing.invariants.test.ts |
| 51 | `parseMessage` never throws; its mentions are known agents, listed once, and unknown ones are reported as unknown | `apps/server/src/domain/parse.ts` | PROPERTY-TESTED | apps/server/test/domain/routing.invariants.test.ts |
| 52 | A stored idempotency receipt decodes to the response it came from and never exceeds its table limit (64 KB, 512 KB for tasks and workflows) | `apps/server/src/receipt-codec.ts` | PROPERTY-TESTED | apps/server/test/receipt-codec.invariants.test.ts |
| 53 | Work under one keyed lock runs one at a time in call order, even when some of it fails; other keys are not blocked | `apps/server/src/keyed-lock.ts` | PROPERTY-TESTED | apps/server/test/keyed-lock.invariants.test.ts |
| 54 | Migration files are numbered 0001… without gaps or duplicates and are named in snake_case | `apps/server/migrations` | PROVEN (exhaustive) | apps/server/test/db-schema.invariants.test.ts (every migration file) |
| 55 | Every table is `STRICT`. Counterexample: 27 older tables are not (`approval_signals`, `bot_takeovers`, `chat_efforts`, `chat_models`, `coding_journal_checkpoint`, `coding_launches`, `coding_pending_terminals`, `coding_process_members`, `coding_quota`, `coding_releases`, `model_visibility`, `orc_checks`, `orc_quota_holds`, `orc_votes`, `passkeys`, `recipe_schedules`, `remote_sessions`, `review_comments`, `room_queue`, `routine_outputs_posted`, `routine_targets`, `session_cost_snapshots`, `subagent_agents`, `subagent_sessions`, `subagents`, `workspace_agents`, `workspaces`). Migrations are the lead's, so the list is pinned and a new loose table fails | `apps/server/migrations` | COUNTEREXAMPLE (OPEN) | apps/server/test/db-schema.invariants.test.ts |
| 56 | Every table has a primary key. Counterexample: `knowledge_links` (migration 0030) has none; pinned | `apps/server/migrations/0030_knowledge.sql` | COUNTEREXAMPLE (OPEN) | apps/server/test/db-schema.invariants.test.ts |
| 57 | Every `*_at` column is TEXT (ISO UTC). Counterexample: 16 columns hold epoch milliseconds as INTEGER (`sessions.expires_at`, `remote_sessions.*`, `passkeys.*`, `kanban_attempts.started_at`/`ended_at`, `mcp_access.listed_at`/`token_created_at`, `producers.token_expires_at`, `approval_deliveries.next_attempt_at`, `approval_delivery_leases.issued_at`, `coding_launches.deadline_at`, `session_cost_snapshots.observed_at`); the exact list is pinned | `apps/server/migrations` | COUNTEREXAMPLE (OPEN) | apps/server/test/db-schema.invariants.test.ts |
| 58 | A message is written by `you` (no agent id) or by an agent (with one); the author pair is never mixed | `apps/server/migrations/0008_rooms.sql` | PROVEN (database) | `messages` CHECK on `author_kind`/`author_agent_id`; apps/server/test/db-constraints.invariants.test.ts |
| 59 | A message belongs to an existing room, has `streaming` 0 or 1, a positive version, and a unique id | `apps/server/migrations/0008_rooms.sql` | PROVEN (database) | `messages.room_id REFERENCES rooms`, CHECKs, `id PRIMARY KEY`; apps/server/test/db-constraints.invariants.test.ts |
| 60 | A room has a unique name, kind `room` or `direct`, a positive version, JSON members, and at most one direct room per agent | `apps/server/migrations/0008_rooms.sql` | PROVEN (database) | `rooms.name UNIQUE`, CHECKs, `rooms_direct_agent` unique index; apps/server/test/db-constraints.invariants.test.ts |
| 61 | A command intent is in one of five states and its idempotency key is unique | `apps/server/migrations/0001_infra.sql` | PROVEN (database) | `command_intents` CHECK on `state`, `idempotency_key UNIQUE`; apps/server/test/db-constraints.invariants.test.ts |
| 62 | An approval has one of four origins, two stages, six target kinds, eight phases and six statuses (three origins and five kinds until RT.R3-1) | `apps/server/migrations/0005_approvals.sql`, rebuilt by the `score_approvals` migration | PROVEN (database) | `approvals` CHECKs; apps/server/test/db-constraints.invariants.test.ts, apps/server/test/db-score-approvals.test.ts |
| 63 | The approval statuses, origins and phases the database accepts are exactly those the contract can send | `apps/server/migrations/0005_approvals.sql`, rebuilt by the `score_approvals` migration | PROVEN (exhaustive) | apps/server/test/db-constraints.invariants.test.ts (compares the CHECK lists with `ApprovalSchema`) |

## Counterexamples

- **Fixed (3).** `redact('sk-aa0-a---')` returned the key unchanged: the pattern ended in `\b`, which cannot match after a
  trailing `-`, so a key of eight body characters ending in `-` was not recognised. `apps/server/src/redact.ts` now has no
  trailing `\b` (the match is greedy over the token alphabet, so it only redacts more). Test: row 19. The lead fixed
  rows 20 and 34 (AWS key ids glued to other text; non-canonical sealed strings) and made the plugin's `redact.py` match:
  its `sk-`, `ghp_` and AWS patterns had the same boundaries.
- **Open, contract (1).** Six event names are not past tense (row 4). A rename changes the wire format.
- **Open, migrations (3).** 27 tables are not `STRICT`, `knowledge_links` has no primary key, 16 `*_at` columns hold epoch
  milliseconds as INTEGER (rows 55–57). All three lists are pinned exactly: a new offender fails the test, and a fix
  must shorten the list.

## For the lead

- Lead review: the `sk-` change is confirmed, and the same fix went into the plugin's `redact.py` (D6: both sides redact alike).
- `packages/contract/test/fast-check-seed.ts` shows as modified in this worktree (it reads `process` through `globalThis`). This task did not write it; it changed at 21:28 +08 while the task ran.
- `scripts/structure-check.mjs` now also runs `scripts/server-invariants-static.mjs`, and `pnpm test:structure` also runs `scripts/server-invariants-static.test.mjs`.
- Runtime: `schedule-next.invariants.test.ts` takes about 5 s; every other new file under 2 s.

## Not covered (hunted, not finished)

Stated so nobody reads silence as proof. These were on the brief's list and have no row:

- State machines of jobs, tasks, briefs, coding units, triggers, workflows and exchanges (only the run lifecycle, the
  tool-call lifecycle, the guarded upsert and the approval CHECKs are covered).
- Approval transitions in `domain/approval-store.ts` (the database CHECKs on `phase` and `status` are covered, the order
  of transitions is not).
- Quotas and limits other than the receipt size.
- `terminal/manager.ts` computes `durationMs` as `clock() - openedAt` with no clamp; with a wall clock that steps back it
  could be negative. Not checked.
- Redaction of private keys, AWS key ids and `Authorization` headers is covered by `redact.test.ts` examples only; the
  properties above do not generate those shapes.
- **Pairing.** The brief asks that every mutating route checks the web origin *and pairing*. Only the origin and client-header half is covered (rows above, local fake mode). A remote-mode pass over the same route table asserting that a request with no session cookie is refused is not written.
- **Routes against contract schemas.** That every route accepts and returns exactly its contract schema is not checked (it is tested route by route in the existing suites, not as one invariant).
- Foreign-key enforcement on every connection (`PRAGMA foreign_keys = ON` in `openDatabase`) is asserted in
  `db-schema.invariants.test.ts` and exercised by the message-needs-a-room case, but has no row of its own.

## How to run

```
pnpm --filter @score/server exec vitest run <file>      # each *.invariants.test.ts under apps/server/test
pnpm --filter @score/contract exec vitest run test/stream.invariants.test.ts
node scripts/structure-check.mjs && pnpm test:structure  # the static checks and their own test
```
