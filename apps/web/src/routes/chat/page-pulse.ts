/** Asks so often, and waits so long for the answer. */
const EVERY_MS = 5_000
/** A timer this much too late says that the computer slept or the tab was away, not that the page hangs. */
const LATE_MS = 1_000

/**
 * Whether the page in a frame still runs: Score's guard in it answers (page-guard.ts). A page can answer and compute all the same, but
 * one that hangs can't. The guard also tells when the page scrolled what is around it. Nobody had pressed it then. Only a page that is there can be asked: null when the server answered with something else.
 */
export function watchPage(
  frame: { readonly contentWindow: Window | null },
  { answers, silent, moved }: { answers(): void; silent(): void; moved(): void },
): (() => void) | null {
  const inside = frame.contentWindow?.[0]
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
    if (data === 'moved') return moved()
    clearTimeout(timer)
    answers()
    timer = setTimeout(ask, EVERY_MS)
  }
  // Its origin is none that could be named; only the window itself says who gets it.
  inside.postMessage(null, '*', [theirs])
  ask()
  return () => {
    clearTimeout(timer)
    port.onmessage = null
    port.close()
  }
}
