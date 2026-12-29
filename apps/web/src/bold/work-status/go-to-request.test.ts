import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { goToRequest } from './go-to-request.ts'
import type { Asked } from './work-model.ts'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
})
const scrolled = vi.fn()
/** A request as it stands in a chat, with its buttons. */
function request(key: string, field = '') {
  const card = document.createElement('article')
  card.dataset['pinKey'] = key
  card.scrollIntoView = () => scrolled(key)
  card.innerHTML = `<button>Allow</button><button>Deny</button>${field}`
  document.body.append(card)
  return card
}
const go = (asked: Pick<Asked, 'kind' | 'id'>) => {
  scrolled.mockClear()
  goToRequest({ roomId: 'r', ...asked })
  vi.advanceTimersByTime(60_000)
}

test('"Answer" to a yes that is gone only scrolls to the card that stands there', () => {
  request('approval:other')
  go({ kind: 'approval', id: 'gone' })
  expect(scrolled).toHaveBeenCalledWith('approval:other')
  expect(document.activeElement).toBe(document.body)
})

test('a question is written where its answer goes', () => {
  const card = request('question:q', '<input type="radio"><textarea></textarea>')
  go({ kind: 'question', id: 'q' })
  expect(document.activeElement).toBe(card.querySelector('textarea'))
})

test('NEW LW-u11: whatever stands in the chat, the focus is on the request that was meant or nowhere, and on no button', () => {
  const kinds = fc.constantFrom('approval', 'question', 'goal', 'exchange' as const)
  const asks = fc.record({ kind: kinds, id: fc.constantFrom('a', 'b', 'c') })
  const fields = fc.constantFrom('', '<input>', '<input type="checkbox">', '<textarea></textarea>')
  fc.assert(
    fc.property(fc.array(fc.tuple(asks, fields), { maxLength: 6 }), asks, (cards, asked) => {
      document.body.replaceChildren()
      ;(document.activeElement as HTMLElement | null)?.blur()
      for (const [{ kind, id }, field] of cards) request(`${kind}:${id}`, field)
      go(asked)
      const at = document.activeElement
      const isThere = cards.some(([{ kind, id }]) => kind === asked.kind && id === asked.id)
      if (isThere)
        expect(at?.closest('article')?.dataset['pinKey']).toBe(`${asked.kind}:${asked.id}`)
      else expect(at).toBe(document.body)
      expect(at?.matches('button, input[type="checkbox"]')).toBe(false)
    }),
  )
})
