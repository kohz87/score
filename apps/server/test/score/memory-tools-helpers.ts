import { ENGINE_CAPABILITIES } from '@score/contract'
import { afterAll, beforeAll } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { memorySection } from '../../src/domain/score-agents/memory.ts'
import type { Ingest } from '../../src/hub/ingest.ts'
import { redactKeys } from '../../src/redact-keys.ts'
import { FakeProvider } from '../../src/runtimes/score/fake-provider.ts'
import { createGate } from '../../src/runtimes/score/gate.ts'
import { runTurn } from '../../src/runtimes/score/loop.ts'
import {
  createMemoryTools,
  MEMORY_TOOL_NAMES,
  memoryRight,
  memorySpecs,
} from '../../src/runtimes/score/tools/memory-tools.ts'
import { toolText } from '../../src/runtimes/score/tools/tool-text.ts'
import type { ToolRunner } from '../../src/runtimes/score/tools/types.ts'
import type { ModelRequest } from '../../src/runtimes/score/types.ts'
import { ended, engineOn, realClock, turnFor } from './engine-helpers.ts'
import { DOCKER } from './gate-helpers.ts'
import type { Script } from './team-helpers.ts'

/** The capability as it is since RT.R4, whatever a test beside it sets, for a whole file. */
export function withMemory(): void {
  const score = ENGINE_CAPABILITIES.score as { memory: boolean }
  const before = score.memory
  beforeAll(() => void (score.memory = true))
  afterAll(() => void (score.memory = before))
}

/** The real engine, loop, gate and memory tools, put together as the server joins them; only the model is made up. */
export function memoryEngine(
  { db, ingest }: { db: ScoreDb; ingest: Ingest },
  script: Script,
  options: { helper?: boolean } = {},
) {
  const requests: ModelRequest[] = []
  const errors: unknown[] = []
  const onError = (error: unknown) => void errors.push(error)
  const provider = new FakeProvider((request) => {
    requests.push(structuredClone({ ...request, signal: null }) as never)
    return script(request, '')
  })
  const never: ToolRunner = { run: () => Promise.reject(new Error('Not in this test')) }
  const memory = createMemoryTools({
    ...{ db, now: () => realClock.now() },
    toolText: (bytes) => toolText(bytes, redactKeys),
  })
  const { engine } = engineOn(
    { db, ingest },
    {
      ...{ onError, provider: () => provider },
      // Read once, when the turn begins.
      runTurn(spec, deps) {
        const { profile } = db.sqlite
          .prepare('SELECT profile FROM runs WHERE id = ?')
          .get(spec.runId) as { profile: string }
        const texts = { ...spec, memory: memorySection(db.sqlite, profile) }
        return runTurn(texts, deps)
      },
      tools(hooks) {
        const gate = createGate({
          ...{ db, ingest, clock: realClock, placeOf: () => DOCKER, ownRight: memoryRight },
          ...{ onError, ...hooks },
        })
        return {
          gate,
          runners: {
            ...{ shell: never, read_file: never, search_files: never, write_file: never },
            ...{ edit_file: never, web_fetch: never, mcp: never, own: never, browser: never },
          },
          ownRunners: new Map(MEMORY_TOOL_NAMES.map((name) => [name, memory])),
          placeOf: () => DOCKER,
          facts: (run) => ({
            ...{ hasWorkspace: false, sandboxReady: false, webFetch: false, mcp: [] },
            own: memorySpecs(db.sqlite, { ...run, ...options }),
          }),
          stopSandboxes: () => Promise.resolve('stopped' as const),
          cleanUp: () => Promise.resolve(),
        }
      },
    },
  )
  return {
    ...{ engine, requests, errors },
    /** Says something to the agent, in its Direct chat or in the room, and waits for the end. */
    async turn(agentId = 'builder', roomId?: string) {
      const { runId } = await engine.startRun(turnFor(db, agentId, 'hello', roomId))
      return ended(db, runId)
    },
  }
}
