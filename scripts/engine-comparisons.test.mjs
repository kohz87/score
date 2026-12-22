// RT.R1b: who runs an agent is decided in apps/server/src/engines/ alone (`engineOf`, `isCodingRuntime`). Every other place
// that names an engine, looks up a coding agent or holds the Hermes port type is listed here, counted per file, with its
// reason. The lists only shrink: one more fails, and so does one fewer until its number here is lowered.
// It is a text check. Not seen: a name built at run time or kept in a constant, and a comparison of two variables, and
// in the web a name kept in a list or a table.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { expect, test } from 'vitest'

const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return files(path)
    return /\.[cm]?[jt]sx?$/.test(entry.name) && !/\.(?:test|property)\./.test(entry.name)
      ? [path]
      : []
  })
const read = (root, skip) =>
  files(root)
    .map((path) => ({
      rel: relative(root, path).split(sep).join('/'),
      // Whole-line comments never trip the check.
      text: readFileSync(path, 'utf8')
        .split('\n')
        .filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line))
        .join('\n'),
    }))
    .filter((file) => !skip.test(file.rel))
const count = (sources, pattern) =>
  Object.fromEntries(
    sources
      .map((file) => [file.rel, file.text.match(pattern)?.length ?? 0])
      .filter(([, found]) => found > 0),
  )
const listed = (allowed) =>
  Object.fromEntries(Object.entries(allowed).map(([file, [found]]) => [file, found]))
const total = (allowed) => Object.values(allowed).reduce((sum, [found]) => sum + found, 0)

