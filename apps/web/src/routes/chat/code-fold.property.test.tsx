import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { button, field, serve } from '../../bold/providers/providers-test-utils.tsx'
import { agents, makeMessage, renderInRoom } from '../../bold/room/room-test-utils.tsx'
import { FOLDS_OVER, linesOf } from './code-fold.ts'
import { MessageItem } from './MessageItem.tsx'

const copied = vi.hoisted(() => [] as string[])
vi.mock('../../data/clipboard.ts', () => ({
  copyText: (text: string) => {
    copied.push(text)
    return Promise.resolve(true)
  },
}))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const line = fc.oneof(
  fc.string({ unit: 'grapheme', maxLength: 30 }),
  fc.constantFrom(
    '',
    '  ',
    '}',
    '```',
    '```js',
    '~~~',
    '- item',
    '| a | b |',
    '<p>',
    'x'.repeat(400),
  ),
)
const code = fc
  .oneof(
    fc.array(line, { minLength: 1, maxLength: 17 }),
    fc.array(line, { minLength: 15, maxLength: 60 }),
  )
  .map((lines) => lines.join('\n').replace(/[\r\0]/g, ' '))
  // Longer than any fence in it, a fence of tildes holds all of them; nothing at all is no code.
  .filter((text) => text.trim() !== '')

const people = agents.map((agent) => ({ ...agent, engine: 'score' as const }))
const folder = {
  ...{ agentId: 'builder', root: '/data/builder', source: 'cwd' },
  ...{ available: true, reason: null },
}

test('U25-a: Copy, Save to Files and the page itself have the whole code, folded, open or half written', async () => {
  let run = 0
  let folded = 0
  await fc.assert(
    fc.asyncProperty(code, fc.boolean(), async (text, open) => {
      cleanup()
      const { by } = serve({
        'GET agents/builder/workspace': () => Response.json(folder),
        'PUT agents/builder/workspace/file': () => Response.json({ etag: 'e', size: 1 }),
      })
      const id = `whole-${++run}`
      const draw = (streaming: boolean) => (
        <MessageItem
          agents={people}
          message={makeMessage({
            ...{ id, streaming, author: { kind: 'agent', agentId: 'builder', name: 'builder' } },
            parts: [{ kind: 'text', text: `~~~~~~js\n${text}${streaming ? '' : '\n~~~~~~'}` }],
          })}
        />
      )
      const whole = (expected: string) => {
        copied.length = 0
        fireEvent.click(button('Copy js code'))
        expect(copied).toEqual([expected])
        expect(document.querySelector('.chat-code pre')!.textContent).toBe(expected)
      }
      const writing = renderInRoom(draw(true))
      // A blank end is not yet known to be code.
      copied.length = 0
      fireEvent.click(button('Copy js code'))
      expect(copied[0]!.trimEnd()).toBe(text.trimEnd())
      writing.unmount()

      const view = renderInRoom(draw(false))
      const toggle = screen.queryByRole('button', { name: /^Show all/ })
      expect(toggle !== null).toBe(linesOf(text) > FOLDS_OVER)
      if (toggle) folded++
      whole(text)
      if (toggle && open) {
        fireEvent.click(toggle)
        whole(text)
      }
      fireEvent.click(button('Save to Files'))
      await waitFor(() => expect(field('Name').value).toBe('script.js'))
      fireEvent.click(button('Save'))
      await waitFor(() =>
        expect(by('PUT').map(({ body }) => body)).toEqual([{ content: text, etag: null }]),
      )
      view.unmount()
      vi.unstubAllGlobals()
    }),
    { numRuns: 60 },
  )
  expect(folded).toBeGreaterThan(15)
}, 60_000)
