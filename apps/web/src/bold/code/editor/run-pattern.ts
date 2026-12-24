import type { Trial } from './slow-pattern.ts'

/** Goes through the text as the search of the editor does: by line, or as a whole when the expression can reach over an end. */
export function runPattern({ text, pattern, ignoreCase }: Trial): void {
  const finder = new RegExp(pattern, ignoreCase ? 'gimu' : 'gmu')
  const over = /\\[sWDnr]|\n|\r|\[\^/.test(pattern)
  for (const piece of over ? [text] : text.split('\n')) {
    finder.lastIndex = 0
    for (let found = finder.exec(piece); found; found = finder.exec(piece))
      if (found[0] === '') finder.lastIndex += 1
  }
}
