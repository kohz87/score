import type { BotScreenStatus } from '@score/contract'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import fc from 'fast-check'
import { useRef } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { LiveButton, LiveChip, LivePicture } from '../BoldLiveScreen.tsx'
import { DriverSwitch } from '../shared-browser/DriverSwitch.tsx'
import { liveView, useLiveScreen } from './use-live-screen.ts'

// Invariant R6-9a: whatever order the server's answers come in, the page says "You have control" exactly while this
// person's keys go to the screen, and "Watching" only while none do. For an agent's screen and for the shared browser.

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

const size = { width: 800, height: 600, frameSeq: 1 }
const held = (takeoverId: string): BotScreenStatus => ({
  state: 'running',
  ...size,
  control: {
    takeoverId,
    since: '2026-12-24T09:08:00.000Z',
    idleExpiresAt: '2026-12-24T09:13:00.000Z',
    expiresAt: '2026-12-24T09:38:00.000Z',
  },
})
const answers: Record<string, BotScreenStatus> = {
  watching: { state: 'running', ...size },
  first: held('first'),
  second: held('second'),
  elsewhere: { state: 'human' },
  off: { state: 'off' },
  gone: { state: 'unavailable', reason: 'It ended.', why: 'failed' },
}

function Page({ shared }: { shared: boolean }) {
  const id = shared ? 'shared-browser' : 'builder'
  const live = useLiveScreen(id)
  const box = useRef<HTMLDivElement>(null)
  const release = useRef<(() => void) | null>(null)
  const view = liveView(live)
  const back = () => void live.handBack(release.current)
  return (
    <>
      {(view === 'control' || view === 'picture') && <LiveChip live={live} />}
      {shared ? (
        <DriverSwitch live={live} onDrive={() => undefined} onGiveBack={back} />
      ) : (
        <LiveButton live={live} onAsk={() => undefined} onGiveBack={back} />
      )}
      {(view === 'control' || view === 'picture' || view === 'person') && (
        <LivePicture
          live={live}
          agentId={id}
          agentName="builder"
          own
          boxRef={box}
          releaseRef={release}
        />
      )}
    </>
  )
}

type Step =
  | { do: 'answer'; is: string }
  | { do: 'fail' }
  | { do: 'type'; refused: boolean }
  | { do: 'back'; lost: boolean }
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 4, arbitrary: fc.record({ do: fc.constant('answer' as const), is: fc.constantFrom(...Object.keys(answers)) }) }, // prettier-ignore
  { weight: 1, arbitrary: fc.record({ do: fc.constant('fail' as const) }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('type' as const), refused: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('back' as const), lost: fc.boolean() }) },
)

test('R6-9a: the page says who has control as the keys go, over any order of answers', async () => {
  vi.useFakeTimers()
  const seen = { control: 0, sent: 0, refused: 0, backLost: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.boolean(),
      fc.array(step, { minLength: 1, maxLength: 12 }),
      async (shared, steps) => {
        let status: BotScreenStatus | 'fails' = answers.watching!
        let refuse = false
        let loseBack = false
        const sent: string[] = []
        const json = (value: unknown, code = 200) =>
          new Response(code === 204 ? null : JSON.stringify(value), { status: code })
        vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
          if (url.endsWith('/input')) {
            const { takeoverId } = JSON.parse(String(init.body)) as { takeoverId: string }
            if (refuse) return json({ error: { code: 'conflict', message: 'gone' } }, 409)
            sent.push(takeoverId)
            return json(null, 204)
          }
          if (url.endsWith('/hand-back') && loseBack) throw new TypeError('no connection')
          if (init.method === 'POST') return json(null, 204)
          return status === 'fails'
            ? json({ error: { code: 'internal', message: 'no' } }, 500)
            : json(status)
        })
        const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0, retry: false } } })
        render(
          <QueryClientProvider client={client}>
            <Page shared={shared} />
          </QueryClientProvider>,
        )
        const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
        const holds = async () => {
          const says = screen.queryByText('You have control') !== null
          const box = screen.queryByRole('application')
          expect(box !== null).toBe(says)
          if (says) expect(screen.queryByText('Watching · read-only')).toBeNull()
          if (shared)
            expect(
              screen.getByRole('button', { name: 'You drive' }).getAttribute('aria-pressed'),
            ).toBe(String(says))
          else
            expect(screen.queryByRole('button', { name: 'Give back control' }) !== null).toBe(says)
          // What a key does now: it goes out under the control the page shows, or there is nowhere to press it.
          const before = sent.length
          refuse = false
          if (box) {
            seen.control += 1
            fireEvent.keyDown(box, { key: 'a' })
            fireEvent.keyUp(box, { key: 'a' })
          }
          await pass(60)
          expect(sent.length > before).toBe(says)
          seen.sent += sent.length - before
        }
        try {
          await pass(20)
          for (const one of steps) {
            if (one.do === 'answer') status = answers[one.is]!
            if (one.do === 'fail') status = 'fails'
            if (one.do === 'answer' || one.do === 'fail') await pass(5_100)
            const box = screen.queryByRole('application')
            if (one.do === 'type' && box) {
              refuse = one.refused
              if (refuse) seen.refused += 1
              fireEvent.keyDown(box, { key: 'b' })
              await pass(60)
            }
            if (one.do === 'back' && box) {
              loseBack = one.lost
              if (loseBack) seen.backLost += 1
              fireEvent.click(
                screen.getByRole('button', { name: shared ? 'Agents drive' : 'Give back control' }),
              )
              await pass(20)
            }
            await holds()
          }
        } finally {
          cleanup()
        }
      },
    ),
    { numRuns: 60 },
  )
  // Every way it can go was gone.
  for (const [way, times] of Object.entries(seen)) expect(times, way).toBeGreaterThan(0)
})
