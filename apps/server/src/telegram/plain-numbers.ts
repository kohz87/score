import type { Simple } from '../domain/engine/command-check/split.ts'
import type { Word } from '../domain/engine/command-check/words.ts'

// What the shell calculates (RT.U5-2, 5). In `$((x))`, `${y[x]}` or `[[ $x -eq 0 ]]` it takes what stands in `x` for a formula,
// and `a[$(ls)]` in a formula runs `ls`. So only numbers may stand there; a name of a variable says nothing of what runs.

/** `((…))` and `$((…))` with anything but numbers, or longer than anybody writes. */
const FORMULA = /\(\((?![\d\s+\-*/%<>=!&|^~?:,()]{0,200}\)\))/
/** Any `${…}` but a plain one, a length, `[1]`, `[@]`, `:1:2`, and those that only take or change text: `:-`, `#`, `%`, `/`, `^`. */
const EXPANSION =
  /\$\{(?!#?(?:\w+|[@*#?$!-])(?:\[(?:\d+|[@*])\])?(?:\}|:?[-+?]|[#%/^,]|:\s*-?\d+\s*(?::\s*-?\d+\s*)?\}))/
/** `$y[x]` is `${y[x]}` to zsh. */
const INDEX = /\$\w+\[(?!(?:\d+|[@*])\])/

/** Without what is in quotes, and what stands after a backslash. */
export const bare = (raw: string) => raw.replace(/'[^']*'|"(?:[^"\\]|\\[\s\S])*"|\\[\s\S]/g, '')

const COMPARES = /^-(?:eq|ne|lt|le|gt|ge|v)$/

/** `[ … ]` finds its operators after the variables are filled in: `[ $x ]` may be `[ -v a[…] ]`. */
export const isOddTest = (words: readonly Word[]): boolean =>
  words.some(
    ({ raw, value, expands, hides }, at) =>
      value === '-v' ||
      /\w\[/.test(value) ||
      (!/^\$[?#]$/.test(raw) && /[$`*?{]/.test(bare(raw))) ||
      ((expands || hides) && (words[at + 1]?.expands || words[at + 1]?.hides)),
  )

export function calculates(text: string, commands: readonly Simple[]): boolean {
  // The shell takes a backslash at the end of a line away before it reads `$((`.
  const whole = text.replaceAll('\\\n', '')
  if ([FORMULA, EXPANSION, INDEX].some((one) => one.test(whole))) return true
  const words = commands.flatMap(({ tokens }) => tokens)
  // What follows `&&` in `[[ … ]]` is read as a command of its own, so all words are looked at.
  return words.some(({ raw }) => raw === '[[') && words.some(({ value }) => COMPARES.test(value))
}
