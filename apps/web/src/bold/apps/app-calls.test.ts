import { APP_EXAMPLE, APP_GUIDE } from '@score/contract'
import { afterEach, expect, test, vi } from 'vitest'
import { askModel, readData, saveState } from './app-calls.ts'

afterEach(() => vi.unstubAllGlobals())
const settle = () => new Promise((done) => setImmediate(done))

test('a state never overtakes the one before, and the data is read after both', async () => {
  const on: { what: string; keepalive: boolean | undefined; done: () => void }[] = []
  vi.stubGlobal(
    'fetch',
    (path: string, { body, keepalive }: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        const fails = body === '{"state":1}'
        const good = body ? new Response(null, { status: 204 }) : Response.json({ data: null, at: null, state: 2 }) // prettier-ignore
        on.push({ what: `${path} ${(body as string) ?? ''}`, keepalive, done: () => fails ? reject(new TypeError('gone')) : resolve(good) }) // prettier-ignore
      }),
  )
  const first = saveState('a', 1)
  void saveState('a', 2)
  void saveState('b', 3)
  const read = readData('a')
  await settle()
  expect(on.map(({ what }) => what)).toEqual(['/api/apps/a/state {"state":1}', '/api/apps/b/state {"state":3}']) // prettier-ignore
  on[0]!.done()
  await expect(first).rejects.toThrow('gone')
  await settle()
  expect(on.at(-1)!.what).toBe('/api/apps/a/state {"state":2}')
  on.at(-1)!.done()
  await settle()
  expect(on.at(-1)!.what).toBe('/api/apps/a/data ')
  on.at(-1)!.done()
  expect((await read).state).toBe(2)
  // A page that goes away waits for nothing; what is too big for that is still tried.
  void saveState('b', 4, true)
  void saveState('b', 'x'.repeat(61_000), true)
  expect(on.slice(-2).map(({ keepalive }) => keepalive)).toEqual([true, false])
})

test('a question says which version of the app asks it', async () => {
  const sent: unknown[] = []
  vi.stubGlobal('fetch', async (path: string, { method, body }: RequestInit) => {
    sent.push([method, path, JSON.parse(body as string)])
    return Response.json({ status: 'refused', reason: 'No.' })
  })
  await askModel('a', 3, 'How many?')
  expect(sent).toEqual([['POST', '/api/apps/a/ask', { version: 3, prompt: 'How many?' }]])
})

test('the guide names every message but ping and pong, which are Score’s own', () => {
  for (const word of ['ready', 'save', 'ask', 'data', 'state', 'answer', 'refused'])
    expect(APP_GUIDE).toContain(`type: '${word}'`)
  expect(APP_GUIDE).not.toMatch(/\b(?:ping|pong)\b/)
  expect(APP_GUIDE).toContain(APP_EXAMPLE)
  expect(APP_GUIDE).toContain('At most 100 different scripts')
})
