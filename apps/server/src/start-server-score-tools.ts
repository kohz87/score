import type { DatabaseSync } from 'node:sqlite'
import type { SandboxStatus } from '@score/contract'
import type { JSONSchema7 } from 'json-schema'
import { createRunTexts } from './code/run-texts.ts'
import type { Sealer } from './auth/sealing.ts'
import type { ConnectorPrograms } from './connector-programs/programs.ts'
import type { ScoreDb } from './db/index.ts'
import { createTurnTools } from './domain/mcp-servers/listing.ts'
import { createSignIns, type SignIns } from './domain/connector-sign-in/sign-ins.ts'
import { mcpServerRow, type McpSecrets } from './domain/mcp-servers/store.ts'
import type { McpToolForModel } from './domain/mcp-servers/tools.ts'
import { getScoreAgent } from './domain/score-agents/store.ts'
import type { SearchModels } from './domain/web-search/models.ts'
import type { ProgramSearch } from './domain/web-search/program.ts'
import type { SearchNow } from './domain/web-search/setting.ts'
import { MadeUpServices } from './fake/connector-services.ts'
import type { Ingest } from './hub/ingest.ts'
import { McpAccessStore } from './mcp/access.ts'
import type { HandlerDeps } from './mcp/handlers/types.ts'
import { HttpError } from './errors.ts'
import { memoryForPrompt, type ReadMemory } from './knowledge/memory/agent-memory.ts'
import type { KnowledgeVault } from './knowledge/vault.ts'
import type { MediaStore } from './media/store.ts'
import type { PinnedDeps } from './net/pinned-client.ts'
import { redactKeys } from './redact-keys.ts'
import {
  createBrowserDesks,
  type BrowserDeskDeps,
  type BrowserDesks,
  type DeskPart,
  type DeskQuestions,
} from './runtimes/score/browser-desks.ts'
import { createFolderWatch } from './runtimes/score/made-files/watch.ts'
import { createGate } from './runtimes/score/gate.ts'
import { inTime } from './runtimes/score/sandbox/docker-client.ts'
import type { MakeGate } from './runtimes/score/sub-agents/child-gate.ts'
import type { Helpers } from './runtimes/score/sub-agents/helpers.ts'
import type { McpTool } from './runtimes/score/tool-specs.ts'
import { ASK_PERSON, createAskPerson } from './runtimes/score/tools/ask-person.ts'
import { take } from './runtimes/score/tools/allowed.ts'
import { createDesktopTool } from './runtimes/score/tools/desktop.ts'
import { createBrowserTool } from './runtimes/score/tools/browser.ts'
import { createFileTools } from './runtimes/score/tools/file-tools.ts'
import { createKnownItems } from './runtimes/score/tools/known-items.ts'
import { createMcpTool } from './runtimes/score/tools/mcp-tool.ts'
import { createOwnTools, servedTools } from './runtimes/score/tools/own-tools.ts'
import { createSeenFiles } from './runtimes/score/tools/seen-files.ts'
import { createTeamTools } from './runtimes/score/team-tools.ts'
import { createShellTool } from './runtimes/score/tools/shell-tool.ts'
import { toolText } from './runtimes/score/tools/tool-text.ts'
import type { Place, ToolRunner } from './runtimes/score/tools/types.ts'
import { createWebFetch } from './runtimes/score/tools/web-fetch.ts'
import { createWebSearch } from './runtimes/score/tools/web-search.ts'
import type { SearchServiceFor } from './runtimes/score/search-services/types.ts'
import { readWorkspaceRules } from './runtimes/score/tools/workspace-rules.ts'
import type { EngineTools, WaitHooks } from './runtimes/score/turn-tools.ts'
import type { ProviderFor } from './runtimes/score/types.ts'
import {
  fakeSandboxes,
  liveSandboxes,
  type LiveSandboxDeps,
  type ScoreSandboxes,
} from './start-server-score-sandboxes.ts'

// The only place that makes the gate, the sandboxes, the runners and the MCP client of Score's own agents (RT.R3-15, invariant
// R3-15a). The engine gets them, and nobody else can reach a runner.

/** What the server makes after the engine: the tools of rooms, tasks, notes, boards and apps use them. */
export type LaterParts = Pick<
  HandlerDeps,
  'port' | 'knowledge' | 'orchestrator' | 'boards' | 'apps' | 'phone'
