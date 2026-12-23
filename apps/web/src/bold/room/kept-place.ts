import type { Place } from '../../routes/chat/page-bound.ts'

/** Where the messages of a page begin that a reader holds, and the cursor that goes on from there. */
export type KeptPlace = { start: Place; cursor: string | null }

/** `ref`: the page, by the cursor it was read with; null is the newest. */
type Reader = (ref: string | null) => KeptPlace | null
const readers = new Map<string, Set<Reader>>()

/** An open chat says, when it is asked, whether its reader is away from the end and what they hold then. */
export function keepPlace(roomId: string, reader: Reader): () => void {
  const all = readers.get(roomId) ?? new Set()
  readers.set(roomId, all.add(reader))
  return () => {
    all.delete(reader)
    if (all.size === 0) readers.delete(roomId)
  }
}

/** Null: whoever has this chat open is at its end, where the newest messages are all that is needed. */
export function keptPlace(roomId: string, ref: string | null): KeptPlace | null {
  for (const reader of readers.get(roomId) ?? []) {
    const place = reader(ref)
    if (place) return place
  }
  return null
}
