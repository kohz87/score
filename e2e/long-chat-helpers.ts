import type { Page } from '@playwright/test'

/** A chat of the made-up server with as many messages as a test wants, and more that come in while it is open. */
export async function longChat(page: Page, roomId: string, count: number) {
  const nth = (n: number) => ({
    id: `n${String(n).padStart(6, '0')}`,
    ...{ roomId, jobId: null, author: { kind: 'agent', agentId: 'builder' }, to: [], refs: [] },
    parts: [{ kind: 'text', text: `Message ${n}. It has a few words, as most of them do.` }],
    createdAt: new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString(),
    streaming: false,
  })
  let total = count
  let forgets = false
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
      tellChat(messages: { id: string }[], from: number) {
        messages.forEach((data, index) => {
          const seq = from + index
          const event = { seq, ts: '2026-12-23T08:00:00.000Z', type: 'message.created', data }
          for (const one of streams)
            one.dispatchEvent(
              new MessageEvent(event.type, {
                data: JSON.stringify(event),
                lastEventId: String(seq),
              }),
            )
        })
      },
      chatOpen: () => [...streams].some((one) => one.readyState === EventSource.OPEN),
      loseChat() {
        const reset = { type: 'stream.reset', data: { reason: 'pruned' } }
        for (const one of streams)
          one.dispatchEvent(new MessageEvent(reset.type, { data: JSON.stringify(reset) }))
      },
    })
  })
  await page.route(`**/api/rooms/${roomId}/messages?**`, (route) => {
    const query = new URL(route.request().url()).searchParams
    const [before, from] = [query.get('before'), query.get('from')]
    if (from && forgets)
      return route.fulfill({
        status: 400,
        json: { error: { code: 'bad_request', message: 'Gone.' } },
      })
    const end = before === null ? total : Number(before.replace(/^id:n/, ''))
    const start = from ? Number(from.slice(1)) : Math.max(0, end - 50)
    const top = from ? Math.min(end, start + 500) : end
    const items = Array.from({ length: top - start }, (_, i) => nth(top - 1 - i))
    const nextCursor = start > 0 ? `id:${items.at(-1)!.id}` : null
    const later = top < end ? { later: true } : {}
    return route.fulfill({
      json: { asOfSeq: 999_999 + total, items, nextCursor, jobId: null, ...later },
    })
  })
  return {
    total: () => total,
    async arrive(many: number) {
      const messages = Array.from({ length: many }, (_, i) => nth(total + i))
      const from = 1_000_000 + total
      total += many
      await page.evaluate(
        ([list, seq]) =>
          (window as unknown as { tellChat(list: unknown, seq: number): void }).tellChat(list, seq),
        [messages, from] as const,
      )
    },
    /** The connection is lost while this many come in, and what was missed isn't known when it is back. */
    async lose(many: number) {
      total += many
      // Only an open connection can be told: between two of them the app listens to none.
      await page.waitForFunction(() => (window as unknown as { chatOpen(): boolean }).chatOpen())
      await page.evaluate(() => (window as unknown as { loseChat(): void }).loseChat())
    },
    /** From now on the server knows none of the messages that a page begins with. */
    forget: () => void (forgets = true),
    /** The numbers of the messages in the page, the oldest first. */
    shown: () =>
      page
        .locator('#bold-room-stream [id^="message-n"]')
        .evaluateAll((all) => all.map((one) => Number(one.id.slice(9)))),
  }
}
