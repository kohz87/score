/** What is kept on this device: the last board, the agent asked last, whether the bar is folded, the answer that was closed. */
type What = 'board' | 'asked' | 'folded' | `closed.${string}`

/** A small choice kept on this device. Null when there is none, or no storage. */
export function remembered(what: What): string | null {
  try {
    return window.localStorage.getItem(`score.boards.${what}`)
  } catch {
    return null
  }
}

export function remember(what: What, id: string): void {
  try {
    window.localStorage.setItem(`score.boards.${what}`, id)
  } catch {
    // Without storage the first one is chosen next time.
  }
}
