# RT.R1a: what was removed, what was listed, and what still comes from `hermes/`

Scope of the audit: exports of `apps/server/src/hermes/`, read with the TypeScript checker over server src, tests,
scripts and e2e, following re-export chains; then a search of `docs/`. The rest of the repo was audited in EG.9
(`docs/reviews/EG.9-unused.md`), which listed `fallbackText` and the facade re-exports as open questions.

## Removed: declarations
Each name had no use in its own file and no importer anywhere. `docs/` names them only in EG.9.

| Name | Was in `apps/server/src/hermes/live/` |
|---|---|
| `fallbackText` | `model-settings.ts` (the private method of the same name in `profiles.ts` stays) |
| types `TaskRun`, `TaskLink`, `TaskComment` | `kanban.ts` (their schemas stay, the readers use them) |
| type `Session` | `sessions.ts` (its schema stays) |

## Removed: re-exports nobody imported
The declarations stay where they are. No importer of the name through that file; `pnpm typecheck` passes without them.

- `hermes/index.ts`: `HermesPortDeps`, `OutsideSessionFact`, `OutsideSessionMessage`, `ArchiveFacts`, `assertFeature`,
  `ScreenshotImporter`, `notDispatched`, `CreateTaskSchema`, `PatchTaskSchema`, `TaskFilterSchema`, `HubSkillSchema`,
  `MemoryItemSchema`, `MemoryPageSchema`, `SkillItemSchema`, `HubSkill`, `MemoryItem`, `MemoryPage`, `SkillItem`,
  `ProfileStepContext`.
- `hermes/live/index.ts`: `LivePort`, `ProfileNameSchema`, `TaskSchema`, `TaskRunSchema`, `TaskLinkSchema`,
  `TaskCommentSchema`, `TaskEvent`, `Task`, `TaskRun`, `TaskLink`, `TaskComment`, `SessionSchema`, `Message`,
  `Session`, `TailCheckpoint`, `TailResult`, `SseEvent`, `SseParser`, `SseClosed`, `ConnectSseOptions`,
  `SseTruncated`, `SseBackoff`, `ResumableSseOptions`, `ResumableSseResult`, `GatewayClient`, `HermesHttpError`,
  `GatewayRunSchema`, `GatewayRun`, `readKey`, `ensureGeneration`, `CredentialsUnavailable`, `RunIntents`,
  `startRunIntent`, `recoverIntents`, `followRun`, `translateRunEvent`, `runStatusObservation`, `runSummary`, `readRun`.
- `hermes/live/bot-screen.ts`: `MAX_SIDE`, `BotScreenFrame`, `BotScreenOptions`, `BotScreenState`, `BotScreenStatus`,
  `CLIENT_INIT_SHARED`, `CLIENT_VERSION`, `RfbSession`, `SECURITY_NONE`, `framebufferUpdateRequest`, `setEncodings`,
  `setPixelFormat`, `LeaseView`.
- `hermes/live/settings.ts`: `signInKind`, `slugify`, `readGatewayPlatforms`. `updates.ts`: `TEST_MESSAGE`.
  `live-port.ts`: `FIRST_STATUS_WAIT_MS`. `translate.ts`: the run record names that moved. `gateway.ts`:
  `RunStatusSchema`.

## Listed, not removed: only tests call these
A search of server src and scripts finds no production caller. AGENTS.md: used by tests is listed, not removed.

- `tailMessages`, `readSessions` (`hermes/live/sessions.ts:48,67`)
- `leaseHolder` (`hermes/live/bot-screen-lease.ts:44`)
- `scenarioDuration` (`hermes/fake/scenario-fixtures.ts:55`)
- `plannedQueries` (`hermes/live/kanban-attempts/reader.ts:283`)
- `byTurn` (`hermes/fake/fake-lead.ts:164`)

## Still imported from `hermes/` by `domain/`, `http/`, `runtimes/`, `workspace/`
Only `runtimes/` and `domain/engine/` are checked by `scripts/engine-boundary.mjs`. `HermesPort` (the adapter itself) is
imported by many of these files and stays until the engine registry (RT.R1b).

| Names | Imported at (under `apps/server/src/`) | Why it stays |
|---|---|---|
| `HermesPort` | `runtimes/coding/port.ts:2` and the files below | The adapter interface |
| `isKnownPatternKey`, `goAheadRule`, `KNOWN_PATTERN_KEYS`, `ALWAYS_BLOCKED_KEYS` | `domain/team-rules.ts:4`, `http/rules.ts` | The category names are Hermes' own, pinned to tested versions (`hermes/pattern-keys.ts`). RT.R3 ports the detector |
| `ApprovalConfig`, `expectedConfig`, `drifted` | `http/rules.ts` | The three Hermes config keys and how Score merges into them |
| `ProfileInventorySchema` | `domain/profiles-{controls,begin,run,preview}.ts` | What a Hermes profile holds |
| `OutsideSessionHistory` | `domain/outside-sessions.ts:7` | Sessions read from Hermes' database |
| `inspectProfileArchive` | `http/profiles.ts:27` | Reads Hermes' profile export |
| `TaskActionRequestSchema`, `matchesTask` | `http/tasks.ts:28` | Kanban actions; `matchesTask` reads `hermesStatus` |
| `CreateRoutineSchema`, `PatchRoutineSchema` | `http/routines.ts:14` | Inputs of the port's routine calls, on Hermes until RT.R5 (the schemas themselves are the contract's) |
| `AgentFileConflictError`, `AgentFileNameSchema`, `EtagSchema`, `assertFileContent` | `http/agents.ts` | The writer of `SOUL.md` and `AGENTS.md` in a Hermes profile (D2.6). The etag and content checks alone have no Hermes knowledge; moving them would split that file |
| `AddMemorySchema`, `HubQuerySchema`, `InstallSkillSchema`, `MemoryIdSchema`, `MemoryQuerySchema`, `PatchSkillSchema`, `PatchToolSchema`, `SetModelSchema`, `SkillNameSchema`, `ToolIdSchema` | `http/agent-tabs.ts` | Inputs of the Hermes-backed tabs until RT.R4. The memory ones follow Hermes' store format; the others are plain checks, left together with them |
| `MCP_SERVER_NAME`, `mcpAddCommand` | `http/settings.ts:27`, `http/mcp-access.ts:12` | Score's entry in a Hermes profile and the `hermes` command that adds it |
| `resolveHermesHome` | `http/workspaces.ts:22`, `http/workspace.ts:15`, `workspace/agent-workspace.ts:4`, `app-routes-work.ts:12` | A Hermes path |
| `HermesUpdates` | `http/hermes-update.ts:13` | Updating Hermes |
