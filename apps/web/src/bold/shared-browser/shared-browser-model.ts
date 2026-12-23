import type { Approval, KeyReader } from '@score/contract'
import { runtimeLabel } from '../../components/runtime-label.ts'

/** Agents that run as the person's own account, as "Add key" names them. */
export function readersSentence(readers: readonly KeyReader[]): string {
  const names = readers
    .map(({ name, engine }) => `${name} (${runtimeLabel(engine) ?? 'Hermes'})`)
    .join(', ')
  return `These agents run as your account and could read its sign-ins from the disk: ${names}.`
}

/** The questions that are about this browser, by the place the server stored and never by their words. */
export const asksForShared = (approvals: readonly Approval[]): Map<string, Approval[]> => {
  const asks = new Map<string, Approval[]>()
  for (const approval of approvals)
    if (approval.status === 'pending' && approval.sandbox?.kind === 'shared-desk')
      asks.set(approval.agentId, [...(asks.get(approval.agentId) ?? []), approval])
  return asks
}
