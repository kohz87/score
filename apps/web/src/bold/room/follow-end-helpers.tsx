import { useFollowEnd } from './follow-end.ts'

export function Stream({ seeking = false }: { seeking?: boolean }) {
  const ref = useFollowEnd('room', seeking)
  return (
    <div ref={ref} data-testid="stream">
      <p>one</p>
    </div>
  )
}

export function geometry(el: HTMLElement, height: () => number) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: height })
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: 100 })
}

export const tick = () => new Promise((done) => setTimeout(done, 0))
