/**
 * Does each of these, also when one before it throws (LW-2). What a long turn does with a record runs inside the reading of the
 * program's output: an error there would end the whole server, not the turn.
 */
export function each(
  onError: ((error: unknown) => void) | undefined,
  ...steps: readonly (() => unknown)[]
): void {
  for (const step of steps)
    try {
      step()
    } catch (error) {
      try {
        onError?.(error)
      } catch {
        // Nobody is left to tell.
      }
    }
}
