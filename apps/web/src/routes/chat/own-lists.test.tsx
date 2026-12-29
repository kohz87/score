import type { AgentSummary, Message, MessagePart } from '@score/contract'
import { cleanup, render, screen } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { MessageItem } from './MessageItem.tsx'
import { newestList, withNewestList } from './own-lists.ts'

// Decision 260, NEW LW-u14: of the lists that Codex writes anew after each step the chat shows the newest one.

afterEach(cleanup)
const STEPS = ['Write `tea.txt`', 'Write `cups.txt`', 'Pair them', 'Check the lines']
const list = (done: number, steps = STEPS) =>
  ['My steps:', '', ...steps.map((step, n) => `- [${n < done ? 'x' : ' '}] ${step}`)].join('\n')
const tool: MessagePart = { kind: 'tool', tool: 'bash', args: 'ls', result: 'ok', status: 'ok' }
const text = (words: string): MessagePart => ({ kind: 'text', text: words })
let reply = 0
const make = (parts: MessagePart[], streaming = false): Message => ({
  ...{ id: `own-${reply}`, roomId: 'general', author: { kind: 'agent', agentId: 'rob' } },
  ...{ to: [], parts, createdAt: '2026-01-01T00:00:00.000Z', streaming, refs: [] },
  progressAt: new Date().toISOString(),
})
const show = (message: Message, runtime = 'codex') => (
  <MessageItem
    message={message}
    agents={[{ id: 'rob', name: 'Rob', runtime, style: { color: '#19C39A', shape: 'triangle' } } as unknown as AgentSummary]} // prettier-ignore
  />
)
const boxes = () => screen.queryAllByRole('checkbox').length
const earlier = () => document.querySelector('.chat-thinking')

test('the chat has the newest list, the earlier ones stand with the steps, and the message stays whole', () => {
  const words = [list(0), 'I begin.', list(1), list(2), list(4), 'All is saved.'].join('\n\n')
  const message = make([tool, tool, text(words)])
  render(show(message))
  expect(boxes()).toBe(4)
  expect(document.querySelector('.chat-message-parts')!.textContent).toMatch(/I begin\..*All is saved\./s) // prettier-ignore
  expect(earlier()!.closest('.chat-run')).not.toBeNull()
  expect(earlier()!.querySelector('summary')!.textContent).toBe('·Steps3 earlier lists')
  expect(earlier()!.querySelector('p')!.textContent).toBe([list(0), list(1), list(2)].join('\n\n'))
  expect(document.querySelector('.chat-step-head')!.textContent).toContain('2 steps')
  expect(message.parts).toEqual([tool, tool, text(words)])
})

test('another program’s lists, a list without work and a list for the person stay as they are', () => {
  const twice = text([list(0), list(1)].join('\n\n'))
  render(show(make([tool, twice]), 'claude-code'))
  expect([boxes(), earlier()]).toEqual([8, null])
  cleanup()
  for (const parts of [
    [twice],
    [tool, text(`${list(1)}\n\n${list(1).replace('My steps:', 'To pack:')}`)],
  ]) {
    const message = make(parts)
    expect(withNewestList(message)).toBe(message)
  }
})

const numbered = (done: number) =>
  ['**My steps:**', ...STEPS.map((step, n) => `${n + 9}. [${n < done ? 'x' : ' '}] ${step}`)].join(
    '\n',
  )
const nested = (done: number) =>
  list(done).replaceAll(/^- .*$/gm, (step) => `${step}\n  - in \`a.txt\`\n\n  and *more*`)
test.each([
  ['plain', list],
  ['numbered', numbered],
  ['nested', nested],
])(
  'while the next list is written the one before it stays, so nothing moves: %s',
  (_name, make) => {
    const before = [make(0), make(1)].join('\n\n')
    const next = `\n\n${make(2)}`
    const after = newestList(before, true)
    expect(after).toEqual({ text: make(1), earlier: [make(0)] })
    for (let n = 1; n < next.length; n++) {
      const { text: now, earlier: folded } = newestList(before + next.slice(0, n), true)
      expect(now.trimEnd()).toBe(after.text)
      expect(folded).toHaveLength(1)
    }
    const then = `${before}${next}\n\nDone.`
    expect(newestList(then, true)).toEqual({ text: `${make(2)}\n\nDone.`, earlier: [make(0), make(1)] }) // prettier-ignore
  },
)

test('a whole new list takes the place of the one before it at once', () => {
  const before = [list(0), list(1)].join('\n\n')
  const next = `\n\n${list(2)}`
  expect(newestList(before + next, true)).toEqual({ text: list(2), earlier: [list(0), list(1)] })
  // Its place in the page is the same one, and so is an opened thought beside it.
  reply += 1
  const thought: MessagePart = { kind: 'thinking', text: 'Hm' }
  const view = render(show(make([tool, thought, text(before)], true)))
  const paragraph = screen.getByText('My steps:', { selector: 'p' })
  view.rerender(show(make([tool, thought, tool, thought, text(before + next)], true)))
  expect(screen.getByText('My steps:', { selector: 'p' })).toBe(paragraph)
  expect(boxes()).toBe(4)
})

const words = fc.constantFrom('I look first.', 'Done with it.', 'My stepson says:', '- [ ] Socks', '```\nMy steps:\n- [ ] a\n- [ ] b\n```') // prettier-ignore
const piece = fc.oneof(
  words.map((said) => ({ said, isList: false })),
  fc.tuple(fc.nat(4), fc.integer({ min: 2, max: 4 })).map(([done, most]) => ({
    said: list(done, STEPS.slice(0, most)),
    isList: true,
  })),
)
test('property: nothing that was written is lost, whatever stands between the lists and wherever the text is cut', () => {
  fc.assert(
    fc.property(fc.array(piece, { maxLength: 8 }), fc.nat(), (pieces, cut) => {
      const whole = pieces.map(({ said }) => said).join('\n\nThen:\n\n')
      const newest = pieces.findLastIndex(({ isList }) => isList)
      const left = pieces.filter(({ isList }, n) => !isList || n === newest)
      const found = newestList(whole, false)
      const bare = (said: string) => said.replaceAll('Then:', '').replace(/\s+/g, ' ').trim()
      expect(bare(found.text)).toBe(bare(left.map(({ said }) => said).join(' ')))
      expect(found.earlier).toEqual(pieces.filter(({ isList }, n) => isList && n !== newest).map(({ said }) => said)) // prettier-ignore
      // While it is written a list is there from the first one on, and only the end may be held back.
      const part = whole.slice(0, cut % (whole.length + 1))
      const [now, then] = [newestList(part, true), newestList(part, false)]
      expect(now.earlier.length).toBeLessThanOrEqual(then.earlier.length)
      if (then.text.includes('- [')) expect(now.text).toContain('- [')
      expect(newestList(found.text, false)).toEqual({ text: found.text, earlier: [] })
    }),
    { numRuns: 300 },
  )
})
