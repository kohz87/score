import { useState } from 'react'
import { allOf, kept, only, reachedBy, standing, toggled, type Choice } from './board-choice.ts'
import type { BoardView } from './board-view.ts'

export const words = (count: number) => {
  if (count === 0) return 'No card is chosen.'
  return count === 1 ? '1 card chosen.' : `${count} cards chosen.`
}

/** What is chosen on the open board. */
export function useBoardChoice(view: BoardView | null, say: (words: string) => void) {
  /** `images`: those that came since they were asked for; null once the person has chosen something else. */
  const [{ choice }, set] = useState<{ choice: Choice; images: readonly string[] | null }>(() => ({
    choice: only(null),
    images: null,
  }))
  const put = (next: Choice) => set({ choice: next, images: null })
  const chosen = standing(choice, view)
  return {
    ...chosen,
    keeps: choice.keeps,
    several: chosen.ids.size > 1,
    taps: choice.taps === true,
    /** "Choose several" begins and ends; what is chosen stays. */
    setTaps(taps: boolean) {
      put({ ...allOf([...chosen.ids]), taps })
      say(taps ? 'Tap cards to add them or to leave them out.' : words(chosen.ids.size))
    },
    choose: (id: string | null) => put(only(id)),
    reach: (id: string) => put(reachedBy(choice, id)),
    chooseThese(ids: readonly string[]) {
      put(allOf(ids))
      say(words(ids.length))
    },
    toggle(id: string) {
      const next = toggled(choice, chosen.ids, id)
      put(next)
      say(words(next.held.size))
    },
    keep() {
      const next = kept({ ...choice, now: chosen.last })
      put(next)
      say(next.held.has(next.now ?? '') ? `Kept. ${words(next.held.size)}` : 'Not kept.')
    },
    /** Images that arrive are chosen, one with the other, unless the person chooses something else meanwhile. */
    awaitImages: () => set((now) => ({ ...now, images: [] })),
    imageCame: (id: string) =>
      set((now) => {
        if (now.images === null) return now
        const all = [...now.images, id]
        return { choice: allOf(all), images: all }
      }),
  }
}
