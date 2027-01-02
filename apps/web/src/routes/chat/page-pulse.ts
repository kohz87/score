/** Asks so often, and waits so long for the answer. */
const EVERY_MS = 5_000
/** A timer this much too late says that the computer slept or the tab was away, not that the page hangs. */
const LATE_MS = 1_000

/**
 * Whether the page in a frame still runs: Score's own script in it answers (http/page-guard.ts, http/drawing-frame.ts). A page can answer
 * and compute all the same, but one that hangs can't. What else it has to tell comes in `says`. Only a page that is there can be asked:
 * null when the server answered with something else.
 */
export function watchPage(
  inside: Window | null | undefined,
  hello: string | null,
  { answers, silent, says }: { answers(): void; silent(): void; says(what: unknown): void },
): (() => void) | null {
  if (!inside) return null
  const { port1: port, port2: theirs } = new MessageChannel()
  let timer: ReturnType<typeof setTimeout>
  const wait = () => {
    const due = performance.now() + EVERY_MS
    timer = setTimeout(() => {
      if (performance.now() - due > LATE_MS || document.hidden) wait()
      else silent()
    }, EVERY_MS)
  }
  const ask = () => {
    port.postMessage(null)
    wait()
  }
  port.onmessage = ({ data }: MessageEvent<unknown>) => {
    if (data !== null) return says(data)
    clearTimeout(timer)
    answers()
    timer = setTimeout(ask, EVERY_MS)
  }
  // Its origin is none that could be named; only the window itself says who gets it.
  inside.postMessage(hello, '*', [theirs])
  ask()
  return () => {
    clearTimeout(timer)
    port.onmessage = null
    port.close()
  }
}