> & { vault?: KnowledgeVault }

export interface PersonBox extends Pick<ScoreSandboxes, 'stopCommand'> {
  sandbox: Pick<ScoreSandboxes['sandbox'], 'run'>
  docker(): Promise<SandboxStatus['docker']>
}

/** Makes the agents' screens. What a page may do there is asked of the gate's own table. */
export type MakeDeskPart = (questions: DeskQuestions) => DeskPart

export interface ScoreTools {
  /** For the engine alone. */
  engineTools(this: void, hooks: WaitHooks): EngineTools
  /** For every prompt. */
  memory: ReadMemory
  /** Before the first turn. In more than one go, as the parts are made. */
  connect(this: void, parts: Partial<LaterParts>): void
  /** Only what a route may ask. */
  sandboxes: Pick<ScoreSandboxes, 'status' | 'localOffer'> & {
    /** Why no Linux desktop can start here, as a sentence; null: one can. */
    noDesktop(this: void): string | null
  }
  /** For Code alone (RT.U4-9): what a person starts, in Docker, without network and under the row of its command. */
  person: PersonBox
  /** For the routes of MCP servers. `net` is undefined in live mode: the real network. */
  mcp: {
    secrets: McpSecrets
    signIns: SignIns
    net: PinnedDeps | undefined
    programs: ConnectorPrograms | undefined
  }
  /** The agent has no screen any more: what is known of its pages goes, and its desk stops. */
  endScreen(this: void, agentId: string): void
}

/** What a web search goes through now, and what asks there. In fake mode the provider is made up, like the models. */
export interface WebSearching {
  now(this: void, sqlite: DatabaseSync): SearchNow
  provider: ProviderFor
  models: SearchModels
  serviceFor: SearchServiceFor
  program: ProgramSearch
}

export interface ScoreToolsDeps extends Omit<LiveSandboxDeps, 'db'> {
  fake: boolean
  db: ScoreDb
  ingest: Ingest
  secrets: McpSecrets
  /** For the sign-ins of connectors. */
  sealer(this: void): Sealer
  helpers: Pick<Helpers, 'join'>
  /** For the server's log: Score's own words, and never those of a server or a model. */
  onNote(this: void, text: string): void
  /** Tests only: a made-up network. Fake mode has none, whatever is given here. */
  net?: PinnedDeps | undefined
  media?: Pick<MediaStore, 'store'> | undefined
  /** Left out: no agent can search the web. */
  search?: WebSearching | undefined
  desks?: MakeDeskPart | undefined
  /** Connectors that are programs here. Left out: none runs. */
  connectorPrograms?: ConnectorPrograms | undefined
}

/** The tools of fake mode that would leave this computer. */
const fakeAnswer = (text: string): ToolRunner => ({
  run(allowed) {
    take(allowed)
    return Promise.resolve({ state: 'ok', text })
  },
})

const NO_DESKTOPS = 'Score can’t give its agents a Linux desktop here.'
/** Without screens. The gate refuses these calls before it, so this is only for the case that it doesn't. */
const NO_SCREEN: ToolRunner = {
  run(allowed) {
    take(allowed)
    return Promise.resolve({ state: 'error', text: "This tool isn't available to you." })
  },
}

/** Where the agent works, by its settings. Without a folder that is `''`, and no command or file tool runs. Null: no such agent. */
export function placeOf(sqlite: DatabaseSync, agentId: string): Place | null {
  const agent = getScoreAgent(sqlite, agentId)
  return agent && { sandbox: agent.sandbox, network: agent.network, folder: agent.workspace ?? '' }
}

