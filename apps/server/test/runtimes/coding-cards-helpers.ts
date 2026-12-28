import type { Approval, ApprovalChoice } from '@score/contract'
import { expect, vi } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { approvalView, readApprovalRow } from '../../src/domain/approval-store.ts'

/** What a test does with the cards of a program's questions, in whichever harness. */
export function cardsIn({
  db,
  request,
}: {
  db: () => ScoreDb
  request: (method: 'POST', url: string, body: object) => Promise<{ statusCode: number }>
}) {
  /** Oldest first. */
  const cards = (): Approval[] =>
    db()
      .sqlite.prepare(
        'SELECT a.id FROM approvals a JOIN coding_asks c ON c.approval_id = a.id ORDER BY a.rowid',
      )
      .all()
      .map((row) => approvalView(db().sqlite, readApprovalRow(db().sqlite, row['id'] as string)!))
  const waiting = (): Approval[] => cards().filter((card) => card.status === 'pending')
  return {
    ...{ cards, waiting },
    untilAsked: async (count = 1): Promise<Approval[]> => {
      await vi.waitFor(() => expect(waiting().length).toBeGreaterThanOrEqual(count), {
        timeout: 15_000,
        interval: 20,
      })
      return waiting()
    },
    answer: (id: string, choice: ApprovalChoice) =>
      request('POST', `/api/approvals/${id}/decision`, { choice }),
    grants: () =>
      db().sqlite.prepare('SELECT * FROM coding_grants').all() as { ended_at: string | null }[],
  }
}
