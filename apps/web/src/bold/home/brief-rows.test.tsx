import type { BriefPart } from '@score/contract'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { useFollowEnd } from '../room/follow-end.ts'
import { toTop } from './brief-place.ts'
import { openApp } from './home-test-helpers.tsx'
import { brief, looking, lookServer, suggestion } from './looking-test-helpers.ts'

// U5-1av: three rows of each part and "N more", which unfolds in the card; nothing false in an empty one; a phone's one button.

afterEach(() => vi.unstubAllGlobals())
const line = (id: string, count = 1) => ({
  ...{ id, text: `Line ${id}`, link: '/b/tasks', agentId: null, over: false, count },
})
const card = () => screen.findByRole('region', { name: 'Good morning' })
const PARTS = [['waits', 'Needs you'], ['failed', 'Went wrong'], ['done', 'Done']] as const // prettier-ignore

test('U5-1av: every part shows three rows and says how many more there are; pressed, all stand there', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.record({
        waits: fc.array(fc.integer({ min: 1, max: 4 }), { maxLength: 9 }),
        failed: fc.array(fc.integer({ min: 1, max: 4 }), { maxLength: 9 }),
        done: fc.array(fc.constant(1), { maxLength: 9 }),
      }),
      fc.nat(5),
      fc.nat(5),
      async (counts, left, open) => {
        const rows = (part: keyof typeof counts) => counts[part].map((count, n) => line(`${part}-${n}`, count)) // prettier-ignore
        // Beyond what a brief holds there is only a number, and only when it is full.
        const over = { ...brief().more, waits: counts.waits.length > 3 ? left : 0 }
        lookServer.main = looking({
          today: brief({ waits: rows('waits'), failed: rows('failed'), done: rows('done'), more: over }), // prettier-ignore
          suggestions: Array.from({ length: open }, (_, n) => suggestion(`s${n}`)),
        })
        openApp('/b/home')
        const block = await card()
        const shown = (part: string) => within(block).queryAllByText(new RegExp(`^Line ${part}-`))
        for (const [part, name] of PARTS) {
          const all = counts[part]
          expect(shown(part)).toHaveLength(Math.min(3, all.length))
          const hidden = all.slice(3).reduce((sum, count) => sum + count, over[part])
          const button = within(block).queryByRole('button', { name: `${hidden} more: ${name}` })
          expect(button !== null).toBe(all.length > 3)
          if (!button) continue
          expect(button.getAttribute('aria-expanded')).toBe('false')
          fireEvent.click(button)
          expect(shown(part)).toHaveLength(all.length)
          expect(button.getAttribute('aria-expanded')).toBe('true')
          // The keyboard stays where it was.
          expect(button.isConnected).toBe(true)
          if (over[part]) expect(block.textContent).toContain(`and ${over[part]} more`)
          fireEvent.click(within(block).getByRole('button', { name: `Show fewer: ${name}` }))
          expect(shown(part)).toHaveLength(3)
        }
        const suggested = () => within(block).queryAllByText(/^Suggestion s/)
        expect(suggested()).toHaveLength(Math.min(3, open))
        if (open > 3) {
          fireEvent.click(within(block).getByRole('button', { name: `${open - 3} more: Suggestions` })) // prettier-ignore
          expect(suggested()).toHaveLength(open)
        }
        cleanup()
      },
    ),
    { numRuns: 20 },
  )
}, 60_000)

test('U5-1av: an empty brief says "nothing" only of what was read', async () => {
  const said = async (unread: BriefPart[]) => {
    lookServer.main = looking({ today: brief({ unread, missing: ['Couldn’t read it.'] }) })
    openApp('/b/home')
    const text = (await card()).textContent
    cleanup()
    return text
  }
  expect(await said(['waits'])).toContain('Nothing went wrong, nothing new is done, and nothing is due today.') // prettier-ignore
  expect(await said(['waits'])).not.toMatch(/waits for you/)
  expect(await said(['waits', 'failed', 'done', 'today'])).not.toMatch(/nothing/i)
})

