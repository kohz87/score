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
    })
  })
  await page.route(`**/api/rooms/${roomId}/messages?**`, (route) => {
    const before = new URL(route.request().url()).searchParams.get('before')
    const end = before === null ? total : Number(before.replace(/^id:n/, ''))
    const items = Array.from({ length: Math.min(50, end) }, (_, i) => nth(end - 1 - i))
    const nextCursor = end > 50 ? `id:${items.at(-1)!.id}` : null
    return route.fulfill({ json: { asOfSeq: total, items, nextCursor, jobId: null } })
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
    /** The numbers of the messages in the page, the oldest first. */
    shown: () =>
      page
        .locator('#bold-room-stream [id^="message-n"]')
        .evaluateAll((all) => all.map((one) => Number(one.id.slice(9)))),
  }
}
