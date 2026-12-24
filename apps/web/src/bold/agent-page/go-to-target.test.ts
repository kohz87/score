// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { goToTarget } from './agent-sections.ts'

// RT.R7-8c: a link to a section landed beside it when what stands above loaded after the first scroll.

let grow: () => void
let scrolls: string[]
beforeEach(() => {
  vi.useFakeTimers()
  scrolls = []
  document.body.innerHTML = '<section id="agent-work"></section>'
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolls.push(this.id)
  }
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(changed: () => void) {
        grow = changed
      }
      observe() {}
      disconnect() {
        grow = () => {}
      }
    },
  )
})
afterEach(() => {
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

test('a link goes to its section again when the page grows, until the person does something', () => {
  goToTarget('agent-routines')
  vi.advanceTimersByTime(0)
  expect(scrolls).toEqual(['agent-work'])
  grow()
  expect(scrolls).toHaveLength(2)
  window.dispatchEvent(new Event('wheel'))
  grow()
  expect(scrolls).toHaveLength(2)
})

test('it stops by itself, and with the page', () => {
  goToTarget('agent-work')
  vi.advanceTimersByTime(5000)
  grow()
  expect(scrolls).toHaveLength(1)
  goToTarget('agent-work')()
  vi.advanceTimersByTime(0)
  grow()
  expect(scrolls).toHaveLength(1)
})
