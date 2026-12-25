import { expect, test } from 'vitest'
import { briefToday } from '../../src/domain/looking/briefs.ts'
import { lookingOfMain } from '../../src/domain/looking/settings.ts'
import { engineSuite } from '../score/engine-helpers.ts'
import { withMemory } from '../score/memory-tools-helpers.ts'
import { allRows, lookingWorld } from './world.ts'

// Today's meetings come from the calendar without a model, and what went wrong with it is said.

engineSuite()
withMemory()

const at = { at: '2026-12-23T08:00:00.000Z' }
async function world(answer: unknown, level: 'run' | 'ask' = 'run') {
  const w = await lookingWorld(undefined, at)
  await w.google(level)
  const { before } = w.services
  w.services.before = (sent) => {
    if (!sent.path.startsWith('/mcp') || !sent.body.includes('"list_events"')) return before(sent)
    if (typeof answer === 'number') return { status: answer }
    const { id } = JSON.parse(sent.body) as { id: number }
    const text = JSON.stringify(answer)
    return { status: 200, body: { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } } } // prettier-ignore
  }
  w.set({ brief: {} })
  await w.tick()
  expect(w.server.provider.requests).toEqual([])
  expect(allRows(w, 'SELECT 1 FROM model_calls')).toEqual([])
  expect(allRows(w, 'SELECT 1 FROM approvals')).toEqual([])
  expect(allRows(w, 'SELECT 1 FROM home_looks WHERE ended_at IS NULL')).toEqual([])
  return briefToday(w.sqlite, lookingOfMain(w.sqlite)!, w.now())!
}

test('meetings stand in the brief, without a model', async () => {
  const event = { summary: 'Call with Mei', start: { dateTime: '2026-12-23T10:00:00Z' }, end: { dateTime: '2026-12-23T10:45:00Z' } } // prettier-ignore
  expect(await world({ events: [event] })).toMatchObject({
    today: [{ time: '10:00', text: 'Call with Mei', minutes: 45, meeting: true }],
    missing: [],
  })
})
test('a calendar that fails, answers something else, or would have to ask is named in one line', async () => {
  expect((await world(500)).missing).toEqual(['Couldn’t read Google Calendar, so meetings aren’t here.']) // prettier-ignore
  expect((await world({ something: 'else' })).missing).toEqual(['Couldn’t read Google Calendar, so meetings aren’t here.']) // prettier-ignore
  expect((await world({ events: [] }, 'ask')).missing).toEqual(['Google Calendar may not be read without asking, so meetings aren’t here.']) // prettier-ignore
  expect(await world({ events: [] })).toMatchObject({ missing: [], today: [] })
})
