import { posix } from 'node:path'
import { globMatches } from '../../score/tools/gate-rules.ts'

// What nobody is asked about (RT.CC-11): the folders and files that `claudeDenyRules` keeps from the program's own file tools.
// A yes to `cat` of one would be a way around those rules. For a path this is exact; in a command it finds what is written
// there, also in quotes, as `~`, `$HOME`, a relative path or with `*`. What a script works out by itself no text shows, so the
// card says that a command can reach every file of the person.

export interface Kept {
  /** Whole folders, absolute. */
  folders: readonly string[]
  /** Patterns of files, absolute. */
  files: readonly string[]
  home: string
  /** Where a path leads through links; the path itself when that can't be told. */
  real(this: void, path: string): string
}

const WILD = /[*?[]/
/** A set of letters in brackets counts as any one letter: these rules only ever refuse, so the wider reading counts. */
const letters = (text: string): string[] => [...text.replace(/\[[^\]]*\]/g, '?').toLowerCase()]
const fits = (one: string, other: string): boolean =>
  one.toLowerCase() === other.toLowerCase() ||
  (WILD.test(one) && globMatches(letters(one), letters(other))) ||
  (WILD.test(other) && globMatches(letters(other), letters(one)))

/** Whether the path is what `kept` names, or in it. Both may have wildcards; `**` at the end is everything below. */
function under(path: string, kept: string): boolean {
  const names = path.split('/')
  const keeps = kept.replace(/\/(?:\*\*)?$/, '').split('/')
  return names.length >= keeps.length && keeps.every((name, i) => fits(names[i]!, name))
}

/** `*` alone never means a file that begins with a dot. */
const isEnvName = (name: string): boolean =>
  /^\.env/i.test(name) || (/^[.?[]/.test(name) && WILD.test(name) && fits(name, '.env'))

const keptAbsolute = (path: string, kept: Kept): boolean =>
  path.split('/').some(isEnvName) ||
  [...kept.folders, ...kept.files].some((one) => under(path, one))

const wholePath = (path: string, folder: string, home: string): string =>
  posix.resolve(folder, path === '~' || path.startsWith('~/') ? home + path.slice(1) : path)

/** Whether a tool that works on files would touch something of it. */
export function keptPath(path: string, folder: string, kept: Kept): boolean {
  const whole = wholePath(path, folder, kept.home)
  return keptAbsolute(whole, kept) || keptAbsolute(kept.real(whole), kept)
}

/** More words than this in one command are looked at as they are, not followed through links. */
const MAX_FOLLOWED = 500

/** A command may go somewhere first (`cd ~ && cat …`, `git -C ~ …`), so each folder it names counts as a place to start. */
const MAX_PLACES = 50

/** The first word of the command that names something of it; null when none does. */
export function keptInCommand(command: string, folder: string, kept: Kept): string | null {
  const plain = command
    .replace(/\\\n/g, '')
    .replace(/["'\\]/g, '')
    .replace(/\$\{HOME\}|\$HOME\b/g, () => kept.home)
  const words = new Set(plain.split(/[\s;|&<>()=:,`{}]+/).filter((word) => word !== ''))
  // `-f/some/path` is an option and a path in one word.
  for (const word of [...words])
    if (/^-[^/]*\//.test(word)) words.add(word.slice(word.indexOf('/')))
  const places = [
    kept.home,
    ...[...words]
      .filter((word) => /^[/~]|\.\./.test(word))
      .slice(0, MAX_PLACES)
      .map((word) => wholePath(word, folder, kept.home)),
  ]
  let followed = 0
  for (const word of words) {
    if (!/[/.~*?[]/.test(word)) continue
    const whole = wholePath(word, folder, kept.home)
    if (keptAbsolute(whole, kept)) return word
    // `*` at the beginning is what every build script writes, and never means a name that begins with a dot.
    if (
      !/^[*?]/.test(word) &&
      places.some((place) => keptAbsolute(wholePath(word, place, kept.home), kept))
    )
      return word
    followed += 1
    if (followed <= MAX_FOLLOWED && keptAbsolute(kept.real(whole), kept)) return word
  }
  return null
}
