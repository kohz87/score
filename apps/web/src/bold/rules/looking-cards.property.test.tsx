import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { createQueryClient } from '../../data/query-client.ts'
import '../home/home-test-helpers.tsx'
import { choices, looking, lookServer } from '../home/looking-test-helpers.ts'
import { LookAroundCard } from './LookAroundCard.tsx'
import { EVERY } from './looking-words.ts'

// U5-1aj: whatever is chosen in which order before "Turn on", nothing is sent, and what is then sent is what the sentence said
// (RT.U5-1, step C).

const names = ['Tasks, rooms, boards and apps', 'Notes', 'Mail'] as const
const ids = ['lists', 'notes', 'mcp:mail'] as const
const op = fc.oneof(
  fc.record({ do: fc.constant('source' as const), which: fc.nat(2) }),
  fc.record({ do: fc.constant('every' as const), hours: fc.constantFrom(1, 3, 6) }),
  fc.record({ do: fc.constant('usd' as const), usd: fc.constantFrom(0.25, 0.5, 1, 2) }),
  fc.record({ do: fc.constant('to' as const), to: fc.constantFrom('07:00', '12:30', '22:15') }),
  fc.record({ do: fc.constant('again' as const) }),
)

test('U5-1aj: nothing is sent before "Turn on", and then exactly what the sentence says', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(op, { maxLength: 8 }), async (ops) => {
      lookServer.main = looking()
      lookServer.choices = choices()
      lookServer.puts = []
      render(
        <QueryClientProvider client={createQueryClient()}>
          <LookAroundCard name="lead" looking={looking()} again={() => Promise.resolve()} />
        </QueryClientProvider>,
      )
      const root = within(screen.getByRole('region', { name: 'Look around by itself' }))
      const flip = () => fireEvent.click(root.getByRole('checkbox'))
      flip()
      await root.findByRole('button', { name: 'Turn on' })
      let want = { sources: ['lists', 'notes'] as string[], every: 1, usd: 0.5, to: '20:00' }
      for (const one of ops) {
        if (one.do === 'source') {
          const id = ids[one.which]!
          fireEvent.click(root.getByRole('button', { name: names[one.which]! }))
          const on = want.sources.includes(id)
          want.sources = on ? want.sources.filter((x) => x !== id) : [...want.sources, id]
        } else if (one.do === 'every') {
          fireEvent.change(root.getByLabelText('How often'), { target: { value: `${one.hours}` } })
          want.every = one.hours
        } else if (one.do === 'usd') {
          fireEvent.change(root.getByLabelText('At most a day'), {
            target: { value: `${one.usd}` },
          })
          want.usd = one.usd
        } else if (one.do === 'to') {
          fireEvent.change(root.getByLabelText('Until'), { target: { value: one.to } })
          fireEvent.blur(root.getByLabelText('Until'))
          want.to = one.to
        } else {
          // Off and on again: it begins anew.
          flip()
          expect(root.queryByRole('button', { name: 'Turn on' })).toBeNull()
          flip()
          want = { sources: ['lists', 'notes'], every: 1, usd: 0.5, to: '20:00' }
        }
        expect(lookServer.puts).toEqual([])
      }
      const button = root.getByRole<HTMLButtonElement>('button', { name: 'Turn on' })
      const can = want.sources.length > 0 && want.to > '08:00'
      expect(button.disabled).toBe(!can)
      if (can) {
        const said = root.getByText(/^lead will read/).textContent
        expect(said).toContain(EVERY[want.every as 1 | 3 | 6])
        expect(said).toContain(`between 08:00 and ${want.to}, for at most $${want.usd.toFixed(2)}`)
        for (const [n, id] of ids.entries())
          expect(said.toLowerCase().includes(names[n]!.toLowerCase())).toBe(
            want.sources.includes(id),
          )
      }
      fireEvent.click(button)
      await Promise.resolve()
      expect(lookServer.puts.map(({ look }) => look)).toEqual(
        can
          ? [
              expect.objectContaining({
                ...{ on: true, sources: want.sources, everyHours: want.every },
                ...{ usdPerDay: want.usd, from: '08:00', to: want.to },
                model: { providerId: 'p1', model: 'small' },
              }),
            ]
          : [],
      )
      cleanup()
    }),
    { numRuns: 60 },
  )
}, 60_000)