export function buildScoreTools(deps: ScoreToolsDeps): ScoreTools {
  const { fake, db, ingest, clock, secrets, onError, onNote, search } = deps
  const programs = deps.connectorPrograms
  const sandboxes = fake
    ? fakeSandboxes(clock, createFolderWatch({ db, clock, onError }))
    : liveSandboxes(deps)
  // Fake mode's network has only the made-up services in it, and they are part of this process.
  const net = fake ? new MadeUpServices().net : deps.net
  const signIns = createSignIns({
    ...{ db, secrets, sealer: deps.sealer, ingest, net, onError },
    now: () => clock.now(),
  })
  const { keys } = signIns
  const text = (bytes: Buffer) => toolText(bytes, redactKeys)
  const seen = createSeenFiles()
  const known = createKnownItems()
  const handlers: HandlerDeps & { vault?: KnowledgeVault } = {
    db,
    ingest,
    access: new McpAccessStore(db, clock.now),
    port: { taskAction: () => Promise.reject(new Error('The server is still starting')) },
    clock: clock.now,
  }
  const mcpTools = createTurnTools({
    db,
    secrets,
    keys,
    ...{ clock, net, programs },
    leftOut: (serverId, why) => onNote(`The MCP server ${serverId} was left out of a turn: ${why}`),
  })
  /** What each turn was shown of outside servers, as it was at its start. */
  const listed = new Map<string, McpTool[]>()

  /** Both know the other: a page that wants to go elsewhere is judged by the gate's table. Set before the first turn. */
  let screens: { part: DeskPart; desks: BrowserDesks } | null = null
  const makeScreens = (ownRight: BrowserDeskDeps['ownRight']) => {
    if (!deps.desks) return null
    const part = deps.desks({
      mayLeave: async (...asked) => (await screens?.desks.mayLeave(...asked)) ?? false,
      allowPort: (...asked) => screens?.desks.allowPort(...asked) ?? false,
    })
    screens = { part, desks: createBrowserDesks({ db, part, placeOf, ownRight }) }
    return screens
  }
  const keepPicture = (bytes: Buffer, type = 'image/png'): string | null => {
    try {
      return deps.media?.store(bytes, type).mediaId ?? null
    } catch (error) {
      // Too large, or the store is full.
      if (error instanceof HttpError) return null
      throw error
    }
  }

  const engineTools = (hooks: WaitHooks): EngineTools => {
    const { sandbox } = sandboxes
    const common = { db, ingest, clock, onError, ...hooks }
    const team = createTeamTools({
      ...{ db, clock, toolText: text, onError },
      // Leading is offered only by a turn of the orchestrator, so it is there by then.
      orchestrator: () => handlers.orchestrator!,
      vault: () => handlers.vault,
    })
    const { ownRight } = team
    const screen = makeScreens(ownRight)
    const makeGate: MakeGate = (own) =>
      createGate({
        ...{
          ...common,
          placeOf,
          ownRight,
          browser: screen?.desks,
          search: search?.now,
          known,
        },
        ...own,
      })
    const gate = makeGate(common)
    const askPerson = createAskPerson(common)
    const notes = createRunTexts({ db, home: deps.home, clock: () => clock.now(), onError })
    const files = createFileTools({ sandbox, redactKeys, seen, notes })
    const parts: EngineTools = {
      gate,
      runners: {
        shell: createShellTool({ sandbox, redactKeys }),
        read_file: files,
        search_files: files,
        write_file: files,
        edit_file: files,
        web_fetch: fake ? fakeAnswer('A made-up page.') : createWebFetch({ toolText: text, net }),
        mcp: createMcpTool({ db, secrets, keys, toolText: text, net, programs, known }),
        browser: screen
          ? createBrowserTool({
              ...{ ...screen, ...hooks, clock, keepPicture, toolText: text },
              sessionOf: (runId) => sessionOf(db.sqlite, runId),
            })
          : NO_SCREEN,
        desktop: screen
          ? createDesktopTool({
              ...{ part: screen.part, ...hooks, clock, keepPicture, toolText: text },
              sessionOf: (runId) => sessionOf(db.sqlite, runId),
            })
          : NO_SCREEN,
        own: createOwnTools({ handlers, askPerson, toolText: text, onError }),
      },
      webSearch:
        search &&
        createWebSearch({
          ...{ db, clock, provider: search.provider, models: search.models, toolText: text },
          ...{ serviceFor: search.serviceFor, program: search.program },
          now: () => db.read(search.now),
        }),
      ownRunners: team.ownRunners,
      leadBegan: team.leadBegan,
      placeOf,
      facts({ agentId, runId, place }) {
        const served = new Set([
          ASK_PERSON.name,
          ...servedTools(handlers).map(({ name }) => name),
          ...team.ownRunners.keys(),
        ])
        const hasWorkspace = place.folder !== ''
        const agent = getScoreAgent(db.sqlite, agentId)
        return {
          hasWorkspace,
          sandboxReady: hasWorkspace && sandboxes.ready(place),
          webFetch: true,
          browser: screen?.part.unready() === null && agent?.screen === true,
          desktop: screen?.part.unready('desktop') === null && agent?.desktop === true,
          webSearch: agent?.webSearch === true && search?.now(db.sqlite).on === true,
          own: team.ownSpecs(db.sqlite, { agentId, runId }).filter(({ name }) => served.has(name)),
          mcp: listed.get(runId) ?? [],
        }
      },
      async prepare({ agentId, runId, place }, signal) {
        await Promise.all([
          place.folder === '' ? undefined : sandboxes.look(place, signal),
          mcpTools(agentId, signal).then((tools) => {
            listed.set(runId, labelled(db.sqlite, tools))
          }),
        ])
      },
      readRules: async (run, signal) =>
        readWorkspaceRules(sandbox, redactKeys, gate.allowRulesRead(run), signal),
      leftOut(run, names) {
        const servers = [...new Set(names.map(({ serverId }) => serverId))].join(', ')
        onNote(`${names.length} MCP tools didn’t fit into a turn of ${run.agentId} (${servers})`)
      },
      stopSandboxes: async (runId) =>
        (await inTime(clock, sandboxes.stop(runId), STOP_MS)) ?? 'unconfirmed',
      // Together, and neither keeps the other from working.
      async cleanUp() {
        await Promise.all([
          sandboxes.cleanUp(),
          screen?.part.cleanUp?.().catch(onError),
          programs?.cleanUp().catch(onError),
        ])
      },
      answerQuestion: (req) => Promise.resolve(askPerson.answered(req)),
      runEnded(runId) {
        seen.forget(runId)
        known.forget(runId)
        listed.delete(runId)
        team.runEnded(runId)
        screen?.part.runEnded?.(runId)
      },
      close: () => sandboxes.close(),
    }
    return deps.helpers.join(parts, makeGate)
  }
  const noDesktop = () => (screens ? screens.part.unready('desktop') : NO_DESKTOPS)
  return {
    engineTools,
    memory: (sqlite, agentId) => memoryForPrompt(handlers.vault, sqlite, agentId),
    connect: (parts) => void Object.assign(handlers, parts),
    sandboxes: {
      async status() {
        await screens?.part.look?.()
        const status = await sandboxes.status()
        const desktop = noDesktop()
        const all = { ...status, desktop: { ready: desktop === null, reason: desktop } }
        if (!screens) return all
        const reason = screens.part.unready()
        return { ...all, desk: { ready: reason === null, reason } }
      },
      noDesktop,
      localOffer: (on) => sandboxes.localOffer(on),
    },
    person: personBox(sandboxes),
    mcp: { secrets, signIns, net, programs },
    endScreen(agentId) {
      if (!screens) return
      screens.desks.forget(agentId)
      screens.part.stop(agentId).catch(onError)
    },
  }
}

