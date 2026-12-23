import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AppCreateRequest, Message, StreamEvent } from '@score/contract'
import Fastify, { type FastifyInstance } from 'fastify'
import { createApps } from '../../src/apps/apps.ts'
import { SESSION_COOKIE } from '../../src/auth/cookies.ts'
import { PairingService } from '../../src/auth/pairing.ts'
import { migrate, openDatabase } from '../../src/db/index.ts'
import { storeMessage } from '../../src/domain/rooms-messages.ts'
import type { EnginePort } from '../../src/engines/registry.ts'
import { registerErrorHandlers } from '../../src/errors.ts'
import { registerAppRoutes } from '../../src/http/apps.ts'
import { createIngest } from '../../src/hub/ingest.ts'
import { MediaStore } from '../../src/media/store.ts'
import { createAgentWorkspaces } from '../../src/workspace/agent-workspace.ts'
import { etagOf } from '../../src/workspace/workspace-content.ts'

/**
 * For e2e/v2-apps.spec.ts: the real routes and the real store of the apps over a database of their own, without vitest
 * (helpers.ts has them for the tests here). They know no model and renew nothing: v2-apps-use.spec.ts does that on the real server.
 */
export function appsStage(
  tell: (event: StreamEvent) => void,
  roomId = 'team-room',
  app: FastifyInstance = Fastify(),
) {
  const dir = mkdtempSync(join(tmpdir(), 'score-apps-stage-'))
  const db = openDatabase(join(dir, 'home', 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  const at = new Date().toISOString()
  db.sqlite
    .prepare(
      `INSERT INTO model_providers (id, kind, label, base_url, origin, pricing, created_at, updated_at)
       VALUES ('example', 'openai-compatible', 'Example', 'https://models.example', 'https://models.example', 'none', ?, ?)`,
    )
    .run(at, at)
  for (const id of ['builder', 'designer'])
    db.sqlite
      .prepare(
        `INSERT INTO agent_profiles (id, name, engine, provider_id, model, created_at, updated_at)
         VALUES (?, ?, 'score', 'example', 'example-large', ?, ?)`,
      )
      .run(id, id, at, at)
  db.sqlite
    .prepare(
      `INSERT INTO rooms (id, name, kind, members, created_at, updated_at)
       VALUES (?, 'Weekly stand-up', 'room', '["builder","designer"]', ?, ?)`,
    )
    .run(roomId, at, at)

  const folder = join(dir, 'designer')
  mkdirSync(folder)
  const port = {
    engines: { workspaceOf: async () => ({ cwd: folder, backend: null }), engineOf: () => null },
  } as unknown as EnginePort
  const workspaces = createAgentWorkspaces(port, { home: join(dir, 'home'), hermesHome: join(dir, 'h') }) // prettier-ignore
  const media = new MediaStore(db, join(dir, 'media'))
  const ingest = createIngest(db)
  ingest.onCommitted((told) => (told as StreamEvent[]).forEach(tell))
  const apps = createApps({ db, ingest, media, workspaces })
  registerErrorHandlers(app)
  const pairing = new PairingService()
  app.decorate('pairing', pairing)
  registerAppRoutes(app, { db, apps })
  const cookie = `${SESSION_COOKIE}=${pairing.createSession()}`

  return {
    ...{ apps, cookie },
    /** A message of designer's in the room. */
    say(id: string, parts: Message['parts'] = [{ kind: 'text', text: 'Here it is.' }]) {
      const message = { id, roomId, author: { kind: 'agent', agentId: 'designer' }, to: [], parts, refs: [], createdAt: at, streaming: false } // prettier-ignore
      db.tx((sqlite) => storeMessage(sqlite, message as Message, at))
    },
    /** Puts a page into designer's folder; gives the request that saves it. */
    put(path: string, html: string, messageId: string): AppCreateRequest & { etag: string } {
      const bytes = Buffer.from(html)
      writeFileSync(join(folder, path), bytes)
      const file = { kind: 'workspace', agentId: 'designer', path } as const
      return { roomId, messageId, file, etag: etagOf(bytes) }
    },
    async send(
      method: string,
      url: string,
      headers: Record<string, string> = {},
      payload?: string | null,
    ) {
      const answer = await app.inject({
        method: method as 'GET',
        url,
        headers: { ...headers, cookie },
        ...(payload && { payload }),
      })
      const kept = Object.entries(answer.headers).map(([name, value]) => [name, String(value)])
      return {
        status: answer.statusCode,
        headers: Object.fromEntries(kept) as Record<string, string>,
        body: answer.rawPayload,
      }
    },
    async close() {
      await app.close()
      await ingest.close()
      db.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
export type AppsStage = ReturnType<typeof appsStage>
