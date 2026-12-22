import { ApprovalSchema, ApprovalsPageSchema, type Approval } from '@score/contract'
import { useSyncExternalStore } from 'react'

// A tab that is older than the server can meet an approval it can't read (a new origin, say). One such approval must not
// take the others with it: it is skipped and counted here, and the update banner says "Reload to see it" (review of
// RT.R3-1, finding 6).

let unread: ReadonlySet<string> = new Set()
const listeners = new Set<() => void>()

/** Known to be over, in the words this build knows. Anything else may still wait for the person. */
const isOver = (status: unknown) =>
  status !== 'pending' && ApprovalSchema.shape.status.safeParse(status).success

function mark(id: string, waits: boolean) {
  if (unread.has(id) === waits) return
  const next = new Set(unread)
  if (waits) next.add(id)
  else next.delete(id)
  unread = next
  listeners.forEach((listener) => listener())
}

/** The approval, or null when this build can't read it; then it is counted while it may wait. */
export function readApproval(value: unknown): Approval | null {
  const parsed = ApprovalSchema.safeParse(value)
  const { id, status } = (value ?? {}) as { id?: unknown; status?: unknown }
  mark(typeof id === 'string' ? id : '', !parsed.success && !isOver(status))
  return parsed.success ? parsed.data : null
}

export function readApprovalsPage(value: unknown) {
  const page = value as { items?: unknown } | null
  if (!Array.isArray(page?.items)) return ApprovalsPageSchema.parse(value)
  const items = page.items.flatMap((item: unknown) => readApproval(item) ?? [])
  return ApprovalsPageSchema.parse({ ...page, items })
}

/** The same answer with an approval this build can't read left out of `field`, so the rest of it can be read. */
export function withReadable(value: unknown, field: 'focusApproval' | 'pendingApproval'): unknown {
  const inner = (value as Record<string, unknown> | null)?.[field]
  if (inner === null || inner === undefined || readApproval(inner)) return value
  return { ...(value as object), [field]: null }
}

/** How many approvals may wait that this tab can't show. */
export function useUnreadApprovals(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => unread.size,
  )
}

/** Signing out, and tests. */
export function clearUnreadApprovals(): void {
  if (!unread.size) return
  unread = new Set()
  listeners.forEach((listener) => listener())
}
