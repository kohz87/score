import fc from 'fast-check'
import { expect } from 'vitest'
import { isPlainCommand } from '../../src/telegram/plain-command.ts'

// What the tests of U5-2k share.

export const lines = (text: string) => text.trim().split('\n').map((c) => c.replaceAll('\\n', '\n').replaceAll('$\\{', '${')) // prettier-ignore
/** The same word to a shell. */
export const quoted = fc.constantFrom<(word: string) => string>(
  (word) => word,
  (word) => `${word.slice(0, -2)}''${word.slice(-2)}`,
  (word) => `${word.slice(0, -2)}"${word.slice(-2)}"`,
  (word) => `${word.slice(0, -1)}\\${word.slice(-1)}`,
)
const around = fc.constantFrom('X', 'true && X', 'cd app; X', '( X )', '{ X; }', 'if true; then X; fi', 'for a in b; do X; done', 'f() { X; }; f', "sh -c 'X'", 'echo $(X)') // prettier-ignore
/** Never offered, wherever it stands and however its words are written. */
export const never = (parts: fc.Arbitrary<string>) =>
  fc.assert(
    fc.property(around, parts, (place, part) => {
      const command = place.replace('X', () => part)
      expect(isPlainCommand(command), command).toBe(false)
    }),
    { numRuns: 4000 },
  )