const SERVER = read('apps/server/src', /^(?:engines|hermes)\//)
const OUTSIDE_LAUNCHER = SERVER.filter((file) => !file.rel.startsWith('runtimes/coding/'))
const WEB = read('apps/web/src', /fixtures|test-data|test-helpers/)

/** An engine's name as a whole string, in SQL too; `score` only beside a runtime or engine: it is an origin as well. */
const NAME =
  /['"`](?:hermes|claude-code|codex|antigravity|opencode)['"`]|(?:runtime|engine)\w*(?:\([^)\n]*\))?\s*[!=]==?\s*['"`]score['"`]/g
const NAMES = {
  'domain/engine/run-records.ts': [1, 'the default of a stored run without a runtime'],
  'domain/orchestration/advisor.ts': [1, 'only Claude Code has an advisor'],
  'domain/orchestration/attempt-rows.ts': [1, 'verifier and lead attempts always run on Hermes'],
  'domain/orchestration/budget.ts': [1, 'verifier and lead attempts always run on Hermes'],
  'domain/orchestration/executor-admission.ts': [1, 'Antigravity takes no steps'],
  'domain/orchestration/executor-preflight.ts': [2, "the type of a worker's runtime"],
  'domain/orchestration/executor-signals.ts': [1, 'Antigravity takes no steps'],
  'domain/orchestration/executor-workflow-preflight.ts': [2, "the type of a worker's runtime"],
  'domain/orchestration/quota-guard.ts': [1, "Antigravity's quota is read per model group"],
  'domain/orchestration/supported-agents.ts': [2, 'the programs that may take steps'],
  'domain/orchestration/views.ts': [8, "cost sources, and the type of a worker's runtime"],
  'domain/routing-dispatch.ts': [1, 'asks engineOf: only Hermes has outside sessions'],
  'domain/workflows/agents.ts': [1, 'a display name'],
  'domain/workflows/views-summary.ts': [8, "cost sources, and the type of a worker's runtime"],
  'http/agent-directory.ts': [1, 'asks engineOf: the directory holds Hermes agents'],
  'http/coding-agents.ts': [1, 'only Claude Code has an advisor'],
  'http/routines.ts': [1, "asks engineOf: routines are Hermes's"],
  'http/subagent-setup.ts': [2, 'asks engineOf, and which control Claude Code has'],
  'http/tasks.ts': [1, 'asks engineOf: the Hermes board knows no other agent'],
  'http/watch.ts': [1, 'reads the runs Hermes made, by the runtime stored on them'],
  'runtimes/coding/antigravity.ts': [1, "the driver's own name"],
  'runtimes/coding/claude-driver.ts': [2, "the driver's own name and efforts"],
  'runtimes/coding/codex-driver.ts': [2, "the driver's own name and program"],
  'runtimes/coding/drivers.ts': [1, 'the table of drivers'],
  'runtimes/coding/models.ts': [1, "Claude Code's model aliases"],
  'runtimes/coding/native-exec.ts': [4, 'finds the native Codex binary'],
  'runtimes/coding/opencode.ts': [1, "the driver's own name"],
  'runtimes/coding/quota-floor.ts': [1, "Antigravity's quota is read per model group"],
  'runtimes/coding/service-admission.ts': [1, 'only Claude Code estimates its cost'],
  'runtimes/coding/service-execution.ts': [
    2,
    'only Claude Code estimates its cost and has an advisor',
  ],
  'runtimes/coding/service-stops.ts': [2, 'only Claude Code estimates its cost'],
  'runtimes/coding/service-views.ts': [12, 'each program reports usage and models its own way'],
}

/** Looking an agent up in the coding agents' table. */
const LOOKUP = /\bcoding_agents\b|\b(?:get|list|is)CodingAgents?\(/g
const LOOKUPS = {
  'domain/agents.ts': [3, "the coding agent's own colour, shape and row"],
  'domain/orchestration/advisor.ts': [1, 'the advisor chosen for a Claude Code agent'],
  'domain/orchestration/executor-admission.ts': [1, 'Antigravity takes no steps'],
  'domain/orchestration/executor-signals.ts': [1, 'Antigravity takes no steps'],
  'domain/orchestration/quota-guard.ts': [1, "the agent's quota floor"],
  'http/agents.ts': [1, "the coding agent's own style"],
  'http/chat-efforts.ts': [1, "the coding agent's own effort and model"],
  'http/coding-agents.ts': [8, "the coding agents' own routes"],
  'http/reports.ts': [1, 'the coding agents behind stored spend, removed ones too'],
  'mcp/access.ts': [1, 'a removed coding agent loses its access'],
}

const PORT = /\b(?:HermesPort|createHermesPort|FakePort|LivePort)\b/
const PORTS = {
  'app.ts': 'makes the raw port when a caller hands in none, and guards it at once',
  'start-server.ts': 'makes the raw port, hands it to the guard and to the lifecycle',
  'app-options.ts': 'the port a caller hands to buildApp, which guards it',
  'app-route-port.ts': 'the directory layer, over the guarded port',
  'domain/approval-outbox.ts': 'takes a port and guards it at once',
  'domain/orchestration/executor-types.ts': 'takes a port; the executor guards it at once',
  'domain/routing-dispatch.ts': 'takes a port and guards it at once',
  'http/agent-directory.ts': 'the directory layer, over the guarded port',
  'start-server-lifecycle.ts': 'starts and stops the raw port; calls nothing else on it',
  'system-status.ts': 'mode and status only',
}

/** In the web: a comparison with an engine's name, or a missing runtime read as Hermes (or as "not coding"). */
const WEB_COMPARISON =
  /[!=]==?\s*['"`](?:hermes|claude-code|codex|antigravity|opencode)['"`]|!\s*(?:[\w.?]+\.)?runtime\b(?!\w)|\bruntime\s*(?:&&|[!=]==?\s*(?:undefined|null)\b)/g
const WEB_PLACES = {
  'bold/BoldAgent.tsx': 2,
  'bold/BoldRecipeRoute.tsx': 2,
  'bold/BoldRecipeText.tsx': 2,
  'bold/BoldWorkspaces.tsx': 2,
  'bold/agent-page/AgentHeader.tsx': 2,
  'bold/bold-recipe-inspector-model.ts': 2,
  'bold/direct/DirectHeader.tsx': 2,
  'bold/hermes-updates/hermes-update-model.ts': 2,
  'bold/models/model-model.ts': 2,
  'bold/quota/DirectQuotaInfo.tsx': 1,
  'bold/quota/QuotaPill.tsx': 1,
  'bold/room/RoomDialogs.tsx': 2,
  'bold/start-job-derive.ts': 2,
  'bold/use-bold-recipe-editor-actions.ts': 2,
  'bold/use-start-job-data.ts': 2,
  'components/runtime-label.ts': 2,
  'routes/orchestrations/NewOrchestrationDialog.tsx': 3,
  'routes/orchestrations/decision-parts.tsx': 2,
  'routes/team/CodingModelCard.tsx': 4,
  'routes/team/CodingPermission.tsx': 4,
  'routes/team/QuotaMeters.tsx': 2,
  'routes/team/coding-agent-permissions.ts': 2,
  'routes/team/quota-view.ts': 7,
  'routes/team/turned-off.ts': 2,
  'routes/workflows/NodeAgentSettings.tsx': 2,
  'routes/workflows/RecipeAddMenu.tsx': 2,
  'routes/workflows/node-inspector-helpers.ts': 4,
}
/** Lower a number with the places it counted; never raise one. */
const MOST = { names: 68, lookups: 19, ports: 10, web: 64 }

test('server code names an engine only where listed', () => {
  expect(count(SERVER, NAME)).toEqual(listed(NAMES))
  expect(total(NAMES)).toBeLessThanOrEqual(MOST.names)
})

test('server code looks up a coding agent only where listed', () => {
  expect(count(OUTSIDE_LAUNCHER, LOOKUP)).toEqual(listed(LOOKUPS))
  expect(total(LOOKUPS)).toBeLessThanOrEqual(MOST.lookups)
})

test('the Hermes port is made or named only where listed', () => {
  const found = SERVER.filter((file) => PORT.test(file.text)).map((file) => file.rel)
  expect(found.sort()).toEqual(Object.keys(PORTS).sort())
  expect(found.length).toBeLessThanOrEqual(MOST.ports)
})

test('the web compares engines only where it did when RT.R1b began', () => {
  expect(count(WEB, WEB_COMPARISON)).toEqual(WEB_PLACES)
  const sum = Object.values(WEB_PLACES).reduce((all, found) => all + found, 0)
  expect(sum).toBeLessThanOrEqual(MOST.web)
})

test('the patterns catch each way of asking', () => {
  for (const line of [
    "if (agent.runtime === 'hermes') return",
    "WHERE id = ? AND runtime = 'claude-code'",
    'switch (runtime) { case "codex": }',
    "if (engineOf(id) === 'score') return",
  ])
    expect(line.match(NAME), line).toHaveLength(1)
  expect("origin === 'score' && from '../hermes/index.ts'".match(NAME)).toBeNull()
  for (const line of [
    'SELECT 1 FROM coding_agents',
    'getCodingAgent(sqlite, id)',
    'isCodingAgent(id)',
  ])
    expect(line.match(LOOKUP), line).toHaveLength(1)
  for (const line of [
    "agent.runtime !== 'hermes'",
    'if (!agent.runtime) return',
    'agent.runtime && x',
    'runtime !== undefined',
  ])
    expect(line.match(WEB_COMPARISON), line).toHaveLength(1)
  expect('!agent.runtimeNote'.match(WEB_COMPARISON)).toBeNull()
})