test('U5-1av: on a phone one button and a menu, which does the same', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    ...{ matches: query === '(max-width: 600px)', media: query },
    ...{ addEventListener() {}, removeEventListener() {} },
  }))
  lookServer.main = looking({
    suggestions: [suggestion('s1'), suggestion('s2', { action: null, digest: null })],
  })
  openApp('/b/home')
  const row = await screen.findByRole('listitem', { name: 'Suggestion s1' })
  const buttons = (inside: HTMLElement) =>
    within(inside).getAllByRole('button').map((one) => one.getAttribute('aria-label') ?? one.textContent) // prettier-ignore
  expect(buttons(row)).toEqual(['Give to builder', 'More: Suggestion s1'])
  // Nothing to do but to put it away.
  expect(buttons(screen.getByRole('listitem', { name: 'Suggestion s2' }))).toEqual(['Not now'])
  const more = within(row).getByRole('button', { name: 'More: Suggestion s1' })
  fireEvent.click(more)
  const menu = screen.getByRole('menu', { name: 'Suggestion s1' })
  expect(menu.getAttribute('data-protected')).toBe('flex')
  expect(within(menu).getAllByRole('menuitem').map(({ textContent }) => textContent)).toEqual(['Read it', 'Not now']) // prettier-ignore
  fireEvent.click(within(menu).getByRole('menuitem', { name: 'Read it' }))
  expect(within(row).getByLabelText('All that is used').textContent).toContain('All of s1')
  expect(screen.queryByRole('menu')).toBeNull()
  expect(document.activeElement).toBe(more)
  expect(lookServer.presses).toEqual([])
  fireEvent.click(more)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Not now' }))
  await waitFor(() => expect(lookServer.presses).toEqual([{ id: 's1', body: { do: 'not_now' } }]))
})

test('U5-1ap: a press that crosses a change says so and leads to the source', async () => {
  lookServer.main = looking({ suggestions: [suggestion('s1')] })
  lookServer.refuse = [{ status: 409, code: 'changed', message: 'This has changed since. Look again.' }] // prettier-ignore
  openApp('/b/home')
  fireEvent.click(await screen.findByRole('button', { name: 'Give to builder' }))
  const said = await screen.findByText('This has changed since. Look again.')
  const row = said.closest('li')!
  expect(within(row).getByRole('link').getAttribute('href')).toBe('/b/tasks')
  expect(screen.queryByRole('button', { name: 'Give to builder' })).toBeNull()
})

test('U5-1av: folding by the keyboard goes on at the same button', async () => {
  lookServer.main = looking({ today: brief({ waits: [line('w1')] }) })
  openApp('/b/home')
  const fold = await screen.findByRole('button', { name: /^Fold: Your brief/ })
  fold.focus()
  fireEvent.click(fold)
  const open = screen.getByRole('button', { name: /^Open: Your brief/ })
  expect(document.activeElement).toBe(open)
  fireEvent.click(open)
  expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Fold: Your brief/ }))
})

test('U5-1av: the card comes to stand at its own room under the bar, from wherever it was', () => {
  fc.assert(
    fc.property(fc.integer({ min: -3000, max: 3000 }), fc.nat(3000), fc.constantFrom(16, 24), (at, scrolled, room) => {
      document.body.innerHTML = `<div class="stream"><section style="scroll-margin-top: ${room}px"></section></div>`
      const [stream, one] = [document.querySelector('.stream')!, document.querySelector('section')!]
      stream.scrollTop = scrolled
      stream.getBoundingClientRect = () => ({ top: 80 }) as DOMRect
      one.getBoundingClientRect = () => ({ top: at - (stream.scrollTop - scrolled) }) as DOMRect
      toTop(one)
      expect(one.getBoundingClientRect().top).toBe(80 + room)
    }),
  ) // prettier-ignore
  document.body.innerHTML = ''
  toTop(null)
})

test('U5-1av: a chat that follows its end lets the card stay, whatever else is new in the same moment', async () => {
  const Chat = () => (
    <div className="stream" ref={useFollowEnd('home', false)}>
      <section />
    </div>
  )
  const { container } = render(<Chat />)
  const [stream, one] = [container.querySelector('.stream')!, container.querySelector('section')!]
  let height = 500
  Object.defineProperty(stream, 'scrollHeight', { get: () => height })
  Object.defineProperty(stream, 'clientHeight', { get: () => 400 })
  stream.scrollTop = 100
  fireEvent.scroll(stream)
  one.getBoundingClientRect = () => ({ top: 300 - stream.scrollTop }) as DOMRect
  height = 2000
  toTop(one)
  stream.append(document.createElement('p'))
  await new Promise((done) => setTimeout(done, 20))
  expect(stream.scrollTop).toBe(300)
})
