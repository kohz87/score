import type { Asked } from './work-model.ts'

/** The request itself, wherever it stands in the chat; one that waits behind another card is under that card. */
function requestOf({ kind, id }: Asked): HTMLElement | null {
  const key = JSON.stringify(`${kind}:${id}`)
  const places = [
    `[data-pin-key=${key}]`,
    `[data-request=${JSON.stringify(id)}]`,
    ...(kind === 'goal' ? ['.goal-paused'] : []),
    ...(kind === 'approval' ? ['[data-pin-key^="approval:"]'] : []),
  ]
  for (const place of places) {
    const found = document.querySelector<HTMLElement>(place)
    if (found) return found
  }
  return null
}
export const isHere = (asked: Asked) => requestOf(asked) !== null

const LOOK_MS = 50
const LOOKS = 60
/** To the request in the chat, once it stands there: the panel over it may still close, or its chat still open. */
export function goToRequest(asked: Asked): void {
  let looks = 0
  const look = () => {
    const request = requestOf(asked)
    const isSeen =
      request && !request.closest('.bold-sidecol, [hidden], [inert]') && request.isConnected
    if (!isSeen) {
      if (++looks < LOOKS) setTimeout(look, LOOK_MS)
      return
    }
    request.scrollIntoView?.({ block: 'center' })
    const first = request.querySelector<HTMLElement>('button:not(:disabled), input, textarea')
    ;(first ?? request).focus({ preventScroll: true })
  }
  setTimeout(look, LOOK_MS)
}
