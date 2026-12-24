import { act, cleanup, fireEvent, render } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import type { AgentSummary, Message, MessagePart } from '@score/contract'
import { codeFolds } from './code-fold.ts'
import { MessageItem } from './MessageItem.tsx'

// RT.U1-37: the work of a reply folds. What a person pressed stays, whatever arrives, and nothing else is ever folded away.

const agents = [
  { id: 'builder', name: 'builder', style: { color: '#19C39A', shape: 'triangle' } },
] as unknown as AgentSummary[]

type Kind = 'step' | 'failed' | 'thought' | 'text' | 'notice' | 'file' | 'image' | 'tools'
/** Each part has words of its own, so that it can be found again on the page. */
const partOf = (kind: Kind, n: number): MessagePart => {
  if (kind === 'thought') return { kind: 'thinking', text: `idea-${n}` }
  if (kind === 'text') return { kind: 'text', text: `words-${n}` }
  if (kind === 'notice') return { kind: 'notice', text: `notice-${n}` } as MessagePart
  if (kind === 'file') return { kind: 'file', path: `file-${n}.md`, added: 1, removed: 0 }
  if (kind === 'image') return { kind: 'image', mediaId: `image-${n}` }
  if (kind === 'tools') return { kind: 'tools', summary: `ran-${n}`, runId: 'r' } as MessagePart
  return {
    ...{ kind: 'tool', tool: `call-${n}`, args: `target-${n}`, result: `came-back-${n}` },
    status: kind === 'failed' ? 'error' : 'ok',
  } as MessagePart
}
const isWork = (kind: Kind) => kind === 'step' || kind === 'failed' || kind === 'thought'

let reply = 0
const show = (parts: MessagePart[], streaming: boolean) => (
  <MessageItem
    agents={agents}
    message={
      {
        ...{ id: `fold-${reply}`, roomId: 'general', to: [], refs: [], parts, streaming },
        author: { kind: 'agent', agentId: 'builder' },
        createdAt: '2026-10-09T10:00:00.000Z',
        progressAt: new Date().toISOString(),
      } as Message
    }
  />
)
const runs = () => [...document.querySelectorAll('.chat-run')]
const headOf = (run: Element) => run.querySelector<HTMLButtonElement>('.chat-step-head')
const isOpen = (run: Element) => !run.querySelector('.chat-run-body')!.hasAttribute('hidden')
const lines = (run: Element) =>
  [...run.querySelectorAll('.chat-run-body > details .chat-step-target')].map(
    (line) => line.textContent,
  )

beforeEach(() => void (reply += 1))
afterEach(cleanup)

const kinds = fc.array(
  fc.oneof(
    { weight: 6, arbitrary: fc.constantFrom<Kind>('step', 'failed', 'thought') },
    { weight: 2, arbitrary: fc.constantFrom<Kind>('text', 'notice', 'file', 'image', 'tools') },
  ),
  { minLength: 1, maxLength: 24, size: 'max' },
)

test('property: nothing but thoughts and steps is ever inside a fold, and each of those in exactly one run', () => {
  fc.assert(
    fc.property(kinds, fc.boolean(), (all, live) => {
      const parts = all.map(partOf)
      render(show(parts, live))
      const body = document.querySelector('.chat-message-parts')!
      // Every other part is drawn, outside every run.
      const others = [...body.children].filter((child) => !child.matches('.chat-run'))
      expect(others.filter((child) => !child.matches('.chat-via-mcp'))).toHaveLength(
        all.filter((kind) => !isWork(kind)).length,
      )
      const work = parts.flatMap((part, n) =>
        part.kind === 'tool' ? [`target-${n}`] : part.kind === 'thinking' ? [`idea-${n}`] : [],
      )
      expect(runs().flatMap(lines)).toEqual(work)
      for (const run of runs()) {
        const failed = run.querySelectorAll('.chat-tool--error').length
        if (headOf(run))
          expect(headOf(run)!.textContent!.includes(`${failed} failed`)).toBe(failed > 0)
        // Without a line to press there is nothing folded.
        else expect(isOpen(run)).toBe(true)
      }
      cleanup()
      reply += 1
    }),
    { numRuns: 120 },
  )
})

