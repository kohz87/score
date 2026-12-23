/** A small choice kept on this device: the last board, the agent asked last. Null when there is none, or no storage. */
export function remembered(what: 'board' | 'asked'): string | null {
  try {
    return window.localStorage.getItem(`score.boards.${what}`)
  } catch {
    return null
  }
}

export function remember(what: 'board' | 'asked', id: string): void {
  try {
    window.localStorage.setItem(`score.boards.${what}`, id)
  } catch {
    // Without storage the first one is chosen next time.
  }
}
