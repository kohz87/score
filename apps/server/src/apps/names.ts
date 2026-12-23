import { APP_NAME_MAX, seenLine } from '@score/contract'

/** At most so many of the units `length` counts, and never half a character. */
const cut = (text: string, most: number): string =>
  seenLine(text.slice(0, most).replace(/[\uD800-\uDBFF]$/, ''))

/** "standup-timer.html" is "standup timer". */
export const nameOfFile = (file: string): string => {
  const base = file.split(/[\\/]/).at(-1)!
  return nameOfTitle(base.replace(/\.html?$/i, '').replace(/[_-]+/g, ' '))
}
/** An agent wrote it: only what can be seen stays of it. */
export const nameOfTitle = (title: string): string => cut(seenLine(title), APP_NAME_MAX) || 'App'

/** The name, or with " 2", " 3" and so on when another app has it. */
export function freeName(name: string, taken: readonly string[]): string {
  const known = new Set(taken.map((one) => one.toLowerCase()))
  for (let count = 1; ; count++) {
    const end = count === 1 ? '' : ` ${count}`
    const free = cut(name, APP_NAME_MAX - end.length) + end
    if (!known.has(free.toLowerCase())) return free
  }
}
