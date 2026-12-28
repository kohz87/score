import { redact } from '../../../redact.ts'
import { checkCommand } from '../../../domain/engine/command-check/check.ts'
import { LONG_COMMAND_MAX } from '@score/contract'

// What may stand on the list "Commands without asking" (decision 245). A command there runs with nobody looking, so only plain
// words are taken: what a shell would read in another way than a person does isn't, and then nothing can hide in it.

const PLAIN = /^[A-Za-z0-9_@+:,./=-]+(?: [A-Za-z0-9_@+:,./=-]+)*$/

const NOT_PLAIN =
  'Only a plain command can be on the list: letters, digits and simple signs, with one space between words. No quotes, no variables, no * and no joined commands.'
const WRAPPED =
  'This starts another command, which could hide what it does. Write that command itself.'
const NEVER =
  'This is never on the list. Pushing, merging, tags, releases, publishing and deleting ask you each time.'
const SECRET = 'This has to do with a secret, so it asks you each time.'
const RISKY = 'Score takes this for risky, so it asks you each time.'
const GIT =
  'Of Git, only commands that look, add or commit can be on the list, with simple options.'

/** Programs that run what they are given. */
const WRAPPERS = new Set(
  `sh bash dash zsh fish ksh csh tcsh ash busybox env sudo sudoedit doas su runuser pkexec nohup time timeout nice ionice
  chrt taskset setsid stdbuf unbuffer script expect xargs parallel exec eval command builtin source alias function coproc trap
  find fd ssh mosh scp sftp flock watch entr strace ltrace gdb chroot unshare nsenter systemd-run at batch crontab tmux screen
  xvfb-run dbus-run-session direnv dotenv dotenvx cd pushd awk gawk mawk nawk sed ed ex vi vim nvim emacs osascript open xdg-open
  cmd powershell pwsh . : if while for until case select then do { }`.split(/\s+/),
)
/** These also run a text they are given. */
const INTERPRETERS =
  /^(?:node|nodejs|deno|bun|tsx|ts-node|python[\d.]*|pypy[\d.]*|perl[\d.]*|ruby[\d.]*|php[\d.]*|lua[\d.]*|luajit|rscript|julia|npx|bunx|pnpx)$/
const INLINE =
  /^(?:-[a-z]*[cepr][a-z]*|-|--(?:eval|print|command|call|run|exec|execute|require)(?:=.*)?)$/
/** Anywhere in it, also inside a word: `npm run push-docs`. */
const NEVER_IN =
  /push|merge|publish|release|deploy|delet|destroy|purge|prune|rimraf|unlink|shred|wipe|clean/
const NEVER_WORDS = new Set(
  'tag tags retag version rm rmdir del erase trash upload np gh glab hub remove uninstall reset'.split(
    ' ',
  ),
)
const SECRET_IN =
  /secret|token|passw|credential|apikey|\.env|\.ssh|\.gnupg|\.aws|\.npmrc|\.netrc|\.pgpass|\.pem\b|\.p12\b|id_rsa|id_ed25519|printenv/
const SECRET_WORDS = new Set(['key', 'keys', 'vault', 'keychain', 'keyring', 'gpg'])
const GIT_MAY = new Set(['status', 'diff', 'log', 'show', 'add', 'commit', 'rev-parse', 'ls-files'])
const GIT_FLAGS = new Set(
  '--stat --shortstat --oneline --short --cached --staged --name-only --name-status --porcelain --all --no-edit -A -a -s -u -p'.split(
    ' ',
  ),
)

/** The words a person reads in it, small: `createTag` has `tag` in it as much as `create-tag` does. */
const readable = (command: string): string[] =>
  command
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)

/** Why a command can't be on the list, in a sentence; null: it can. */
export function listRefusal(command: string): string | null {
  if (command.length > LONG_COMMAND_MAX) return `At most ${LONG_COMMAND_MAX} characters.`
  if (!PLAIN.test(command)) return NOT_PLAIN
  const small = command.toLowerCase()
  const words = small.split(' ')
  const names = words.map((word) => word.slice(word.lastIndexOf('/') + 1))
  const program = names[0]!
  // `A=1 npm test`, `=ls` and an option in front aren't a program's name.
  if (
    words[0]!.includes('=') ||
    /^[-=]/.test(words[0]!) ||
    words.some((word) => word.startsWith('='))
  )
    return NOT_PLAIN
  if (WRAPPERS.has(program)) return WRAPPED
  const read = readable(command)
  if (NEVER_IN.test(small) || read.some((word) => NEVER_WORDS.has(word)))
    // `--version` only says it.
    if (NEVER_IN.test(small) || !/^\S+ --version$/.test(small)) return NEVER
  if (
    SECRET_IN.test(small) ||
    read.some((word) => SECRET_WORDS.has(word)) ||
    redact(command) !== command
  )
    return SECRET
  if (
    names
      .slice(1)
      .some((name) => WRAPPERS.has(name) && /^(?:[a-z]*sh|env|exec|eval|sudo|xargs)$/.test(name))
  )
    return WRAPPED
  if (read.some((word) => word === 'exec' || word === 'eval')) return WRAPPED
  const inline = words.slice(1).filter((word) => INLINE.test(word))
  if (inline.length > 0 && names.some((name) => INTERPRETERS.test(name))) return WRAPPED
  if (names.includes('git')) {
    const [does = '', ...rest] = command.split(' ').slice(1)
    if (program !== 'git' || !GIT_MAY.has(does)) return GIT
    if (rest.some((word) => word.startsWith('-') && !GIT_FLAGS.has(word))) return GIT
  }
  return checkCommand(command).kind === 'clear' ? null : RISKY
}

export interface ListEntry {
  command: string
  /** The real folder. */
  folder: string
}
/** The whole comparison: the same characters, in the same real folder. Nothing is tidied up or guessed. */
export const isListed = (entry: ListEntry, asked: ListEntry): boolean =>
  entry.command === asked.command && entry.folder === asked.folder

/** What a call may have beside its command. With anything else it isn't the command that was allowed. */
const FIELDS = new Set(['command', 'description', 'timeout', 'run_in_background'])
/** The command of a call that could be on the list; null: it couldn't. */
export function plainCall(
  tool: string,
  input: unknown,
): { command: string; beside: boolean } | null {
  if (tool !== 'Bash' || typeof input !== 'object' || input === null || Array.isArray(input))
    return null
  if (!Object.keys(input).every((name) => FIELDS.has(name))) return null
  const { command, run_in_background: beside = false } = input as Record<string, unknown>
  if (typeof command !== 'string' || typeof beside !== 'boolean') return null
  return listRefusal(command) === null ? { command, beside } : null
}
