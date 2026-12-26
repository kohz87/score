import { useMemo, useState } from 'react'
import type { PinCardMeta } from '../room/PinCards.tsx'
import type { NeedsSection } from './needs-model.ts'

/** `at` is when it began to wait, ISO time (empty when that isn't known yet); `last` puts it after everything else. */
export type Waiting = { id: string; at: string; last?: boolean }

const newestFirst = (a: Waiting, b: Waiting) =>
  Number(a.last ?? false) - Number(b.last ?? false) || b.at.localeCompare(a.at)

/**
 * RT.U1-30: newest first. While a person is at the list (`hold`) nothing in it changes places: what they have seen keeps
 * its order, and what is new comes after it.
 */
export function keptOrder(
  before: readonly string[],
  items: readonly Waiting[],
  hold: boolean,
): string[] {
  const sorted = items.toSorted(newestFirst).map((item) => item.id)
  if (!hold) return sorted
  const here = new Set(sorted)
  const seen = new Set(before)
  return [...before.filter((id) => here.has(id)), ...sorted.filter((id) => !seen.has(id))]
}

export function useKeptOrder(items: readonly Waiting[], hold: boolean): string[] {
  const [order, setOrder] = useState<string[]>([])
  const next = keptOrder(order, items, hold)
  // The length too: what belongs to no chat has an empty id.
  if (next.length === order.length && next.every((id, at) => id === order[at])) return order
  setOrder(next)
  return next
}

/** The cards' places as the strip's registry gives them out (PinCards.tsx), but newest first and kept. */
export function useKeptRanks(cards: readonly PinCardMeta[], hold: boolean) {
  const order = useKeptOrder(
    cards.map(({ key, since, notice }) => ({ id: key, at: since, last: notice })),
    hold,
  )
  return useMemo(() => new Map(order.map((key, index) => [key, index])), [order])
}

/** When the newest thing of a chat or run began to wait. A kind of card this doesn't name counts once it is drawn. */
export function sectionAt(section: NeedsSection, cards: readonly PinCardMeta[]): string {
  const times = [
    ...section.approvals.map((item) => item.createdAt),
    ...section.questions.map((item) => item.createdAt),
    ...section.tasks.map((item) => item.updatedAt),
    ...section.exchangeJobs.map((item) => item.updatedAt),
    ...section.runJobs.map((item) => item.updatedAt),
    ...cards.filter((card) => section.keys.includes(card.key)).map((card) => card.since),
  ]
  return latestOf(times)
}

/** The same for what waits in Code, and for connectors. */
export const latestOf = (times: readonly string[]): string =>
  times.reduce((latest, at) => (at > latest ? at : latest), '')
