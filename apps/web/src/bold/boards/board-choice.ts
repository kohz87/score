import type { BoardView } from './board-view.ts'

// Which cards are chosen (RT.U2-8): the last one and those that are kept with it, to be copied, cut, duplicated or deleted
// together. Pure.

export interface Choice {
  /** The card or the connection that was chosen last; the keys go on from it. */
  now: string | null
  /** The cards that are chosen with it. */
  held: ReadonlySet<string>
  /** They stay chosen while Tab goes on: the space bar was pressed. */
  keeps: boolean
  /** Every tap adds a card or takes one away, until the person is done: "Choose several" of the menu. */
  taps?: boolean
}

export const only = (now: string | null): Choice => ({
  now,
  held: new Set(),
  keeps: false,
})
export const allOf = (ids: readonly string[]): Choice => ({
  now: ids.at(-1) ?? null,
  held: new Set(ids),
  keeps: false,
})
/** Tab goes to this one. */
export const reachedBy = ({ held, keeps }: Choice, now: string): Choice =>
  keeps ? { now, held, keeps } : only(now)

/** What is there of it: somebody may have deleted a card meanwhile. `ids` are cards; `one` is the only one, or a connection. */
export function standing({ now, held }: Choice, view: Pick<BoardView, 'byId' | 'links'> | null) {
  const card = now !== null && view?.byId.has(now) ? now : null
  const kept = [...held].filter((id) => view?.byId.has(id))
  const ids = new Set(card === null ? kept : [...kept, card])
  const link = ids.size === 0 && view?.links.some(({ id }) => id === now) ? now : null
  const one = ids.size === 1 ? [...ids][0]! : null
  return { ids, card: one, link, last: card ?? link ?? kept.at(-1) ?? null }
}

/** Another card is chosen too, or not any more: Shift and a click, or a tap. */
export function toggled({ taps }: Choice, ids: ReadonlySet<string>, id: string): Choice {
  const next = ids.has(id) ? [...ids].filter((other) => other !== id) : [...ids, id]
  return { ...allOf(next), ...(taps && { taps }) }
}

/** The space bar: the card stays chosen while Tab goes on, or is let go when it was kept already. */
export function kept({ now, held, keeps }: Choice): Choice {
  if (now === null) return { now, held, keeps }
  const next = new Set(held)
  if (!keeps || !next.delete(now)) next.add(now)
  return { now, held: next, keeps: next.size > 0 }
}
