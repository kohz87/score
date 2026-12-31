import type { RunningItem } from '@score/contract'
import { act, cleanup, render, screen } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { cardOf, partsOf, type Section } from './work-model.ts'
import { agentOf, itemOf, min, steps } from './work-samples.ts'
import { STEADY_MS } from './use-steady.ts'
import { WorkSection } from './WorkRows.tsx'

// What each sub-agent does now, in the card and in the window with all steps.

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})
const sub = (id: string, over: Partial<RunningItem> = {}) =>
  itemOf(id, { kind: 'agent', name: `Task ${id}`, step: 'Reading one.md', ...over })
const now = (items: RunningItem[], whole = false): Section => {
  const work = { agents: [agentOf('builder', steps('x a', '> b', 'c'))], pauses: [] }
  const parts = partsOf(work, items, 'room-1')
  return whole
    ? { name: 'now', rows: parts.now, two: true, of: null }
    : cardOf(parts).find(({ name }) => name === 'now')!
}
const show = (section: Section) => (
  <WorkSection
    {...{ section, agents: [], several: false, onAnswer: () => undefined }}
    now={Date.parse(min(9))}
  />
)
const line = (id: string) => screen.getByText(`Task ${id}`).closest('li')!
const second = (id: string) => line(id).querySelector('p')

test('the second line: the step, that it starts, or that it waits for a yes', () => {
  render(show(now([sub('1'), sub('2', { step: null })])))
  expect(second('1')!.textContent).toBe('Reads one.md')
  // The whole of it, where the line has no room.
  expect(second('1')!.title).toBe('Reads one.md')
  expect(second('2')!.textContent).toBe('Starts…')
  expect(line('1').textContent).toContain('8 min')
  cleanup()
  render(show(now([sub('1', { asks: true }), sub('2')])))
  expect(second('1')!.textContent).toBe('Waits for your yes')
  expect(second('1')!.className).toContain('is-asks')
  expect(second('2')!.className).not.toContain('is-asks')
  // The time stays: the line above it already says who waits.
  expect(line('1').querySelector('.wst-side')!.textContent).toBe('8 min')
})

test('three have one line each: who asks says so in place of the time, and the window has every step', () => {
  const items = [sub('1'), sub('2', { asks: true }), sub('3')]
  render(show(now(items)))
  expect(document.querySelector('p')).toBeNull()
  const side = line('2').querySelector('.wst-side')!
  expect([side.textContent, side.classList.contains('is-asks')]).toEqual(['asks you', true])
  expect(line('1').querySelector('.wst-side')!.textContent).toBe('8 min')
  cleanup()
  render(show(now(items, true)))
  expect(['1', '2', '3'].map((id) => second(id)!.textContent)).toEqual(['Reads one.md', 'Waits for your yes', 'Reads one.md']) // prettier-ignore
  expect(line('2').querySelector('.wst-side')!.textContent).toBe('7 min')
})

test('a command, one that is over and one that nothing is told of have no second line', () => {
  const items = [
    itemOf('0', { name: 'Task 0' }),
    sub('1', { state: 'failed' }),
    itemOf('2', { kind: 'agent', name: 'Task 2' }),
  ]
  render(show(now(items, true)))
  expect(document.querySelector('p, .is-two')).toBeNull()
  expect(line('1').querySelector('.wst-side')!.textContent).toBe('Failed')
})

test('nothing reads the steps out, and the same line changes its words', () => {
  const view = render(show(now([sub('1')])))
  const before = second('1')!
  expect(before.closest('[aria-live], [role=status], [role=alert], [role=log]')).toBeNull()
  view.rerender(show(now([sub('1', { step: 'Writing two.md' })])))
  act(() => vi.advanceTimersByTime(STEADY_MS))
  expect(second('1')).toBe(before)
  expect(before.textContent).toBe('Writes two.md')
})

test('a clock that is set back holds no step', () => {
  const view = render(show(now([sub('1', { step: 'a' })])))
  vi.setSystemTime(Date.now() - 3_600_000)
  view.rerender(show(now([sub('1', { step: 'b' })])))
  act(() => vi.advanceTimersByTime(STEADY_MS))
  expect(second('1')!.textContent).toBe('b')
})

test('that one waits, and that it goes on, is shown at once', () => {
  const view = render(show(now([sub('1', { step: 'a' })])))
  view.rerender(show(now([sub('1', { step: 'a', asks: true })])))
  expect(second('1')!.textContent).toBe('Waits for your yes')
  view.rerender(show(now([sub('1', { step: 'a' })])))
  expect(second('1')!.textContent).toBe('a')
})

test('however fast the steps come: at most one change in two seconds, and the newest is reached', () => {
  // In tenths of a second, as the test looks so often.
  const news = fc.array(
    fc.tuple(
      fc.nat(30).map((n) => n * 100),
      fc.constantFrom('a', 'b', 'c', 'd'),
    ),
    {
      minLength: 1,
      maxLength: 25,
    },
  )
  fc.assert(
    fc.property(news, (all) => {
      cleanup()
      const view = render(show(now([sub('1', { step: 'start' })])))
      let shown = second('1')!.textContent
      let at = Date.now()
      const pass = (ms: number) => {
        // What is due at once comes at once.
        for (let gone = 0; gone <= ms; gone += 100) {
          act(() => vi.advanceTimersByTime(gone === 0 ? 0 : 100))
          const words = second('1')!.textContent
          if (words === shown) continue
          expect(Date.now() - at).toBeGreaterThanOrEqual(STEADY_MS)
          ;[shown, at] = [words, Date.now()]
        }
      }
      for (const [wait, step] of all) {
        view.rerender(show(now([sub('1', { step })])))
        pass(wait)
      }
      pass(STEADY_MS)
      expect(shown).toBe(all.at(-1)![1])
    }),
    { numRuns: 40 },
  )
})