/** The box as Code has it. A run of an agent can't be started through it, nor anything outside Docker. */
export const personBox = (
  sandboxes: Pick<ScoreSandboxes, 'sandbox' | 'stopCommand' | 'status'>,
): PersonBox => ({
  sandbox: {
    run(request) {
      const { place, for: owner } = request
      const ours = owner.codeCommandId !== undefined && place.sandbox === 'docker' && !place.network
      return ours ? sandboxes.sandbox.run(request) : Promise.resolve({ kind: 'unavailable' })
    },
  },
  stopCommand: (id) => sandboxes.stopCommand(id),
  docker: async () => (await sandboxes.status()).docker,
})

function sessionOf(sqlite: DatabaseSync, runId: string): string | null {
  const row = sqlite.prepare('SELECT session_id FROM runs WHERE id = ?').get(runId)
  return row ? String(row['session_id']) : null
}

const labelled = (sqlite: DatabaseSync, tools: readonly McpToolForModel[]): McpTool[] =>
  tools.map(({ inputSchema, ...tool }) => ({
    ...tool,
    parameters: inputSchema as JSONSchema7,
    label: mcpServerRow(sqlite, tool.serverId)?.label ?? tool.serverId,
  }))

/** A server that ends waits no longer than this. What isn't known to be gone keeps its row, and the next start ends it. */
const STOP_MS = 10_000
