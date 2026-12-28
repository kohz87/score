import { expect, vi } from 'vitest'
import { cardsIn } from './coding-cards-helpers.ts'
import { db, request, runs } from './coding-runtime-helpers.ts'

export const { cards, waiting, untilAsked, answer, grants } = cardsIn({ db: () => db, request })

export const allows = () =>
  db.sqlite.prepare('SELECT * FROM coding_allows ORDER BY rowid').all() as {
    run_id: string
    tool_use_id: string
    allowed_by: string
    approval_id: string
  }[]

/** Every run has ended; one that waits for the person hasn't. */
export async function allEnded(count = 1): Promise<void> {
  await vi.waitFor(
    () => {
      const rows = runs()
      expect(rows.length).toBeGreaterThanOrEqual(count)
      expect(
        rows.filter((row) => ['queued', 'running', 'waiting_for_approval'].includes(row.status)),
      ).toEqual([])
    },
    { timeout: 15_000, interval: 20 },
  )
}
