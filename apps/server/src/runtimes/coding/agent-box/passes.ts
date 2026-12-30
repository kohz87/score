import { randomBytes } from 'node:crypto'
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// How a command gets out of the box (decision 266): with a word that Score gives only after a yes, and that works once. A program in
// the box can't see the folder of the words, and one that reads its own command finds only a word that is used up.

const PASS = /: SCORE_PASS_([0-9a-f]{64})(?![0-9a-f])/
/**
 * Without the box this stops before the first command: a program that doesn't start Score's shell must not run it as the person. The box
 * of this turn has `mark` in its environment, and nothing else does: no other value counts (AB-9).
 */
export const guarded = (command: string, mark: string): string =>
  `case "${'${SCORE_BOX-}'}" in ${mark}) ;; *) echo 'Score’s closed box isn’t here, so nothing was run.' >&2; exit 125 ;; esac\n${command}`

export function withPass(dir: string, command: string): string {
  const word = randomBytes(32).toString('hex')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileSync(join(dir, word), '', { flag: 'wx', mode: 0o600 })
  return `: SCORE_PASS_${word}\n${command}`
}

/** Whether these arguments of the shell hold a word that is still good. It isn't afterwards. */
export function takePass(dir: string, args: readonly string[]): boolean {
  for (const arg of args) {
    const word = PASS.exec(arg)?.[1]
    if (word === undefined) continue
    try {
      unlinkSync(join(dir, word))
      return true
    } catch {
      // Used before, or never given.
    }
  }
  return false
}
