import { expect, type Page } from '@playwright/test'
import { mockBoldRoom, type BoldRoomReply, type RoomRequest } from './bold-room-fixtures.ts'
import { room as team } from './bold-room-fixture-data.ts'
import { approval, at, type Json } from './bold-needs-you-helpers.ts'
import { tellPage } from './tell-page.ts'

// Requests of several chats under the bell, answered by a server that keeps the answers.

const room = (id: string, name: string) => ({ ...team, id, name, everyone: false })
export const request = (id: string, roomId: string, minute: number): Json => ({
  ...approval(id, `May I do ${id}?`),
  command: `pnpm run ${id}`,
  createdAt: at(minute),
  refs: [{ kind: 'room', roomId }],
})
export const question = (id: string, roomId: string, minute: number): Json => ({
  ...{ id, agentId: 'builder', runId: `run-${id}`, roomId, jobId: null, question: `Which ${id}?` },
  ...{ options: ['main', 'develop'], multiSelect: false, status: 'pending', answer: null },
  ...{ answeredBy: null, delivery: 'none', expiresAt: null, answeredAt: null },
  createdAt: at(minute),
})

/** The bell's panel with these requests in it, and what was answered. */
export async function bell(page: Page, requests: Json[], questions: Json[] = []) {
  const sent: string[] = []
  const list = (items: unknown[]): BoldRoomReply => ({
    body: { asOfSeq: 12, items, nextCursor: null },
  })
  await mockBoldRoom(page, {
    exchanges: [],
    jobsOfRooms: { crew: [], docs: [] },
    handle: ({ method, path, body }: RoomRequest) => {
      if (method === 'POST') {
        const [, kind, id] = /^\/api\/(approvals|questions)\/([^/]+)\//.exec(path) ?? []
        const all = kind === 'questions' ? questions : requests
        const found = all.find((item) => item['id'] === id)
        if (!found) return undefined
        sent.push(id!)
        Object.assign(
          found,
          kind === 'questions'
            ? {
                ...{ status: 'answered', ...(body as Json), delivery: 'applied' },
                ...{ answeredBy: 'you', answeredAt: at(50) },
              }
            : {
                ...{ phase: 'decided', status: 'approved', actionable: false, delivery: 'applied' },
                decision: { choice: 'once', by: 'you', at: at(50) },
              },
        )
        return { body: found }
      }
      if (method !== 'GET') return undefined
      if (path === '/api/approvals') return list(requests)
      if (path === '/api/questions') return list(questions)
      if (path === '/api/tasks')
        return {
          body: {
            asOfSeq: 12,
            columns: { planned: [], working: [], in_review: [], needs_you: [], done: [] },
          },
        }
      if (path === '/api/team-rooms')
        return list([team, room('crew', 'Review crew'), room('docs', 'Docs crew')])
      if (/^\/api\/(orchestrations|workflow-runs)$/.test(path)) return list([])
      return undefined
    },
  })
  // The page's stream stays open and says only what the test tells.
  await page.route('**/api/stream*', () => {})
  const tell = await tellPage(page)
  await page.goto('/b/needs-you')
  // A chat draws one of its requests; the others wait behind it.
  await expect(cards(page)).toHaveCount(
    new Set(requests.map(({ refs }) => JSON.stringify(refs))).size + questions.length,
  )
  // Past the moment in which the order may still change.
  await page.waitForTimeout(1600)
  return { sent, tell }
}
export const cards = (page: Page) => page.locator('.bold-needs-panel [data-pin-key]')
export const allow = (page: Page) =>
  cards(page).first().getByRole('button', { name: 'Allow', exact: true })
