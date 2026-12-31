import type { HomeWork, HomeWorkLine } from '@score/contract'
import { nowWords } from './now-words.ts'
import { reasonWords, type Mark } from './work-model.ts'

// The card on Home (decision 260): one line for each chat where something is at work, waits for the person, or failed.

/** The card has room for so many lines, whatever is at work. */
export const HOME_SLOTS = 6

export const homeTotal = ({ lines, linesLeft }: HomeWork) => lines.length + linesLeft

export const NOTHING = 'Nothing is at work now.'
/** "2 at work · 1 waits for you · 1 failed" */
export function homeWords({ asks, failed, works }: HomeWork['counts']): string {
  return [
    works > 0 ? `${works} at work` : '',
    asks > 0 ? `${asks} ${asks === 1 ? 'waits' : 'wait'} for you` : '',
    failed > 0 ? `${failed} failed` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Only what can't wait, for the button in the head: "1 waits for you", else "1 failed", else "2 at work". */
export function pressingWords({ asks, failed, works }: HomeWork['counts']): {
  count: number
  words: string
} {
  if (asks > 0) return { count: asks, words: asks === 1 ? 'waits for you' : 'wait for you' }
  return failed > 0 ? { count: failed, words: 'failed' } : { count: works, words: 'at work' }
}

/** The sign of the one line on a phone: what can't wait comes first. */
export const homeMark = ({ asks, failed }: HomeWork['counts']): Mark =>
  asks > 0 ? 'asks' : failed > 0 ? 'failed' : 'now'
export const LINE_MARK: Record<HomeWorkLine['kind'], Mark> = {
  ...{ asks: 'asks', failed: 'failed', works: 'now' },
}

export function lineWords({
  kind,
  ask,
  askKind,
  reason,
  step,
  now,
  nowSaid,
  restarted,
  total,
}: HomeWorkLine): string {
  if (kind === 'asks') {
    if (ask) return ask
    if (reason) return reasonWords(reason)
    return askKind === 'question' ? 'Has a question' : 'Waits for your yes'
  }
  if (kind === 'works') {
    if (step === null && now !== undefined) return nowWords(now, nowSaid)
    return step ?? (total > 0 ? 'Between two steps' : 'Works, keeps no list')
  }
  const ended = restarted ? 'Score was restarted' : 'Ended with an error'
  return step ? `${ended} at “${step}”` : ended
}

export const nameOf = ({ name, title }: HomeWorkLine) => (title ? `${name} · ${title}` : name)

/** The lines of the card, each with so many of its next steps: free room is shared out, one to each in turn. */
export function homeRows({ lines, linesLeft }: Pick<HomeWork, 'lines' | 'linesLeft'>): {
  rows: { line: HomeWorkLine; next: string[] }[]
  more: number
} {
  const all = lines.length + linesLeft
  const shown = lines.slice(0, all > HOME_SLOTS ? HOME_SLOTS - 1 : HOME_SLOTS)
  const more = all - shown.length
  let free = HOME_SLOTS - shown.length - (more > 0 ? 1 : 0)
  const given = shown.map(() => 0)
  while (free > 0 && shown.some(({ next }, n) => next.length > given[n]!))
    shown.forEach(({ next }, n) => {
      if (free === 0 || next.length <= given[n]!) return
      given[n]! += 1
      free -= 1
    })
  return {
    rows: shown.map((line, n) => ({ line, next: line.next.slice(0, given[n]) })),
    more,
  }
}
