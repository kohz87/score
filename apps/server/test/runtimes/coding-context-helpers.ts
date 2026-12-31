import {
  ChatShorteningsSchema,
  SessionContextSnapshotSchema,
  StreamEventSchema,
  type SessionCompacted,
} from '@score/contract'
import { expect, vi } from 'vitest'
import { defaultJobId } from '../../src/domain/job-sessions.ts'
import { addAgent, db, finished, makeRoom, request, roomId, say } from './coding-runtime-helpers.ts'

// What the tests of the size of a chat ask and wait for, through the real routes.

export const jobId = () => defaultJobId(db.sqlite, roomId)!
export const context = async (agent = 'coder') => {
  const said = await request(
    'GET',
    `/api/agents/${agent}/sessions/score-${roomId}-${agent}/context`,
  )
  expect(said.statusCode, said.body).toBe(200)
  return SessionContextSnapshotSchema.parse(said.json())
}
export const shortenings = async () => {
  const said = await request('GET', `/api/rooms/${roomId}/shortenings`)
  return ChatShorteningsSchema.parse(said.json()).items
}
export const compact = (keep?: string, agent = 'coder') =>
  request(
    'POST',
    `/api/agents/${agent}/sessions/score-${roomId}-${agent}/compact`,
    keep ? { keep } : {},
  )
export const answers = (): SessionCompacted[] =>
  db.sqlite
    .prepare("SELECT seq, ts, type, data FROM events WHERE type = 'session.compacted' ORDER BY seq")
    .all()
    .map((row) => StreamEventSchema.parse({ ...row, data: JSON.parse(String(row['data'])) }))
    .flatMap((event) => (event.type === 'session.compacted' ? [event.data] : []))
export async function answered(keep?: string): Promise<SessionCompacted> {
  const said = await compact(keep)
  expect(said.statusCode, said.body).toBe(202)
  const { commandId } = said.json() as { commandId: string }
  return vi.waitFor(
    () => {
      const found = answers().find((event) => event.commandId === commandId)
      expect(found).toBeDefined()
      return found!
    },
    { timeout: 15_000, interval: 20 },
  )
}
export async function chat(message = '@coder [size:248000] Which colours are on the first page?') {
  await addAgent()
  await makeRoom()
  await say(message)
  await finished()
}
