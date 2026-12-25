import { expect, test } from 'vitest'
import { page } from '../net/pinned-helpers.ts'
import { bearer, json, withServer, type Asked, type Json } from './mcp-servers-helpers.ts'

// An answer that isn't 2xx can hold the server's own words (RT.R3-31). Score threw them away and said that the answer couldn't be
// read, nine times in a row.

const WORDS = 'This thread is locked.'
const isCall = ({ message }: Asked) => message['method'] === 'tools/call'
const refused = (status: string, message: Json) =>
  page(Buffer.from(JSON.stringify(message)).toString('latin1'), 'application/json', status)

test.each([
  ['400 No', 'error'],
  ['403 No', 'error'],
  ['404 No', 'error'],
  ['429 No', 'error'],
  // The work may be done there, whatever it says.
  ['500 No', 'unknown'],
  ['502 No', 'unknown'],
] as const)(
  '%s with an error in it: its words reach the model and the card',
  async (status, state) => {
    const w = await withServer(bearer)
    w.server.say = (asked) =>
      isCall(asked)
        ? refused(status, {
            jsonrpc: '2.0',
            id: asked.message['id'],
            error: { code: -32000, message: WORDS },
          })
        : undefined
    const result = await w.run(w.asked())
    expect(result.state).toBe(state)
    expect(result.text).toContain(WORDS)
    expect(result.text).not.toContain('couldn’t be read')
    expect(result.why).toMatchObject({
      by: 'server',
      words: expect.stringMatching(new RegExp(`${WORDS}$`)),
    })
    expect(w.server.calls()).toHaveLength(1)
    // Neither its words nor the token are written down.
    const logged = JSON.stringify(w.log)
    expect(logged).not.toContain(WORDS)
    expect(logged).not.toContain(bearer.secret)
  },
)

test('an error for another call, or one without words, is no word of the server', async () => {
  const w = await withServer()
  for (const message of [
    { jsonrpc: '2.0', id: 987_654, error: { code: 1, message: 'Of somebody else' } },
    { jsonrpc: '2.0', error: 'no' },
    { error: { code: 'x' } },
  ] as Json[]) {
    w.server.say = (asked) => (isCall(asked) ? refused('400 No', message) : undefined)
    const { state, text } = await w.run(w.asked())
    expect(state).toBe('error')
    expect(text).not.toContain('Of somebody else')
  }
})

test('a server that never asks gets what it got before: a greeting, the call, the end, and nothing new to learn', async () => {
  const w = await withServer()
  w.server.say = (asked) =>
    isCall(asked)
      ? json({
          jsonrpc: '2.0',
          id: asked.message['id'],
          result: { content: [{ type: 'text', text: 'found' }] },
        })
      : undefined
  for (let n = 0; n < 3; n += 1) expect((await w.run(w.asked())).state).toBe('ok')
  const methods = w.server.methods().filter((method) => method !== 'DELETE')
  expect(methods).toEqual(
    Array.from({ length: 3 }, () => [
      'initialize',
      'notifications/initialized',
      'tools/call',
    ]).flat(),
  )
  expect(w.db.sqlite.prepare('SELECT count(*) AS n FROM mcp_server_ways').get()).toEqual({ n: 0 })
})
