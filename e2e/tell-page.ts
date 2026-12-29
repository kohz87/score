import type { Page } from '@playwright/test'

/** Events a test makes up, in the page's own stream. */
export async function tellPage(page: Page) {
  await page.addInitScript(() => {
    const streams = new Set<EventSource>()
    const Native = window.EventSource
    window.EventSource = class extends Native {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init)
        streams.add(this)
      }
    }
    Object.assign(window, {
      tellPage(type: string, data: unknown, seq: number) {
        // Number 1 is under every number the page knows by then, so it stays where it is in the real stream.
        const frame = JSON.stringify({ seq, ts: '2026-12-23T08:00:00.000Z', type, data })
        for (const one of streams)
          one.dispatchEvent(new MessageEvent(type, { data: frame, lastEventId: `${seq}` }))
      },
    })
  })
  // A test may be over before its last event is told; the page is gone then, and nobody misses it.
  // A list that was read at a number only hears of what has a higher one.
  return (type: string, data: unknown, seq = 1) =>
    page
      .evaluate(
        ([name, value, number]) =>
          (
            window as unknown as { tellPage(type: string, data: unknown, seq: number): void }
          ).tellPage(name as string, value, number),
        [type, data, seq] as const,
      )
      .catch((error: unknown) => {
        if (!page.isClosed() && !/Test ended/.test(String(error))) throw error
      })
}
