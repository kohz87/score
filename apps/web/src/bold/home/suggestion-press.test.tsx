import { screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { requestPlace } from '../room/press-guard.ts'
import { openApp } from './home-test-helpers.tsx'
import { looking, lookServer, suggestion } from './looking-test-helpers.ts'

// NEW LW-s12 for the brief: what stood above it goes, a suggestion comes up under the pointer, and a press that was meant for something
// else must give no work away.

let now = 100_000
/** Where the buttons of the suggestion are. */
let top = 200
beforeEach(() => {
  now += 10_000
  top = 200
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return new DOMRect(0, this.closest('article') ? 0 : top, 80, 40)
  })
})
afterEach(() => void vi.restoreAllMocks())
const drawn = () => new Promise((done) => setTimeout(done))

test('a suggestion takes no press right after something else stood there, and then it does', async () => {
  lookServer.main = looking({ suggestions: [suggestion('s1')] })
  openApp('/b/home')
  const asked = document.body.appendChild(document.createElement('article'))
  const allow = asked.appendChild(document.createElement('button'))
  const leave = requestPlace('approval:one')(asked)!
  const give = await screen.findByRole('button', { name: /^Give to/ })
  const buttons = give.closest('.bold-brief-do')!
  await drawn()
  expect(buttons.hasAttribute('data-settling')).toBe(false)
  allow.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
  leave()
  asked.remove()
  top = 0
  await drawn()
  now += 100
  expect(buttons.hasAttribute('data-settling')).toBe(true)
  give.click()
  await drawn()
  expect(lookServer.presses).toEqual([])
  now += 1000
  give.click()
  await waitFor(() => expect(lookServer.presses).toMatchObject([{ id: 's1', body: { do: 'go' } }]))
})