test('property: what a person opened or closed stays while more comes, at the end, and after a visit elsewhere', () => {
  const presses = fc.array(fc.tuple(fc.nat(24), fc.nat(5), fc.boolean()), { maxLength: 8 })
  fc.assert(
    fc.property(kinds, presses, (all, planned) => {
      const parts = all.map(partOf)
      /** What the person chose last, by the words of the first line of the run; steps by their own words. */
      const chosen = new Map<string, boolean>()
      const steps = new Map<string, boolean>()
      const holds = () => {
        for (const run of runs()) {
          const first = lines(run)[0]!
          if (chosen.has(first)) expect([first, isOpen(run)]).toEqual([first, chosen.get(first)])
          for (const step of run.querySelectorAll('details')) {
            const words = step.querySelector('.chat-step-target')!.textContent!
            expect([words, step.open]).toEqual([words, steps.get(words) ?? false])
          }
        }
      }
      const view = render(show(parts.slice(0, 1), true))
      for (let n = 1; n <= parts.length; n += 1) {
        view.rerender(show(parts.slice(0, n), true))
        holds()
        for (const [, which, onStep] of planned.filter(([when]) => when % parts.length === n - 1)) {
          const run = runs()[which % Math.max(1, runs().length)]
          if (!run) continue
          const first = lines(run)[0]!
          if (onStep && isOpen(run)) {
            const step = run.querySelectorAll('details')[which % lines(run).length]!
            step.open = !step.open
            fireEvent(step, new Event('toggle'))
            steps.set(step.querySelector('.chat-step-target')!.textContent!, step.open)
            // Who opened a step stands in the run: that doesn't fold either.
            chosen.set(first, true)
          } else if (headOf(run)) {
            chosen.set(first, !isOpen(run))
            fireEvent.click(headOf(run)!)
          }
          holds()
        }
      }
      view.rerender(show(parts, false))
      holds()
      for (const run of runs())
        if (headOf(run) && !chosen.has(lines(run)[0]!)) expect(isOpen(run)).toBe(false)
      cleanup()
      render(show(parts, false))
      holds()
      cleanup()
      reply += 1
    }),
    { numRuns: 120 },
  )
})

const many = (count: number) => Array.from({ length: count }, (_, n) => partOf('step', n))

test('a run folds from the fourth step on and at the end, but not under a person who is in it', () => {
  const view = render(show(many(3), true))
  expect(isOpen(runs()[0]!)).toBe(true)
  view.rerender(show(many(4), true))
  expect(isOpen(runs()[0]!)).toBe(false)
  expect(headOf(runs()[0]!)!.textContent).toBe('builder  working · 4 steps Call 3 target-3')
  view.rerender(show(many(4), false))
  expect(headOf(runs()[0]!)!.textContent).toBe('builder done · 4 steps')
  cleanup()
  reply += 1
  // The same, with the focus on one of its steps.
  const other = render(show(many(3), true))
  fireEvent.focus(document.querySelector('summary')!)
  other.rerender(show(many(6), true))
  other.rerender(show(many(6), false))
  expect(isOpen(runs()[0]!)).toBe(true)
})

test('Hide steps closes the run and leaves the focus on its line', () => {
  const view = render(show(many(6), false))
  fireEvent.click(headOf(runs()[0]!)!)
  const hide = view.getByRole('button', { name: 'Hide steps' })
  hide.focus()
  fireEvent.click(hide)
  expect(isOpen(runs()[0]!)).toBe(false)
  expect(document.activeElement).toBe(headOf(runs()[0]!))
  expect(headOf(runs()[0]!)!.getAttribute('aria-expanded')).toBe('false')
})

test('words that are found in a step open the run and that step; words of the agent open nothing', () => {
  const parts = [...many(6), partOf('thought', 6), partOf('text', 7)]
  render(show(parts, false))
  act(() => codeFolds.seek(`fold-${reply}`, '…[[words]]-7…'))
  expect(isOpen(runs()[0]!)).toBe(false)
  act(() => codeFolds.seek(`fold-${reply}`, 'came-[[back-4]]'))
  expect(isOpen(runs()[0]!)).toBe(true)
  const hits = [...document.querySelectorAll<HTMLDetailsElement>('[data-hit]')]
  expect(hits.map((hit) => [hit.open, hit.querySelector('summary')!.title])).toEqual([
    [true, 'call-4'],
  ])
  act(() => codeFolds.seek(`fold-${reply}`, '[[idea-6]]'))
  expect(document.querySelector<HTMLDetailsElement>('.chat-thinking')!.open).toBe(true)
})

test('the browser’s own search can look into a folded run, and opens it', () => {
  render(show(many(6), false))
  const body = document.querySelector('.chat-run-body')!
  expect(body.getAttribute('hidden')).toBe('until-found')
  act(() => void body.dispatchEvent(new Event('beforematch')))
  expect(isOpen(runs()[0]!)).toBe(true)
})
