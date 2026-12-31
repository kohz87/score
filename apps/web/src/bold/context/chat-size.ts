import type { SessionCompacted, SessionContext } from '@score/contract'
import { COMPACT_FAILURE_TEXT } from '../../routes/chat/room-actions.ts'
import { sizesOf } from './shortenings.ts'

/** From here on the number stands out. */
const NEARLY_FULL = 80
/** Where Claude Code shortens a chat on a model that holds 1,000,000: said while the chat's own is not known yet. */
const SHORTENS_AT = 92

export type Size = { used: number; window: number; percent: number }
export function sizeOf(context: SessionContext | undefined): Size | null {
  if (!context || context.used === null || context.window === null) return null
  const { used, window } = context
  return { used, window, percent: Math.min(100, Math.round((100 * used) / window)) }
}
export const isNearlyFull = (size: Size | null) => size !== null && size.percent >= NEARLY_FULL

export const sizeWords = (size: Size | null) =>
  size
    ? `${size.used.toLocaleString('en-US')} of ${size.window.toLocaleString('en-US')} tokens (${size.percent}%)`
    : 'Not known yet'

export function shortensWords(context: SessionContext | undefined, size: Size | null) {
  const { autoCompactAt = null, window = null } = context ?? {}
  const at = autoCompactAt && window ? Math.round((100 * autoCompactAt) / window) : SHORTENS_AT
  return `${isNearlyFull(size) ? 'Nearly full. ' : ''}Shortens by itself at about ${at}%`
}

/** What the window stands at; `answer` is what came of the last time it was asked. */
export type Stand = 'ready' | 'working' | 'done' | 'busy' | 'refused' | 'short' | 'unknown'
export function standOf({
  size,
  answer,
  isLost = false,
  isSummingUp,
  works,
}: {
  size: Size | null
  answer: SessionCompacted | null
  /** It was asked, and no answer will come. */
  isLost?: boolean
  isSummingUp: boolean
  /** The agent is at work, in whichever chat. */
  works: boolean
}): Stand {
  if (isSummingUp) return 'working'
  if (answer?.status === 'compacted') return 'done'
  if (size === null) return 'unknown'
  if (works) return 'busy'
  if (answer?.status === 'nothing') return 'short'
  return answer || isLost ? 'refused' : 'ready'
}

const REFUSED = 'This chat couldn’t be summed up.'
/** Why it came to nothing: the program's words, Score's own, or the person's Stop. */
export function refusedWords({ reason, said, why, stopped }: SessionCompacted): string {
  if (stopped) return 'Stopped before it was done. The chat is as it was.'
  if (said) return `${REFUSED} Claude Code said: “${said.replace(/\.$/, '')}”. You can try again.`
  if (why) return `${REFUSED} ${why}`
  return reason === null || reason === 'compact_failed'
    ? `${REFUSED} You can try again.`
    : COMPACT_FAILURE_TEXT[reason]
}

export function doneWords({ shortening }: SessionCompacted): string {
  const sizes = shortening && sizesOf(shortening)
  return `Shortened${sizes ? `: ${sizes}` : ''}. The chat you see stays.`
}
