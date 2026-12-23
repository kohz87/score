import type { BoardItem } from '@score/contract'
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { agentOf, testCard } from './board-test-server.ts'
import type { BoardView } from './board-view.ts'
import { useBoardFit } from './use-board-fit.ts'

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

const cardOf = (text: string): BoardItem => ({
  ...{ ...testCard({ text }), textRev: 1, layer: 1 },
  by: agentOf('builder'),
})
const viewOf = (items: BoardItem[]): BoardView => ({
  items: items.map((item, at) => ({ item, rank: at + 1 })),
  ...{ links: [], byId: new Map(items.map((item) => [item.id, item])) },
})

// docs/bugs/v2.md: the page has rules with `:has()`, and by those a text that came and went in it had every card styled anew.
test('measuring a text changes nothing in the page’s own tree', () => {
  const page = document.createElement('div')
  page.className = 'board-page'
  document.body.append(page)
  const measured: Node[] = []
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    measured.push(this.getRootNode())
    return new DOMRect(0, 0, 100, 300)
  })
  const [one, two] = [cardOf('Draft notes'), cardOf('Push release')]
  const { result, rerender, unmount } = renderHook(
    ({ items, draft }: { items: BoardItem[]; draft: { id: string; text: string } | null }) =>
      useBoardFit(viewOf(items), draft as never),
    { initialProps: { items: [one], draft: null } as never },
  )
  expect(page.childElementCount).toBe(1)
  const seen = new MutationObserver(() => {})
  seen.observe(document, { childList: true, characterData: true, attributes: true, subtree: true })
  measured.length = 0

  // A card comes, somebody types, and a card is pulled to other widths.
  rerender({ items: [one, two], draft: null })
  rerender({ items: [one, two], draft: { id: one.id, text: 'Draft notes, longer' } })
  for (const w of [90, 120, 300]) result.current.fit.high(two, w)
  result.current.fit.narrow(two)
  expect(result.current.view!.byId.get(two.id)!.h).toBeGreaterThan(300)
  expect(measured.length).toBeGreaterThanOrEqual(6)
  expect(seen.takeRecords()).toEqual([])
  expect(measured.every((root) => root instanceof ShadowRoot)).toBe(true)

  seen.disconnect()
  unmount()
  expect(page.childElementCount).toBe(0)
})
