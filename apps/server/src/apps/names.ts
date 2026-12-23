import { APP_NAME_MAX } from '@score/contract'

/** At most so many of the units `length` counts, and never half a character. */
const cut = (text: string, most: number): string =>
  text.slice(0, most).replace(/[\uD800-\uDBFF]$/, '').trim() // prettier-ignore

/** "standup-timer.html" is "standup timer". */
export const nameOfFile = (file: string): string => {
  const base = file.split(/[\\/]/).at(-1)!
  const words = base.toWellFormed().replace(/\.html?$/i, '').replace(/[\s\p{Cc}_-]+/gu, ' ') // prettier-ignore
  return cut(words.trim(), APP_NAME_MAX) || 'App'
}

/** The name, or with " 2", " 3" and so on when another app has it. */
export function freeName(name: string, taken: readonly string[]): string {
  const known = new Set(taken.map((one) => one.toLowerCase()))
  for (let count = 1; ; count++) {
    const end = count === 1 ? '' : ` ${count}`
    const free = cut(name, APP_NAME_MAX - end.length) + end
    if (!known.has(free.toLowerCase())) return free
  }
}
