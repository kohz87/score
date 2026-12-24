import type { WebSearchServiceId } from '@score/contract'
import { randomBytes } from 'node:crypto'
import { EnvironmentKeys, providerKeys } from '../../src/auth/provider-keys.ts'
import { sealer } from '../../src/auth/sealing.ts'
import { saveSearxng, saveTavilyKey, TAVILY_KEY_AT } from '../../src/domain/web-search/services.ts'
import { createSearchService } from '../../src/runtimes/score/search-services/create.ts'
import { fakeNet, page, PUBLIC } from '../net/pinned-helpers.ts'
import { searchWorld } from './web-search-helpers.ts'

// The real tool, gate, store, key store, adapters and network guards; only names, addresses and answers are made up.

export const TAVILY_KEY = 'tvly-made-up-7kQ2wE9rT4yU1iO6pA3s'
export const AT_HOME = 'http://search.lan:8888'

export interface ServiceWorldOptions {
  service?: WebSearchServiceId
  /** The n-th answer, from 1, as it goes over the wire; null: the connection breaks. */
  answer?: (n: number, request: string) => string | null | Promise<string | null>
  address?: string
  local?: boolean
  /** What each name leads to at each lookup, the last one from then on. */
  names?: Record<string, string[][]>
  mode?: 'manual' | 'off'
}

export function serviceWorld(options: ServiceWorldOptions = {}) {
  const { service = 'tavily', address = AT_HOME, local = true } = options
  const master = sealer(randomBytes(32))
  const keys = providerKeys({ sealer: () => master, environment: new EnvironmentKeys() })
  const { sealed } = keys.seal(TAVILY_KEY_AT, TAVILY_KEY)
  let asked = 0
  const made: { db?: ReturnType<typeof searchWorld>['db'] } = {}
  const openRows: unknown[] = []
  const net = fakeNet({
    names: options.names ?? { 'api.tavily.com': [[PUBLIC]], 'search.lan': [['192.168.1.9']] },
    answer(request, socket) {
      openRows.push(
        made
          .db!.sqlite.prepare("SELECT COUNT(*) AS n FROM model_calls WHERE outcome = 'started'")
          .get()!['n'],
      )
      asked += 1
      const say = (text: string | null) =>
        text === null ? socket.destroy() : socket.reply(text, null)
      const text = options.answer ? options.answer(asked, request) : ok(tavilyAnswer())
      if (text instanceof Promise) void text.then(say)
      else say(text)
    },
  })
  const world = searchWorld({
    mode: options.mode ?? 'off',
    hasKey: (row) => keys.describe(row).key !== null || row.id === 'anthropic',
    serviceFor: (row) => createSearchService(row, { keys, net: net.net }),
  })
  made.db = world.db
  if (service === 'tavily') saveTavilyKey(world.db.sqlite, sealed, 'now')
  else saveSearxng(world.db.sqlite, { address, local }, 'now')
  world.choose({ use: 'service', service })
  return { ...world, net, openRows, sent: () => net.sockets.map(({ sent }) => sent) }
}

export const ok = (body: unknown) =>
  page(Buffer.from(JSON.stringify(body)).toString('latin1'), 'application/json')
export const status = (code: number, body = '{}') => page(body, 'application/json', `${code} X`)

export const tavilyAnswer = (more: Record<string, unknown> = {}) => ({
  results: [
    {
      ...{ url: 'https://example.com/a', title: 'Page a', content: 'High tide is at noon.' },
      ...{ score: 0.9, published_date: 'Tue, 11 Mar 2025 17:00:00 GMT' },
    },
    { url: 'https://example.com/b', title: 'Page b', content: 'More of it.', published_date: null },
  ],
  usage: { credits: 1 },
  ...more,
})
export const searxngAnswer = () => ({
  query: 'x',
  results: [
    {
      ...{ url: 'https://example.com/a', title: 'Page a', content: 'High tide is at noon.' },
      ...{ engine: 'one', score: 2, publishedDate: '2025-03-11T17:00:00' },
    },
  ],
})
