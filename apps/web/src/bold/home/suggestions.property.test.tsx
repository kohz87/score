import type { SuggestedAction } from '@score/contract'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import fc from 'fast-check'
import { MemoryRouter } from 'react-router'
import { expect, test } from 'vitest'
import './home-test-helpers.tsx'
import { looking, lookServer, suggestion } from './looking-test-helpers.ts'
import { Suggestions } from './Suggestions.tsx'

// U5-1ah: words from outside are never said yes to unseen, whatever is pressed and in which order (RT.U5-1, step C).

const actions: SuggestedAction[] = [
  { do: 'give', agentId: 'builder', title: 'The title', text: 'The whole text' },
  { do: 'task', title: 'The title', text: 'The whole text' },
  { do: 'note', path: 'Notes/One.md', text: 'The whole text' },
  { do: 'answer', roomId: 'r1', roomName: 'Launch', text: 'The whole text' },
]
const WORDS = {
  ...{ give: 'Give to builder', task: 'Make this task', note: 'Write this note' },
  answer: 'Send to Launch',
}

test('U5-1ah: a yes to words from outside is sent only while the whole text stands there, with its digest', async () => {
  let read = 0
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.record({ action: fc.constantFrom(...actions), outside: fc.boolean() }), {
        ...{ minLength: 1, maxLength: 3 },
      }),
      fc.array(fc.tuple(fc.nat(2), fc.constantFrom('yes', 'yes', 'read', 'no')), {
        ...{ maxLength: 8, size: 'max' as const },
      }),
      async (all, presses) => {
        const suggestions = all.map((change, index) => suggestion(`s${index}`, change))
        lookServer.main = looking({ suggestions })
        lookServer.presses = []
        render(
          <MemoryRouter>
            <Suggestions
              {...{ suggestions, settled: [], nameOf: (id: string) => id, onSettled: () => {} }}
            />
          </MemoryRouter>,
        )
        const over = new Set<string>()
        for (const [which, what] of presses) {
          const one = suggestions[which]
          if (!one || over.has(one.id)) continue
          const row = screen.getByRole('listitem', { name: one.title })
          const shown = within(row).queryByText('The whole text') !== null
          const name =
            what === 'yes'
              ? new RegExp(`^${WORDS[one.action!.do]}`)
              : what === 'no'
                ? 'Not now'
                : /^(Read it|Hide the text)$/
          const button = within(row).queryByRole('button', { name })
          // Before it was shown, the button itself is what shows it.
          if (!button) {
            expect(what === 'read' && one.outside && !shown).toBe(true)
            continue
          }
          const before = lookServer.presses.length
          fireEvent.click(button)
          const sent = what === 'no' || (what === 'yes' && (shown || !one.outside))
          if (!sent) {
            expect(lookServer.presses).toHaveLength(before)
            continue
          }
          await waitFor(() => expect(lookServer.presses).toHaveLength(before + 1))
          over.add(one.id)
          if (what === 'yes' && shown) read += 1
          expect(lookServer.presses.at(-1)).toEqual({
            id: one.id,
            body:
              what === 'no' ? { do: 'not_now' } : { do: 'go', ...(shown && { seen: one.digest }) },
          })
          // Twice is once.
          fireEvent.click(button)
          expect(lookServer.presses).toHaveLength(before + 1)
        }
        cleanup()
      },
    ),
    { numRuns: 80 },
  )
  // It isn't true because nothing was ever read and sent.
  expect(read).toBeGreaterThan(5)
})
