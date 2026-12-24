import type { Simple } from '../domain/engine/command-check/split.ts'
import type { Word } from '../domain/engine/command-check/words.ts'
import { INTERPRETER, onlyReads, startsNothing } from './plain-programs.ts'

// Files in a command (RT.U5-2, 5). What a command writes, fetches or makes executable and then starts isn't in its text; and
// what it writes where others start things by themselves is started later, when nobody looks.

/** `a//b/./c/../d` is `a/b/d`. */
function plainPath(path: string): string {
  const out: string[] = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..' && out.length > 0 && out.at(-1) !== '..') out.pop()
    else if (part !== '..' || !path.startsWith('/')) out.push(part)
  }
  return (path.startsWith('/') ? '/' : '') + out.join('/')
}
/** The paths a word may hold: itself, and what stands after `--output=`, `-o`, `dd of=` or `host:`. */
const pathsIn = (word: string): string[] =>
  [word, ...word.split(/[=:,]/), word.replace(/^-+[A-Za-z]*(?=[./~])/, '')]
    .filter((path) => path !== '' && !/^-/.test(path))
    .map(plainPath)

/** Dot files that nothing starts. Any other may be read by a shell, by git or by an editor at its next start. */
const HARMLESS =
  /^\.(?:\.+|gitignore|dockerignore|editorconfig|env(?:\..+)?|cache|next|keep|gitkeep)?$/
const STARTED =
  /^\/(?:etc|usr|bin|sbin|lib\w*|boot|opt|root|sys|run|Library|System|var\/(?!tmp\/|log\/))(?:\/|$)|(?:^|\/)(?:s?bin|cron[\w.]*|crontabs|systemd|autostart|init\.d|hooks|LaunchAgents|LaunchDaemons|authorized_keys|sitecustomize\.py|usercustomize\.py|[^/]+\.pth)(?:\/|$)/i
/** A file or folder from which others start things by themselves. */
export const isStarted = (word: string): boolean =>
  pathsIn(word).some(
    (path) =>
      STARTED.test(path) || path.split('/').some((part) => part.startsWith('.') && !HARMLESS.test(part)), // prettier-ignore
  )
/** What it is given over a pipe, or its own memory: a text that nobody sees. */
export const isDevice = (word: string): boolean =>
  pathsIn(word).some(
    (path) =>
      path !== '/dev/null' &&
      /^(?:\/|(?:\.\.\/)+)(?:dev|proc)(?:\/|$)|(?:^|\/)(?:proc|dev\/(?:stdin|fd|tcp|udp)|self\/fd|fd\/\d+)(?:\/|$)/i.test(path), // prettier-ignore
  )

/** Files that nobody starts, by their names. */
const NOTES = /^(?!cmakelists\.txt$|requirements).*\.(?:log|txt|out|md)$/i
const nameOf = (word: string) => plainPath(word).split('/').at(-1)!.toLowerCase()

/** What it writes, by the names of the files; `null`: files that the text doesn't name. */
export function writes({ targets, program, tokens }: Simple, name: string | null) {
  const found: (string | null)[] = targets.flatMap(({ op, word }) => {
    if (!op.includes('>') || word.value === '/dev/null') return []
    // `2>&1`.
    if (op === '>&' && /^(?:\d+|-)$/.test(word.value)) return []
    return [nameOf(word.value)]
  })
  const args = tokens.slice(program + 1).map(({ value }) => value)
  const names = args.filter((arg) => !arg.startsWith('-')).map(nameOf)
  switch (name) {
    case 'cp':
    case 'mv':
    case 'ln':
    case 'install':
    case 'tee':
    case 'truncate':
    case 'gunzip':
      return [...found, ...names]
    case 'chmod':
      return args.some((arg) => /^[ugoa]*[+=][rwst]*x|^[0-7]*[1357][0-7]*$|,[ugoa]*[+=][rwst]*x/.test(arg)) // prettier-ignore
        ? [...found, ...names]
        : found
    case 'curl':
      return args.some((arg) => /^-[A-Za-z]*[oOJ]|^--(?:o|remote)/.test(arg))
        ? [...found, null]
        : found
    case 'git':
      return args.some((arg) => /^(?:clone|pull|fetch|submodule|apply|am)$/.test(arg))
        ? [...found, null]
        : found
    case 'wget':
    case 'dd':
    case 'patch':
    case 'rsync':
    case 'unzip':
      return [...found, null]
    case 'tar':
      return args.some((arg, at) => /^-[A-Za-z]*x|^--(?:ex|get)/.test(arg) || (at === 0 && /^[A-Za-z]*x/.test(arg))) // prettier-ignore
        ? [...found, null]
        : found
  }
  return found
}

/** It is handed the name of this file, and may write it: `gcc a.c -o run`, `sort -orun a`. */
const names = ({ tokens, program }: Simple, name: string | null, file: string): boolean =>
  name !== null &&
  !onlyReads(name) &&
  !/^(?:rm|cd|mkdir)$/.test(name) &&
  tokens
    .slice(program + (INTERPRETER.test(name) ? 2 : 1))
    .some(
      ({ value }) =>
        nameOf(value) === file ||
        (/^-/.test(value) &&
          pathsIn(value.replace(/^-[A-Za-z]/, '')).some((path) => nameOf(path) === file)),
    )

/** Whether one of them may start, or read as a part of itself, what another one wrote. The order says little: there are loops. */
export function runsWhatItWrote(
  commands: readonly { command: Simple; name: string | null; isFile: boolean }[],
): boolean {
  const written = commands.map(({ command, name }) => writes(command, name))
  return commands.some(({ command, name, isFile }, at) => {
    if (name === null) return false
    const words = command.tokens.slice(command.program).map(({ value }) => nameOf(value))
    const inert = !isFile && startsNothing(name)
    const script = isFile ? words[0] : INTERPRETER.test(name) ? words[1] : undefined
    if (script && commands.some((one, by) => by !== at && names(one.command, one.name, script)))
      return true
    return written.some((files, by) =>
      files.some((file) =>
        file !== null && (inert || NOTES.test(file))
          ? by !== at && (inert ? words[0] === file : words.includes(file))
          : !inert && by !== at,
      ),
    )
  })
}

/** Where a word of this command could lead to a file that is written. */
export const touchesStarted = (name: string | null, args: readonly Word[]): boolean => {
  if (name === null || onlyReads(name) || name === 'rm' || name === 'rmdir') return false
  const words = args.map(({ value }) => value)
  // What it does to these files stands in the project already.
  if (name === 'git' && /^(?:add|commit|diff|log|show|status|blame|rm|push|grep)$/.test(words[0] ?? '')) return false // prettier-ignore
  if (name === 'find') return false
  return words.some(isStarted)
}
