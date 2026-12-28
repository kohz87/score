import type { Simple } from '../domain/engine/command-check/split.ts'
import type { Word } from '../domain/engine/command-check/words.ts'
import {
  gitWords,
  INTERPRETER,
  onlyReads,
  startsNothing,
  takesAnything,
} from '../domain/engine/command-check/plain-programs.ts'

// Files in a command (RT.U5-2, 5). What a command writes, fetches or makes executable and then starts isn't in its text; and
// what it writes where others start things by themselves is started later, when nobody looks.

/** `a//b/./c/../d` is `a/b/d`. */
function plainPath(path: string): string {
  const out: string[] = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    // Nobody knows here what is above `~`.
    if (part === '..' && out.length > 0 && !/^(?:\.\.$|[~$])/.test(out.at(-1)!)) out.pop()
    else if (part !== '..' || !path.startsWith('/')) out.push(part)
  }
  return (path.startsWith('/') ? '/' : '') + out.join('/')
}
/** The paths a word may hold: itself, and what stands after `--output=`, `-o`, `dd of=` or `host:`. */
const pathsIn = (word: string): string[] =>
  [word, ...word.split(/[=:,]/), word.replace(/^-+[A-Za-z]*(?=[./~$])/, '')]
    .filter((path) => path !== '' && !/^-/.test(path))
    .map(plainPath)

/** Dot files that nothing starts. Any other may be read by a shell, by git or by an editor at its next start. */
const HARMLESS =
  /^\.(?:\.+|gitignore|dockerignore|editorconfig|env(?:\..+)?|cache|next|venv|keep|gitkeep)?$/
const STARTED =
  /^\/(?:etc|usr|bin|sbin|lib\w*|boot|opt|root|sys|run|Library|System|var\/(?!tmp\/|log\/))(?:\/|$)|(?:^|\/)(?:s?bin|cron[\w.]*|crontabs|systemd|autostart|init\.d|hooks|LaunchAgents|LaunchDaemons|authorized_keys|sitecustomize\.py|usercustomize\.py|[^/]+\.pth)(?:\/|$)/i
/** Above the home, or up to the folders of the system. */
const ABOVE = /^[~$][^/]*\/\.\.(?:\/|$)|^(?:\.\.\/)+(?:etc|usr)(?:\/|$)/
/** A file or folder from which others start things by themselves. */
export const isStarted = (word: string): boolean =>
  pathsIn(word).some(
    (path) =>
      STARTED.test(path) || ABOVE.test(path) || path.split('/').some((part) => part.startsWith('.') && !HARMLESS.test(part)), // prettier-ignore
  )
/** The home itself, the place of all homes, or the root: whoever puts files there may put a start-up file there. */
const HOME = /^(?:\/|~[\w+-]*|\$HOME|\$\{HOME\}|(?:\/var)?\/(?:home|Users)(?:\/[^/]+)?|\/root)$/
export const isHome = (word: string): boolean => pathsIn(word).some((path) => HOME.test(path))
/** `../..`: who wrote it knows where that is, and the text doesn't say. */
export const climbs = (word: string): boolean =>
  pathsIn(word).some((path) => /^\.\.(?:\/\.\.)*$/.test(path))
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

const extracts = (args: readonly string[]) =>
  args.some((arg, at) => /^-[A-Za-z]*x|^--(?:ex|get)/.test(arg) || (at === 0 && /^[A-Za-z]*x/.test(arg))) // prettier-ignore

const COPIES = /^(?:cp|mv|ln|install|rsync|dd|patch|wget|unzip|7z[ar]?|unrar|unar|ar|cabextract|aria2c|gh|rclone|svn|hg)$/ // prettier-ignore
/** What git does with these stands in the project already. */
const GIT_LOOKS = /^(?:add|commit|diff|log|show|status|blame|rm|push|grep)$/
/** It puts files into a folder: their names, or at least that of the folder, may not stand in the text. */
export function unpacks(name: string, args: readonly string[]): boolean {
  if (name === 'tar' || name === 'bsdtar') return extracts(args)
  if (name === 'curl') return args.some((arg) => WRITES_CURL.test(arg))
  if (name === 'git') return !/^(?:branch|tag|remote|config|describe|rev-\w+|ls-\w+)?$/.test(gitWords(args)[0] ?? '') && !GIT_LOOKS.test(gitWords(args)[0] ?? '') // prettier-ignore
  return COPIES.test(name)
}
const WRITES_CURL = /^-[A-Za-z]*[oOJ]|^--(?:o|remote)/
/** The files of `git diff --output=x`; git also knows the option cut short, and with its file as the next word. */
const gitOutputs = (args: readonly string[]): string[] =>
  args.flatMap((arg, at) => {
    const option = /^--ou(?!tput-i)[\w-]*(?:=([\s\S]*))?$/.exec(arg)
    return option ? [option[1] ?? args[at + 1] ?? ''] : []
  })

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
      return args.some((arg) => WRITES_CURL.test(arg)) ? [...found, null] : found
    case 'git':
      found.push(...gitOutputs(args).map(nameOf))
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
      return extracts(args) ? [...found, null] : found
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
  if (name === 'git' && GIT_LOOKS.test(gitWords(words)[0] ?? ''))
    return gitOutputs(words).some((file) => isStarted(file) || isHome(file) || isDevice(file))
  if (name === 'find') return false
  if (words.some(isStarted)) return true
  if (unpacks(name, words)) return words.some((word) => isHome(word) || climbs(word))
  // `7z`, `stow`, `npm --prefix`: any program that isn't known may put files there.
  return !takesAnything(name) && !startsNothing(name) && words.some(isHome)
}
