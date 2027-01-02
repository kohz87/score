import { act, fireEvent } from '@testing-library/react'
import { vi } from 'vitest'

/**
 * For tests: a closed frame with Score's own script in it. The guard of a page sends Score its end of the channel; one that paints
 * a drawing is given it. Messages of a real channel come on real time, so this one is its own. `answers.now`: whether it still
 * runs. `order`: what comes first, or again.
 */
export async function playFrame(
  frame: HTMLIFrameElement,
  answers: { now: boolean },
  order: ('port' | 'load')[] = ['port', 'load'],
) {
  let hello: unknown
  const port = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    close: () => {},
    postMessage: () => void (answers.now && setTimeout(() => port.onmessage?.({ data: null }))),
  }
  vi.stubGlobal('MessageChannel', function () {
    return { port1: port, port2: {} }
  })
  const inside = { postMessage: (said: unknown) => void (hello = said) }
  Object.defineProperty(frame, 'contentWindow', {
    configurable: true,
    value: { ...inside, 0: inside },
  })
  const isPage = frame.getAttribute('src') !== '/api/drawing-frame'
  await act(async () => {
    for (const what of order)
      if (what === 'load') fireEvent.load(frame)
      else if (isPage)
        window.dispatchEvent(
          Object.assign(new Event('message'), { data: null, source: inside, ports: [port] }),
        )
    await (vi.isFakeTimers()
      ? vi.advanceTimersByTimeAsync(1)
      : new Promise((done) => setTimeout(done, 1)))
  })
  return { hello, says: (data: unknown) => act(() => port.onmessage?.({ data })) }
}
