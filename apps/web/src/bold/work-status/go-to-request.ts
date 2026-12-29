import type { Asked } from './work-model.ts'

const find = (place: string) => document.querySelector<HTMLElement>(place)
/** The request itself, wherever it stands in the chat. */
function requestOf({ kind, id }: Asked): HTMLElement | null {
  return (
    find(`[data-pin-key=${JSON.stringify(`${kind}:${id}`)}]`) ??
    find(`[data-request=${JSON.stringify(id)}]`) ??
    (kind === 'goal' ? find('.goal-paused') : null)
  )
}
/** One that waits behind another card is under that card, which asks something else. */
const cardOver = ({ kind }: Asked) =>
  kind === 'approval' ? find('[data-pin-key^="approval:"]') : null
export const isHere = (asked: Asked) => (requestOf(asked) ?? cardOver(asked)) !== null

const isSeen = (one: HTMLElement | null) => one !== null && !one.closest('.bold-sidecol, [hidden], [inert]') // prettier-ignore
const WRITES =
  'textarea, input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"])'
const LOOK_MS = 50
const LOOKS = 60
/**
 * To the request in the chat, once it stands there: the panel over it may still close, or its chat still open. The focus
 * goes to the request or to where its answer is written, never to a button: the next key would answer (NEW LW-u11).
 */
export function goToRequest(asked: Asked): void {
  let looks = 0
  const look = () => {
    const request = requestOf(asked)
    const place = request ?? cardOver(asked)
    if (!isSeen(place)) {
      if (++looks < LOOKS) setTimeout(look, LOOK_MS)
      return
    }
    place!.scrollIntoView?.({ block: 'center' })
    if (!request) return
    const field = asked.kind === 'question' ? request.querySelector<HTMLElement>(WRITES) : null
    if (!field && !request.hasAttribute('tabindex')) request.tabIndex = -1
    ;(field ?? request).focus({ preventScroll: true })
  }
  setTimeout(look, LOOK_MS)
}
