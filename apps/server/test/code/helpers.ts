import fs from 'node:fs'
import path from 'node:path'
import type { AgentSummary, SandboxStatus, StreamEvent } from '@score/contract'
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from 'fastify'
import { afterEach, vi } from 'vitest'
import { SESSION_COOKIE } from '../../src/auth/cookies.ts'
import { PairingService } from '../../src/auth/pairing.ts'
import { createCodeChanged, type CodeChanged } from '../../src/code/changed.ts'
import { createCodeFolders, type CodeFolders } from '../../src/code/folders.ts'
import { migrate, type ScoreDb } from '../../src/db/index.ts'
import type { EnginePort } from '../../src/engines/registry.ts'
import { HttpError, registerErrorHandlers } from '../../src/errors.ts'
import { registerCodeFileRoutes } from '../../src/http/code-files.ts'
import { registerWorkspaceRoutes } from '../../src/http/workspace.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { createAgentWorkspaces, type AgentWorkspaces } from '../../src/workspace/agent-workspace.ts'
import type { RootPolicy } from '../../src/workspace/policy.ts'
import { rootPolicyFor } from '../../src/workspace/root-policy.ts'
import { dir, insertRow, migrationDir, open } from '../db-helpers.ts'

// The folders of Code on a real disk: `builder` has a folder of its own, `site` is a project, and `twin` is a project whose
// folder is builder's. Engines, Docker and the clock are made up.

export const NOW = '2026-12-23T08:00:00.000Z'
export type Method = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'DELETE'
export const AGENT = 'agent:builder'
export const PROJECT = 'project:site'
export const TWIN = 'project:twin'

/** The clock of `code.folder.changed`: nothing happens until `pass`. */
export interface HandClock {
  now: number
  pass(ms: number): Promise<void>
}

export interface Place {
  app: FastifyInstance
  db: ScoreDb
  ingest: Ingest
  agents: AgentWorkspaces
  folders: CodeFolders
  changed: CodeChanged
  clock: HandClock
  errors: unknown[]
  /** Refs of `code.folder.changed`, in order, with the time. */
  told: { ref: string; at: number }[]
  /** Who works where, by engine; `asked` counts the questions for a folder. */
  team: Map<string, { cwd: string | null; engine: 'score' | 'hermes' | 'codex'; asked: number }>
  /** Hermes doesn't answer while this is true. */
  off: { hermes: boolean }
  docker: SandboxStatus['docker']
  /** The rules that the running server has for folders, with `home` as the person's (decision 258). */
  policy: RootPolicy
  home: string
  own: string
  site: string
  outside: string
  send(
    method: Method,
    url: string,
    payload?: object,
    headers?: Record<string, string>,
  ): Promise<LightMyRequestResponse>
}

export const code = (ref: string) => `/api/code/folders/${encodeURIComponent(ref)}`
export const q = encodeURIComponent

const openOnes: { close(): Promise<unknown> }[] = []
afterEach(async () => {
  for (const one of openOnes.splice(0)) await one.close()
  vi.unstubAllEnvs()
})

export function storeProject(db: ScoreDb, id: string, folder: string, agentIds: string[] = []) {
  insertRow(db.sqlite, 'workspaces', { id, name: `The ${id}`, path: folder, created_at: NOW })
  for (const agent of agentIds)
    insertRow(db.sqlite, 'workspace_agents', { workspace_id: id, agent_id: agent })
}

export function place(): Place {
  const db = open()
  migrate(db, migrationDir)
  const base = fs.realpathSync(dir)
  const home = path.join(base, 'person')
  const [own, site, outside] = ['own', 'site', 'outside'].map((name) => path.join(home, name))
  for (const folder of [own!, site!, outside!]) fs.mkdirSync(folder, { recursive: true })
  storeProject(db, 'site', site!)
  storeProject(db, 'twin', own!)

  const team: Place['team'] = new Map([['builder', { cwd: own!, engine: 'score', asked: 0 }]])
  const off = { hermes: false }
  const port = {
    engines: {
      async workspaceOf(id: string) {
        const agent = team.get(id)
        if (!agent) throw new HttpError(404, 'not_found', 'Couldn’t find that agent.')
        agent.asked += 1
        return { cwd: agent.cwd, backend: null }
      },
      engineOf: (id: string) => team.get(id)?.engine ?? null,
      async listAgents() {
        if (off.hermes) throw new HttpError(502, 'hermes_unavailable', 'Hermes doesn’t answer.')
        return [...team.keys()].map((id) => ({ id, name: `Agent ${id}` }) as AgentSummary)
      },
    },
  } as unknown as EnginePort
  // The same function as in the running server: rules of a test's own hid that no box got into a folder (BUG NEW GG-24).
  vi.stubEnv('HOME', home)
  const config = { home: path.join(home, '.score'), hermesHome: path.join(home, '.hermes') }
  const policy = rootPolicyFor(config, db)
  const agents = createAgentWorkspaces(port, config, policy)
  const docker: Place['docker'] = { ready: true, reason: null }
  const folders = createCodeFolders({ db, port, agents, policy, docker: async () => docker })
  const ingest = createIngest(db)

  // The looks under way, so that a test can wait for them.
  const looks: Promise<unknown>[] = []
  const watched: Pick<CodeFolders, 'sameFolder'> = {
    sameFolder(one) {
      const look = folders.sameFolder(one)
      looks.push(look)
      return look
    },
  }
  let timer: { at: number; work: () => void } | undefined
  const settle = async () => {
    for (let n = 0; n < 5; n += 1) {
      await new Promise((resolve) => setImmediate(resolve))
      await Promise.allSettled(looks)
      await ingest.drain()
      await ingest.flushListeners()
    }
  }
  const clock: HandClock = {
    now: Date.parse(NOW),
    async pass(ms) {
      const until = clock.now + ms
      await settle()
      while (timer && timer.at <= until) {
        const { at, work } = timer
        timer = undefined
        clock.now = Math.max(clock.now, at)
        work()
        await settle()
      }
      clock.now = until
    },
  }
  const errors: unknown[] = []
  const changed = createCodeChanged({
    ...{ db, ingest, folders: watched, agents },
    onError: (error) => void errors.push(error),
    clock: () => clock.now,
    later(work, ms) {
      const mine = { at: clock.now + ms, work }
      timer = mine
      return () => {
        if (timer === mine) timer = undefined
      }
    },
  })
  const told: Place['told'] = []
  ingest.onCommitted((events) => {
    for (const event of events as StreamEvent[])
      if (event.type === 'code.folder.changed') told.push({ ref: event.data.folder, at: clock.now })
  })

  const app = Fastify()
  registerErrorHandlers(app)
  const pairing = new PairingService()
  app.decorate('pairing', pairing)
  registerWorkspaceRoutes(app, port, config, policy, agents)
  registerCodeFileRoutes(app, { db, folders, changed })
  openOnes.push(app, changed, ingest)
  const cookie = `${SESSION_COOKIE}=${pairing.createSession()}`
  return {
    ...{
      app,
      db,
      ingest,
      agents,
      folders,
      changed,
      clock,
      errors,
      told,
      team,
      off,
      docker,
      policy,
      home,
    },
    ...{ own: own!, site: site!, outside: outside! },
    send: (method, url, payload, headers = {}) =>
      app.inject({ method, url, headers: { cookie, ...headers }, ...(payload && { payload }) }),
  }
}
