// A person's regular expression can take for ever on a text, and in the page itself nothing would answer any more, with their
// unsaved text in it. So it is tried first where it can be stopped (RT.U4-13).

export interface Trial {
  text: string
  pattern: string
  ignoreCase: boolean
}
export const TRIAL_MS = 1_000

/** True when the expression got through the whole text in time. A later question ends the one before it with false. */
export function createTrials(
  start: () => Worker | null = () =>
    typeof Worker === 'undefined'
      ? null
      : new Worker(new URL('./slow-pattern.worker.ts', import.meta.url), { type: 'module' }),
) {
  let worker: Worker | null = null
  let stop: ((quick: boolean) => void) | null = null
  function end() {
    worker?.terminate()
    worker = null
    stop?.(false)
  }
  return {
    end,
    isQuick(trial: Trial): Promise<boolean> {
      if (stop) end()
      worker ??= start()
      const mine = worker
      if (!mine) return Promise.resolve(true)
      return new Promise((resolve) => {
        const timer = setTimeout(end, TRIAL_MS)
        stop = (quick) => {
          clearTimeout(timer)
          stop = null
          resolve(quick)
        }
        mine.onmessage = () => stop?.(true)
        // It couldn't be started: then the page itself has to do.
        mine.onerror = () => stop?.(true)
        mine.postMessage(trial)
      })
    },
  }
}
