import { CodeAskSchema, type CodeAsk } from '@score/contract'
import { QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { vi } from 'vitest'
import { createQueryClient, StreamContext } from '../../data/query-client.ts'
import { createStreamQueryRegistry, immediateFrameScheduler } from '../../data/resync.ts'
import { createStreamClient } from '../../data/stream.ts'

// Asks for the tests of their card, and a place to draw one without a page.

export const CARDS = {
  push: {
    ...{ address: 'https://git.example/team/score.git', addressIsNew: true, branch: 'release/2.4' },
    commits: [
      { id: '4f2a91c'.padEnd(40, '0'), subject: 'Release notes 2.4' },
      { id: '9c1e2d3'.padEnd(40, '0'), subject: 'Keep events in the same millisecond' },
    ],
    ...{ files: 3, keys: [], searchedAll: true, largeFiles: false },
  },
  pull: {
    ...{ address: 'git@git.example:team/score.git', addressIsNew: false, branch: 'release/2.4' },
  },
  command: { command: 'rm -rf dist', reasons: ['It deletes files.'] },
} as const
export const makeAsk = (kind: CodeAsk['kind'], over: object = {}): CodeAsk =>
  CodeAskSchema.parse({
    ...{ id: 'ask-1', kind, folder: 'project:score', digest: 'a'.repeat(64), state: 'open' },
    ...{ at: '2026-12-23T07:59:00.000Z', expiresAt: '2026-12-23T08:09:00.000Z', result: null },
    ...{ card: CARDS[kind], ...over },
  })

/** Every state an ask can be in, with every end of a push or pull. */
export const STATES = [
  ...['open', 'allowed', 'refused', 'expired', 'used'].map((state) => ({ state, result: null })),
  ...['ok', 'failed', 'unknown'].map((end) => ({
    ...{ state: 'used', result: { state: end, text: 'Git said this.\nAnd this.' } },
  })),
] as const

/** Past the moment in which a new card takes no press. */
export function letStand() {
  const now = performance.now()
  vi.spyOn(performance, 'now').mockReturnValue(now + 10_000)
}

export function draw(children: ReactNode) {
  const client = createStreamClient({
    EventSourceImpl: class extends EventTarget {
      close() {}
    } as never,
  })
  const queryClient = createQueryClient()
  const queries = createStreamQueryRegistry(queryClient, client, immediateFrameScheduler)
  const wrap = (inside: ReactNode) => (
    <QueryClientProvider client={queryClient}>
      <StreamContext value={{ client, queries }}>
        <MemoryRouter>{inside}</MemoryRouter>
      </StreamContext>
    </QueryClientProvider>
  )
  const view = render(wrap(children))
  return { ...view, queryClient, again: (next: ReactNode) => view.rerender(wrap(next)) }
}
