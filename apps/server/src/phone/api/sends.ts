import { createHash } from 'node:crypto'
import type { AppSent } from '@score/contract'
import type { ScoreDb } from '../../db/index.ts'
import { keepSent, sentBefore } from '../store.ts'

/**
 * Exactly once (decision 232): the phone makes a key for each thing it sends, and sends it again until it has an answer. What was made
 * is written down in the transaction that makes it, so after a crash or a lost answer the same key finds it.
 */
export class Sends {
  /** Asked for twice at the same moment: the second one waits for the first. */
  readonly #under = new Map<string, Promise<unknown>>()
  constructor(private readonly db: ScoreDb) {}

  async once(
    asked: { phoneId: string; key: string; body: unknown },
    make: (
      id: string,
      keep: (sqlite: Parameters<typeof keepSent>[0], made: string, now: string) => void,
    ) => Promise<Omit<AppSent, 'again'>>,
  ): Promise<AppSent> {
    const { phoneId, key } = asked
    const place = `${phoneId} ${key}`
    const bodyHash = createHash('sha256').update(JSON.stringify(asked.body)).digest('hex')
    for (let other; (other = this.#under.get(place));) await other.catch(() => undefined)
    const work = (async () => {
      const made = this.db.read((sqlite) => sentBefore(sqlite, phoneId, key, bodyHash))
      if (made !== null) return { id: made, again: true }
      const sent = await make(idFor(phoneId, key), (sqlite, id, now) =>
        keepSent(sqlite, { phoneId, key, bodyHash, made: id }, now),
      )
      return { ...sent, again: false }
    })()
    this.#under.set(place, work)
    try {
      return await work
    } finally {
      this.#under.delete(place)
    }
  }
}

/** The same for the same key: what was begun and never written down is taken up again, not begun anew. */
export function idFor(phoneId: string, key: string): string {
  const hash = createHash('sha256').update(`phone-send ${phoneId} ${key}`).digest()
  hash[6] = (hash[6]! & 0x0f) | 0x80
  hash[8] = (hash[8]! & 0x3f) | 0x80
  const hex = hash.toString('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-') // prettier-ignore
}
