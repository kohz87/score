import { act, fireEvent } from '@testing-library/react'
import { vi } from 'vitest'

/**
 * For tests: a closed frame with Score's own script in it, which gets its end of the channel. Messages of a real channel come on
 * real time, so this one is its own. `answers.now`: whether it still runs.
 */
export async function playFrame(frame: HTMLIFrameElement, answers: { now: boolean }) {
  type Port = { onmessage: ((event: { data: unknown }) => void) | null }
  const end: { port?: Port; hello?: unknown } = {}
  const inside = { postMessage: (hello: unknown) => void (end.hello = hello) }
  vi.stubGlobal('MessageChannel', function () {
    const port1 = {
      onmessage: null as Port['onmessage'],
      close: () => {},
      postMessage: () => void (answers.now && setTimeout(() => port1.onmessage?.({ data: null }))),
    }
    end.port = port1
    return { port1, port2: {} }
  })
  Object.defineProperty(frame, 'contentWindow', {
    configurable: true,
    value: { ...inside, 0: inside },
  })
  await act(async () => {
    fireEvent.load(frame)
    await (vi.isFakeTimers()
      ? vi.advanceTimersByTimeAsync(1)
      : new Promise((done) => setTimeout(done, 1)))
  })
  return {
    hello: end.hello,
    says: (data: unknown) => act(() => end.port!.onmessage?.({ data })),
  }
}
