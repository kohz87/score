import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AppDetailSchema, type AppCreateRequest, type AppFile, type Message, type StreamEvent } from '@score/contract' // prettier-ignore
import Fastify, {
  type FastifyInstance,
  type InjectOptions,
  type LightMyRequestResponse,
} from 'fastify'
import { afterEach } from 'vitest'
import { createApps, type Apps, type AppsDeps } from '../../src/apps/apps.ts'
import { SESSION_COOKIE } from '../../src/auth/cookies.ts'
import { PairingService } from '../../src/auth/pairing.ts'
import { migrate, type ScoreDb } from '../../src/db/index.ts'
import { storeMessage } from '../../src/domain/rooms-messages.ts'
import type { EnginePort } from '../../src/engines/registry.ts'
import { registerErrorHandlers } from '../../src/errors.ts'
import { registerAppRoutes } from '../../src/http/apps.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { MediaStore } from '../../src/media/store.ts'
import { createAgentWorkspaces } from '../../src/workspace/agent-workspace.ts'
import { etagOf } from '../../src/workspace/workspace-content.ts'
import { dir, insertRow, migrationDir, open } from '../db-helpers.ts'
import { storeProfile } from '../engines/engines-helpers.ts'

export const START = Date.parse('2026-12-23T08:00:00.000Z')
export const DAY = 24 * 60 * 60 * 1000
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

export interface Desk {
  db: ScoreDb
  ingest: Ingest
  apps: Apps
  media: MediaStore
  app: FastifyInstance
  clock: { now: number }
  events: StreamEvent[]
  send(
    method: Method,
    url: string,
    payload?: object,
    headers?: InjectOptions['headers'],
  ): Promise<LightMyRequestResponse>
  /** Puts a file into designer's folder; gives the request that saves it as it is now. */
  put(path: string, content: string | Uint8Array): AppCreateRequest
}

const openOnes: { close(): Promise<unknown> }[] = []
afterEach(async () => {
  for (const one of openOnes.splice(0)) await one.close()
})

/** Two agents, a chat of both with a message of designer's, one alone with designer, and the routes of apps. */
export function desk(more: Partial<AppsDeps> = {}): Desk {
  const db = open()
  migrate(db, migrationDir)
  storeProfile(db, 'builder', 'score')
  storeProfile(db, 'designer', 'score')
  const clock = { now: START }
  const at = new Date(START).toISOString()
  const room = (id: string, change: Record<string, string | null>) =>
    insertRow(db.sqlite, 'rooms', { id, name: id, created_at: at, updated_at: at, ...change })
  room('standup', { kind: 'room', members: '["builder","designer"]' })
  room('direct', { kind: 'direct', lead_agent_id: 'designer', members: '["designer"]' })

  const folder = join(dir, 'designer')
  mkdirSync(folder)
  const port = {
    engines: { workspaceOf: async () => ({ cwd: folder, backend: null }), engineOf: () => null },
  } as unknown as EnginePort
  const workspaces = createAgentWorkspaces(port, { home: join(dir, 'home'), hermesHome: join(dir, 'h') }) // prettier-ignore
  const media = new MediaStore(db, join(dir, 'media'), { clock: () => clock.now })
  const ingest = createIngest(db, { clock: () => clock.now })
  const events: StreamEvent[] = []
  ingest.onCommitted((told) => void events.push(...(told as StreamEvent[])))
  const apps = createApps({ db, ingest, media, workspaces, clock: () => clock.now, ...more })

  const app = Fastify()
  registerErrorHandlers(app)
  const pairing = new PairingService()
  app.decorate('pairing', pairing)
  registerAppRoutes(app, { db, apps, clock: () => clock.now })
  openOnes.push(app, ingest)
  const cookie = `${SESSION_COOKIE}=${pairing.createSession()}`
  const made: Desk = {
    ...{ db, ingest, apps, media, app, clock, events },
    send: (method, url, payload, headers = {}) =>
      app.inject({ method, url, headers: { cookie, ...headers }, ...(payload && { payload }) }),
    put(path, content) {
      const bytes = Buffer.from(content)
      writeFileSync(join(folder, path), bytes)
      const file = { kind: 'workspace', agentId: 'designer', path } as const
      return { roomId: 'standup', messageId: 'made', file, etag: etagOf(bytes) }
    },
  }
  say(made, { id: 'made' })
  return made
}

export function say(
  { db }: Desk,
  { id, agentId = 'designer', roomId = 'standup', parts = [{ kind: 'text', text: 'Here it is.' }], ...rest }:
    { id: string; agentId?: string | null; roomId?: string } & Partial<Pick<Message, 'parts' | 'streaming'>>, // prettier-ignore
): void {
  const at = new Date(START).toISOString()
  const author = agentId === null ? { kind: 'you' as const } : { kind: 'agent' as const, agentId }
  const message = { id, roomId, author, to: [], parts, refs: [], createdAt: at, streaming: false }
  db.tx((sqlite) => storeMessage(sqlite, { ...message, ...rest } as Message, at))
}

export const request = (
  messageId: string,
  file: AppFile,
  roomId = 'standup',
): AppCreateRequest => ({
  ...{ roomId, messageId, file, etag: null },
})
export const detailOf = (answer: { json(): unknown }) => AppDetailSchema.parse(answer.json())

/** The headers of a frame of Score's in a browser that runs scripts. */
export const FRAME = {
  ...{ 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'same-origin' },
  'sec-ch-ua': '"Chromium";v="153"',
}
