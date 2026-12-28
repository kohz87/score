import type { Simple } from '../domain/engine/command-check/split.ts'
import type { Word } from '../domain/engine/command-check/words.ts'
import { climbs, isHome, isStarted, unpacks } from './plain-files.ts'
import { startsNothing } from '../domain/engine/command-check/plain-programs.ts'

// Where a command works (RT.U5-2, 5). `cd ~; tar xf a.tar` may bring a start-up file, and in `cd $X && ./run` nobody can read
// which `run` that is.

/** A variable or a pattern stands in it. The home is known. */
const isUnsure = ({ raw }: Word): boolean =>
  /[$`*?[{]/.test(raw.replace(/^"?\$(?:HOME\b|\{HOME\})/, ''))

/** The words that say where it copies to stand in a variable, or in what `xargs` reads. */
export function hidesTarget(name: string, own: readonly Word[], overXargs: boolean): boolean {
  if (name === 'tee') return own.some(isUnsure)
  const names = own.filter(({ value }) => !value.startsWith('-'))
  if (name === 'uniq') return names.length > 1 && isUnsure(names[1]!)
  if (!/^(?:cp|mv|ln)$/.test(name)) return false
  const at = own.findIndex(({ value }) => /^(?:-[A-Za-z]*t|--t)/.test(value))
  if (at < 0) return overXargs || (names.length > 0 && isUnsure(names.at(-1)!))
  return isUnsure(own[at]!) || (own[at + 1] !== undefined && isUnsure(own[at + 1]!))
}

/** It goes to the home and brings files there, or to a place that the text doesn't name and starts something there. */
export function isLost(
  commands: readonly { command: Simple; name: string | null; isFile: boolean; args: string[] }[],
): boolean {
  let home = false
  let unsure = false
  for (const { command, name } of commands) {
    const { words, tokens, program, wrappers } = command
    // `env -C ~ tar xf a.tar`.
    if (wrappers.length > 0 && words.slice(0, program).some((word, at) => !wrappers.includes(at) && (isHome(word) || climbs(word) || isStarted(word)))) home = true // prettier-ignore
    if (name !== 'cd' && name !== 'pushd') continue
    const places = tokens.slice(program + 1).filter(({ value }) => !/^-./.test(value))
    if (places.length === 0 || places.some(({ value }) => isHome(value) || climbs(value)))
      home = true
    if (places.some((word) => word.value === '-' || isUnsure(word))) unsure = true
  }
  if (!home && !unsure) return false
  return commands.some(
    ({ name, isFile, args }) =>
      name !== null &&
      (unpacks(name, args) || (unsure && (isFile || name === 'git' || !startsNothing(name)))),
  )
}
