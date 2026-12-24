import type { Approval, ApprovalChoice } from '@score/contract'
import { expect, vi } from 'vitest'
import { approvalView, readApprovalRow } from '../../src/domain/approval-store.ts'
import { db, request, runs } from './coding-runtime-helpers.ts'

/** The cards of a program's questions, oldest first. */
export const cards = (): Approval[] =>
  db.sqlite
    .prepare(
      'SELECT a.id FROM approvals a JOIN coding_asks c ON c.approval_id = a.id ORDER BY a.rowid',
    )
    .all()
    .map((row) => approvalView(db.sqlite, readApprovalRow(db.sqlite, row['id'] as string)!))
export const waiting = (): Approval[] => cards().filter((card) => card.status === 'pending')

export async function untilAsked(count = 1): Promise<Approval[]> {
  await vi.waitFor(() => expect(waiting().length).toBeGreaterThanOrEqual(count), {
    timeout: 15_000,
    interval: 20,
  })
  return waiting()
}
export const answer = (id: string, choice: ApprovalChoice) =>
  request('POST', `/api/approvals/${id}/decision`, { choice })

export const allows = () =>
  db.sqlite.prepare('SELECT * FROM coding_allows ORDER BY rowid').all() as {
    run_id: string
    tool_use_id: string
    allowed_by: string
    approval_id: string
  }[]
export const grants = () =>
  db.sqlite.prepare('SELECT * FROM coding_grants').all() as { ended_at: string | null }[]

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
