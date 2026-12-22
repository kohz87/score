// Adapted from tools/approval_detection.py of NousResearch/hermes-agent (MIT, Copyright (c) 2025 Nous Research).
/* eslint-disable no-control-regex -- control characters are what this file takes out */

// Colour and cursor codes, window titles and other strings, then every two-character code. No class holds ESC, so a run of
// unfinished codes is read once.
const ANSI =
  /\u001b(?:\[[0-?]*[ -/]*[@-~]|[\]PX^_][^\u0007\u001b]*(?:\u0007|\u001b\\)|[ -/]*[0-~])/g
const NUL = /\u0000/g
// Python's \s holds these five characters and JavaScript's doesn't, so they become a space here.
const PYTHON_SPACES = /[\u001c-\u001f\u0085]/g
const PLAIN = /^[\n\u0020-\u007e]*$/

/** `$IFS` and `${IFS…}` are spaces to the shell. A scanner: `\$\{IFS[^}]*\}` reads to the end once per unclosed `${IFS`. */
function expandIfs(text: string): string {
  if (!text.includes('IFS')) return text
  let out = ''
  let done = 0
  for (const { index, 0: found } of text.matchAll(/\$\{IFS\b|\$IFS\b/g)) {
    if (index < done) continue
    const close = found === '$IFS' ? index + found.length : text.indexOf('}', index) + 1
    if (close === 0) break
    out += `${text.slice(done, index)} `
    done = close
  }
  return out + text.slice(done)
}

/** Takes the disguises off that leave a command the same for the shell: Hermes' steps, in Hermes' order. */
export function normalise(text: string): string {
  let plain = text
  if (!PLAIN.test(text))
    plain = text.replace(ANSI, '').replace(NUL, '').normalize('NFKC').replace(PYTHON_SPACES, ' ')
  if (plain.includes('\\')) plain = plain.replace(/\\\r?\n/g, '').replace(/\\([^\n])/g, '$1')
  return expandIfs(plain.replace(/''|""/g, ''))
}

/**
 * Hermes folds the home of its own user to `~`. Score judges commands for a place it doesn't know, so every home counts. Used
 * beside the unfolded text, never instead of it.
 */
export function foldHomes(text: string): string {
  return text.replace(
    /(?<![\w.~-])\/(?:(?:home|Users)\/[^\s/"'`;|&<>()]+|root)(?=[\s/"'`;|&<>()]|$)/g,
    '~',
  )
}

/** Lower case, but words that start with a dash keep theirs: `git branch -D` isn't `-d`. */
export const lowerButFlags = (text: string): string =>
  text.replace(/\S+/g, (word) => (word.startsWith('-') ? word : word.toLowerCase()))
