import type { Held, HeldPictures } from './picture-rules.ts'
import type { Message } from './tool-pairs.ts'
import type { Entry } from './types.ts'

// What of a turn's pictures goes no more to one of its models, after it refused a request or had no room for one. No side effects.

/** The pictures of one request, in its order, those of tools too. `own`: of this turn. */
export interface SentPictures {
  earlier: readonly string[]
  own: readonly string[]
}

export function sentPictures(
  messages: readonly Message[],
  turn: { inputPictures: readonly { mediaId: string }[]; steps: readonly Entry[] },
): SentPictures {
  const ofTurn = new Set([
    ...turn.inputPictures.map(({ mediaId }) => mediaId),
    ...turn.steps.flatMap(({ results = [] }) => results.map(({ picture }) => picture)),
  ])
  const sent = messages.flatMap(({ parts }) =>
    parts.flatMap((part) => (part.kind === 'image' ? [part.mediaId] : [])),
  )
  return {
    earlier: sent.filter((id) => !ofTurn.has(id)),
    own: sent.filter((id) => ofTurn.has(id)),
  }
}

/**
 * For one model of one turn. Each answer `true` holds at least one more picture back, so it says yes a few times only: twice for
 * a refusal, three times for the room, and again when a tool brought a new one.
 */
export class PictureHold {
  readonly held: Map<string, Held>
  /** Answered with these in the request, so they are neither refused nor unseen. */
  private readonly taken = new Set<string>()
  /** Not stored yet: whether it was these is known when a request without them is answered. */
  private readonly unstored = new Map<string, Held>()
  private halved = false
  /** `before`: what this model refused in earlier turns, or had no room for. */
  constructor(before: HeldPictures = new Map()) {
    this.held = new Map(before)
  }

  /** The provider refused the request: first those of earlier turns go, then the others. */
  afterRefusal({ earlier, own }: SentPictures): boolean {
    // Refused without them too, so nothing is known against them.
    for (const [id, why] of this.unstored) if (why === 'refused') this.unstored.delete(id)
    const isNew = (id: string) => !this.taken.has(id)
    return this.hold(earlier.filter(isNew), 'refused') || this.hold(own.filter(isNew), 'refused')
  }

  withoutEarlier({ earlier }: SentPictures): boolean {
    return this.hold(earlier, 'full')
  }

  /** Too long: those of earlier turns go, then the older half, then all. */
  forRoom(sent: SentPictures): boolean {
    if (this.withoutEarlier(sent)) return true
    const { own } = sent
    const most = this.halved ? own.length : Math.ceil(own.length / 2)
    this.halved = true
    return this.hold(own.slice(0, most), 'full')
  }

  /** The request was answered. What is to be remembered of the pictures that it went without. */
  answered({ earlier, own }: SentPictures): HeldPictures {
    for (const id of [...earlier, ...own]) this.taken.add(id)
    const news = new Map(this.unstored)
    this.unstored.clear()
    return news
  }

  private hold(ids: readonly string[], why: Held): boolean {
    for (const id of ids) {
      this.held.set(id, why)
      if (!this.taken.has(id)) this.unstored.set(id, why)
    }
    return ids.length > 0
  }
}
