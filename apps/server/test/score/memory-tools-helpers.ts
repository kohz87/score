import { ENGINE_CAPABILITIES } from '@score/contract'
import { afterAll, beforeAll } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SearchSource } from '../../src/runtimes/score/gate-facts.ts'
import { memoryForPrompt } from '../../src/knowledge/memory/agent-memory.ts'
import { factsOf } from '../../src/knowledge/memory/lines.ts'
import { claimFolder } from '../../src/knowledge/memory/places.ts'
import { blankNote } from '../../src/runtimes/score/blank-note.ts'
import { KnowledgeVault } from '../../src/knowledge/vault.ts'
import type { Ingest } from '../../src/hub/ingest.ts'
import { redactKeys } from '../../src/redact-keys.ts'
import { FakeProvider } from '../../src/runtimes/score/fake-provider.ts'
import { createGate } from '../../src/runtimes/score/gate.ts'
import { runTurn } from '../../src/runtimes/score/loop.ts'
import { take } from '../../src/runtimes/score/tools/allowed.ts'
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

const vaults = new Map<ScoreDb, KnowledgeVault>()
const joined = new Map<ScoreDb, KnowledgeVault>()
const vaultFor = (db: ScoreDb) => joined.get(db) ?? vaults.get(db)
afterAll(async () => {
  for (const vault of vaults.values()) await vault.close()
})

/** The folder of notes beside this database, joined to it as the server does. */
export async function vaultOf({ db, ingest }: { db: ScoreDb; ingest: Ingest }) {
  const had = vaultFor(db)
  if (had) return had
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'score-memory-')))
  const vault = new KnowledgeVault({
    ...{ vault: join(dir, 'vault'), db, watch: false, stateDir: join(dir, 'state') },
    emit: () => undefined,
    write: (apply) =>
      ingest.submit({
        ...{ source: 'knowledge', identity: randomUUID() },
        apply: ({ sqlite }) => apply(sqlite),
      }),
    blank: blankNote,
  })
  vaults.set(db, vault)
  await vault.start()
  db.tx((sqlite) => {
    for (const id of ['builder', 'reviewer', 'lead']) claimFolder(sqlite, vault.vault, id)
  })
  return vault
}

/** The facts in an agent's folder, note by note. */
export async function factsIn(world: { db: ScoreDb; ingest: Ingest }, agentId = 'builder') {
  const vault = await vaultOf(world)
  const look = world.db.read((sqlite) => vault.memoryOf(sqlite, agentId))
  return look!.files.flatMap(({ body }) => factsOf(body))
}

/** The real engine, loop, gate and memory tools, put together as the server joins them; only the model is made up. */
export function memoryEngine(
  { db, ingest, vault }: { db: ScoreDb; ingest: Ingest; vault?: KnowledgeVault },
  script: Script,
  options: {
    helper?: boolean
    /** With `web_fetch` and `web_search`, which answer with this. */
    web?: { page: string; search: SearchSource }
  } = {},
) {
  // One that the test opened itself, and closes.
  if (vault) joined.set(db, vault)
  const requests: ModelRequest[] = []
  const errors: unknown[] = []
  const onError = (error: unknown) => void errors.push(error)
  const provider = new FakeProvider((request) => {
    requests.push(structuredClone({ ...request, signal: null }) as never)
    return script(request, '')
  })
  const never: ToolRunner = { run: () => Promise.reject(new Error('Not in this test')) }
  const { web } = options
  const page: ToolRunner = {
    run: (allowed) => (take(allowed), Promise.resolve({ state: 'ok', text: web?.page ?? '' })),
  }
  const memory = createMemoryTools({
    ...{ db, now: () => realClock.now(), vault: () => vaultFor(db) },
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
        const texts = { ...spec, memory: memoryForPrompt(vaultFor(db), db.sqlite, profile) }
        return runTurn(texts, deps)
      },
      tools(hooks) {
        const gate = createGate({
          ...{ db, ingest, clock: realClock, placeOf: () => DOCKER, ownRight: memoryRight },
          ...(web && { search: web.search }),
          ...{ onError, ...hooks },
        })
        return {
          gate,
          runners: {
            ...{ shell: never, read_file: never, search_files: never, write_file: never },
            ...{
              edit_file: never,
              web_fetch: web ? page : never,
              mcp: never,
              own: never,
              browser: never,
              desktop: never,
            },
          },
          ownRunners: new Map(MEMORY_TOOL_NAMES.map((name) => [name, memory])),
          ...(web && { webSearch: () => page }),
          placeOf: () => DOCKER,
          facts: (run) => ({
            ...{ hasWorkspace: false, sandboxReady: false, webFetch: web !== undefined, mcp: [] },
            ...(web && { webSearch: true }),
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
      await vaultOf({ db, ingest })
      const { runId } = await engine.startRun(turnFor(db, agentId, 'hello', roomId))
      return ended(db, runId)
    },
  }
}
