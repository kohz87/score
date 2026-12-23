import { expect, test, vi } from 'vitest'
import { createQueryClient } from './query-client.ts'
import { clearBrowserSession, pairIfNeeded } from './session.ts'

test('logout removes private cached data and cancels outstanding query results', async () => {
  const queryClient = createQueryClient()
  queryClient.setQueryData(['rooms'], { private: 'conversation' })
  const pending = Promise.withResolvers<string>()
  const result = queryClient
    .fetchQuery({ queryKey: ['private'], queryFn: () => pending.promise })
    .catch(() => undefined)
  const close = vi.fn()
  const dispose = vi.fn()
  clearBrowserSession(queryClient, { client: { close }, queries: { dispose } })
  expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
  pending.resolve('late private data')
  await result
  expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
  expect(close).toHaveBeenCalledOnce()
  expect(dispose).toHaveBeenCalledOnce()
})

// RT.U1-30: a page whose stream was refused leaves for the pairing page only when the server says it isn't paired.
test.each([
  ['not paired', '/b', () => Response.json({ paired: false }), 1],
  ['paired', '/b', () => Response.json({ paired: true }), 0],
  ['already on the pairing page', '/pair', () => Response.json({ paired: false }), 0],
  ['an answer that says nothing', '/b', () => new Response('<html>', { status: 200 }), 0],
  ['an error', '/b', () => Response.json({ paired: false }, { status: 500 }), 0],
  ['no server', '/b', () => Promise.reject(new TypeError('Failed to fetch')), 0],
])('a refused stream, %s', async (_, path, answer, times) => {
  window.history.replaceState(null, '', path)
  vi.stubGlobal('fetch', vi.fn(answer))
  const left = vi.fn()
  window.addEventListener('score:logout', left)
  await pairIfNeeded()
  window.removeEventListener('score:logout', left)
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
  expect(left).toHaveBeenCalledTimes(times)
})
