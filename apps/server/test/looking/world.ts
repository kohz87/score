import { LOOK_DEFAULTS, type BriefSettings, type LookingSettings } from '@score/contract'
import { randomBytes } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { briefPhone } from '../../src/app-telegram.ts'
import { sealer } from '../../src/auth/sealing.ts'
import type { ScoreDb } from '../../src/db/index.ts'
import { createLooking } from '../../src/domain/looking/runner.ts'
import { saveLooking } from '../../src/domain/looking/settings.ts'
import { openSuggestions } from '../../src/domain/looking/suggestions.ts'
import { chooseMain, mainAgent } from '../../src/domain/main-agent/main.ts'
import { listWithKey } from '../../src/domain/mcp-servers/listing.ts'
import {
  insertMcpServer,
  mcpSecrets,
  mcpServerRow,
  setMcpAgents,
} from '../../src/domain/mcp-servers/store.ts'
import {
  mcpToolsOf,
  saveMcpTools,
  setMcpToolLevel,
  usableTools,
} from '../../src/domain/mcp-servers/tools.ts'
import type { McpToolLevel } from '@score/contract'
import { createTask } from '../../src/domain/score-tasks/store.ts'
import { MadeUpServices, madeUpCode } from '../../src/fake/connector-services.ts'
import { createIngest } from '../../src/hub/ingest.ts'
import { KnowledgeAgentApi } from '../../src/knowledge/agent-api.ts'
import { McpAccessStore } from '../../src/mcp/access.ts'
import type { FakeScripts, FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { runTurn } from '../../src/runtimes/score/loop.ts'
import { createHelpers } from '../../src/runtimes/score/sub-agents/helpers.ts'
import type { Clock, ModelRequest, PriceCall } from '../../src/runtimes/score/types.ts'
import { buildScoreTools } from '../../src/start-server-score-tools.ts'
import { defaultRootPolicy } from '../../src/workspace/policy.ts'
import { INSTALLATION } from '../score/docker-made-up.ts'
import { AGENTS, copyOf, engineOn, rows } from '../score/engine-helpers.ts'
import { vaultOf } from '../score/memory-tools-helpers.ts'
import { madeUpLive } from '../score/tools-live-helpers.ts'
import { resultsOf } from '../../src/runtimes/score/fake-tools.ts'
import { step } from '../score/tools-loop-helpers.ts'

// Looking around over the real engine, loop, gate, own tools and connector client. The model, Google and the time are made up.
// `lead` is the main agent. A server that starts again works on the same database, or on a copy of it as a crash leaves it.

export const LOOK: LookingSettings = {
  ...{ on: true, ...LOOK_DEFAULTS, timezone: 'UTC', sources: ['lists', 'notes'] },
  model: { providerId: 'made-up', model: 'small' },
}
export const BRIEF: BriefSettings = {
  ...{ on: true, at: '08:00', days: 'every', timezone: 'UTC', telegram: false },
}
/** $1 for a million tokens in and $10 for a million out; the reply of `step` costs 0.0003. */
export const PRICE: PriceCall = ({ usage }) =>
  usage
    ? {
        ...{ kind: 'reported', priceVersion: null },
        usd: (usage.input * 1 + usage.output * 10) / 1_000_000,
      }
    : { kind: 'unknown' }

export type Ask = [name: string, args: object]
/** What a model says: tools to call, one answer after another, and then its last text. */
export const script =
  (asks: readonly (readonly Ask[])[], last: (request: ModelRequest) => string): FakeScripts =>
  (request): FakeStep[] => {
    const before = request.messages.filter(({ role }) => role === 'assistant').length
    const next = asks[before]
    if (!next) return step(last(request))
    return step(
      '',
      ...next.map(([name, args], i) => ({
        ...{ callId: `c-${before}-${i}`, args },
        // A model may ask for a tool that isn't offered.
        name: request.tools.find((tool) => tool.name.endsWith(name))?.name ?? name,
      })),
    )
  }
export const saidIn = (request: ModelRequest) => resultsOf(request)
export const suggest = (...suggestions: object[]): string => JSON.stringify({ suggestions })
export const about = (id: string, more: object = {}) => ({
  ...{ title: `Look at ${id}`, why: 'It waits.', source: { kind: 'task', id }, action: null },
  ...more,
})

type Made = Pick<ReturnType<typeof copyOf>, 'db'>

export async function lookingWorld(from?: ScoreDb, { at = '2026-12-23T09:30:00.000Z' } = {}) {
  const copy = copyOf(from)
  await copy.ingest.close()
  let time = Date.parse(at)
  const clock: Clock = { now: () => time, sleep: (ms, signal) => wait(Math.min(ms, 5), undefined, { signal }) } // prettier-ignore
  const made = { ...copy, ingest: createIngest(copy.db, { clock: clock.now }) }
  const { db, ingest } = made
  const { sqlite } = db
  const live = madeUpLive(made)
  const { programs, home, errors } = live
  const services = new MadeUpServices()
  const box = sealer(randomBytes(32))
  const now = () => new Date(time).toISOString()
  const onError = (error: unknown) => void errors.push(error)
  const tools = buildScoreTools({
    ...{ ...made, clock, programs, home, net: services.net, sealer: () => box, fake: false },
    ...{ secrets: mcpSecrets(() => box), installationId: INSTALLATION, onError },
    helpers: createHelpers({ ...{ ...made, clock, priceCall: PRICE, onError } }),
    policy: defaultRootPolicy([home]),
    onNote: () => undefined,
  })
  // The files of the notes aren't in the copy.
  const vault = from ? undefined : await vaultOf(made)
  tools.connect(
    (vault ? { vault, knowledge: new KnowledgeAgentApi(vault, db, clock.now) } : {}) as never,
  )
  if (!from)
    db.tx((tx) => {
      for (const id of AGENTS) {
        tx.prepare('INSERT INTO agents_proj (id, detail) VALUES (?, ?)').run(
          id,
          JSON.stringify({
            ...{ id, name: id, role: `The ${id}`, runtime: 'score', status: 'idle', served: true },
            ...{ style: { color: '#19C39A', shape: 'hexagon' }, activity: '', model: null },
            ...{
              tagline: '',
              personality: { excerpt: '', source: 'profile' },
              skills: [],
              memory: [],
            },
            ...{ reportsTo: null, worksIn: null, rulesFile: null, helpersMax: null },
            ...{ tools: [], routines: [], channels: [], permissions: [] },
          }),
        )
        new McpAccessStore({ sqlite: tx, tx: <T>(work: (s: typeof tx) => T) => work(tx) } as never).patch(id, { enabled: true, writesEnabled: true }) // prettier-ignore
      }
      chooseMain(tx, 'lead', now())
    })

  const model = { scripts: script([], () => suggest()) as FakeScripts, price: PRICE }
  const held: { hold: string | null; onStream: (() => void) | null } = {
    hold: null,
    onStream: null,
  }
  const open = () => {
    const parts = engineOn(made, {
      ...{ runTurn, clock, tools: tools.engineTools, onError },
      priceCall: (call) => model.price(call),
      scripts: (request, n) => {
        held.onStream?.()
        return typeof model.scripts === 'function' ? model.scripts(request, n) : (model.scripts[n - 1] ?? []) // prettier-ignore
      },
    })
    const looking = createLooking({
      ...{ db, ingest, engine: parts.engine, clock: clock.now, hold: () => held.hold, onError },
      ...{ calendarMs: 200, phone: briefPhone },
    })
    return { ...parts, looking }
  }
  let server = open()

  const w = {
    ...{ db, ingest, sqlite, errors, services, vault, tools, model, held, now, secretsBox: box },
    get server() {
      return server
    },
    get time() {
      return time
    },
    set time(to: number) {
      time = to
    },
    home: () => mainAgent(sqlite)!,
    set(change: { look?: Partial<LookingSettings> | null; brief?: Partial<BriefSettings> | null }) {
      db.tx((tx) =>
        saveLooking(
          tx,
          mainAgent(tx)!.agentId,
          {
            ...(change.look === undefined ? {} : { look: change.look === null ? { ...LOOK, on: false } : { ...LOOK, ...change.look } }), // prettier-ignore
            ...(change.brief === undefined ? {} : { brief: change.brief === null ? { ...BRIEF, on: false } : { ...BRIEF, ...change.brief } }), // prettier-ignore
          },
          now(),
        ),
      )
    },
    /** One look around now, to its end. Answers the requests that were sent for it. */
    async look(): Promise<ModelRequest[]> {
      const before = server.provider.requests.length
      await server.looking.now('look')
      return server.provider.requests.slice(before)
    },
    async tick() {
      await server.looking.tick()
      await server.looking.idle()
    },
    /** The process ends in order, and a new one starts on the same files. */
    async restart() {
      await server.looking.close()
      await server.engine.close()
      server = open()
      await server.engine.recover()
    },
    async close() {
      await server.looking.close()
      await server.engine.close()
      await ingest.close()
    },
    task(title: string, more: Partial<Parameters<typeof createTask>[1]> = {}): string {
      const task = { title, createdBy: 'you', origin: 'person', wanted: false, ...more } as const
      return db.tx((tx) => createTask(tx, task, now()).task.id)
    },
    open: () => openSuggestions(sqlite, mainAgent(sqlite)!.agentId, now()),
    /** Signs in to Google's mail and calendar, for `lead`, with these levels. */
    async google(level: McpToolLevel = 'run'): Promise<void> {
      const { signIns } = tools.mcp
      const who = { browser: 'a browser', returnTo: 'http://127.0.0.1:8740/b/connectors/signed-in' }
      const typed = { id: 'made-up.apps.example', secret: 'made-up-client-secret-1' }
      const address = await signIns.flow.startGoogle(['gmail.read', 'calendar.read'], who, typed)
      const state = new URL(address).searchParams.get('state')!
      const iss = 'https://accounts.google.com'
      await signIns.flow.finish(who, { state, iss, code: madeUpCode(address) })
      for (const id of ['gmail', 'google-calendar']) {
        await listWithKey(
          { db, net: services.net, now, keys: signIns.keys },
          mcpServerRow(sqlite, id)!,
        )
        db.tx((tx) => {
          setMcpAgents(tx, id, ['lead'], now())
          for (const tool of mcpToolsOf(tx, id))
            setMcpToolLevel(tx, { serverId: id, ...tool }, level, now())
        })
      }
    },
  }
  return w
}
export type LookingWorld = Awaited<ReturnType<typeof lookingWorld>>
export const allRows = ({ db }: Made, sql: string, ...args: string[]) => rows(db, sql, ...args)

/** A connector of somebody's, ticked for `lead`, with tools that may run. `hint`: what its server says of a tool, 1 for reading. */
export function connector(
  w: Pick<LookingWorld, 'db' | 'now'>,
  id: string,
  tools: readonly { name: string; hint: 0 | 1 | null; description?: string; schema?: object }[],
  host = `${id}.example.net`,
): void {
  const url = `https://${host}/mcp`
  const none = { local: false, auth: 'none', headerName: null, secretSealed: null } as const
  w.db.tx((tx) => {
    insertMcpServer(
      tx,
      { id, label: `The ${id}`, url, origin: `https://${host}`, ...none },
      w.now(),
    )
    const listed = tools.map(({ name, hint, description = 'Reads', schema = {} }) => ({
      ...{ name, description, inputSchema: { type: 'object', ...schema } },
      ...(hint === null ? {} : { annotations: { readOnlyHint: hint === 1 } }),
    }))
    saveMcpTools(tx, id, usableTools(listed, null), w.now())
    setMcpAgents(tx, id, ['lead'], w.now())
    for (const tool of mcpToolsOf(tx, id))
      setMcpToolLevel(tx, { serverId: id, ...tool }, 'run', w.now())
  })
}
/** What Google's mail answers to every call from now on. */
export function mailSays(w: LookingWorld, threads: readonly object[]): void {
  w.services.before = ({ host, body }) => {
    if (!host.startsWith('gmailmcp') || !body.includes('tools/call')) return undefined
    const { id } = JSON.parse(body) as { id: number }
    const content = [{ type: 'text', text: JSON.stringify({ threads }) }]
    return { status: 200, body: { jsonrpc: '2.0', id, result: { content } } }
  }
}
