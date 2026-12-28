import { redact } from '../../../redact.ts'
import { checkCommand } from '../../../domain/engine/command-check/check.ts'
import { LONG_COMMAND_MAX } from '@score/contract'
import {
  BUILTINS,
  handsOn,
  RIGHTS,
  STARTS_OTHERS,
} from '../../../domain/engine/command-check/plain-programs.ts'
import { AGENTS, ELSEWHERE, formOf, HARMS, KEEPERS, readInBox } from './list-forms.ts'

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
const AGENT = 'This starts another agent, which could do anything, so it asks you each time.'
const RISKY = 'Score takes this for risky, so it asks you each time.'
const GIT =
  'Of Git, only commands that look, add or commit can be on the list, with simple options.'

/** Programs that run what they are given, beside those that a plain message's button never starts. */
const WRAPPERS = new Set(
  `busybox env doas nohup time timeout nice ionice chrt taskset setsid stdbuf xargs exec command builtin alias function
  coproc trap find fd flock watch cd pushd osascript cmd chronic i386 x86_64 less more man
  . : if while for until case select then do { }`.split(/\s+/),
)
/** Any shell, by whatever name, and the loader that starts a program for it. */
const SHELL =
  /^(?:(?:ba|z|k|mk|lok|da|a|fi|c|tc|rb|o|ya|nu|pw|el|xon)?sh[\d.]*|ld(?:-linux.*|-musl.*|\.so.*))$/
/** `/dev/sda`, `--file=/proc/1/environ`, `../../dev/x`, but not `src/dev/x`. */
const DEVICES = /(?:^|[=:,@]|\.\.|^-.*)\/(?:dev|proc|sys)(?:\/|$)/
const ELSEWHERE_ASKS =
  'This reaches other computers, brings in what others wrote or changes a database, so it asks you each time.'
const DEVICE =
  'This reaches a device or what other programs keep in memory, so it asks you each time.'
const onlyThese = (program: string, only: string) =>
  `Of ${program}, only this can be on the list: ${only}.`
/** Anywhere in it, also inside a word: `npm run push-docs`. */
const NEVER_IN =
  /push|merge|publish|release|deploy|delet|destroy|purge|prune|rimraf|unlink|shred|wipe|clean|nuke/
const NEVER_WORDS = new Set(
  'tag tags retag version rm rmdir del erase trash upload np gh glab hub remove uninstall unpub reset drop dropdb ship live'.split(
    ' ',
  ),
)
const SECRET_IN =
  /secret|token|passw|credential|apikey|\.env|\.ssh|\.gnupg|\.aws|\.npmrc|\.netrc|\.pgpass|\.pem\b|\.p12\b|id_rsa|id_ed25519|printenv|auth\.json|\.envrc|git-credentials|docker\/config|dockerconfig|\.kube|kubeconfig|id_[a-z]|\.pypirc|\.pfx|\.jks|\.keystore|\.key\b|\.crt\b|\.git\/config|hosts\.yml|\.(?:hermes|codex|score|claude|config|docker)\/|\.htpasswd|shadow\b|service[-_.]?account|google-services|\.(?:my|mylogin)\.cnf|\.boto\b|\.s3cfg|\.dockercfg|tfstate|tfvars|_history\b|cookies|wp-config|wallet|\.(?:asc|gpg|kdbx|keytab|ppk)\b|database\.yml|\/run\/user/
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

/** Why a command can't be on the list, in a sentence; null: it can. `inBox`: it runs only in the box of an app (decision 252). */
export function listRefusal(asked: string, inBox = false): string | null {
  if (asked.length > LONG_COMMAND_MAX) return `At most ${LONG_COMMAND_MAX} characters.`
  if (!PLAIN.test(asked)) return NOT_PLAIN
  const command = inBox ? readInBox(asked) : asked
  const small = command.toLowerCase()
  const words = small.split(' ')
  const names = words.map((word) => word.slice(word.lastIndexOf('/') + 1))
  const program = names[0]!.replace(/\.(?:exe|cmd|bat)$/, '')
  // `A=1 npm test`, `=ls` and an option in front aren't a program's name.
  if (
    words[0]!.includes('=') ||
    /^[-=]/.test(words[0]!) ||
    words.some((word) => word.startsWith('='))
  )
    return NOT_PLAIN
  const form = formOf(program, inBox)
  if (AGENTS.has(program)) return AGENT
  if (KEEPERS.has(program)) return SECRET
  const others = (name: string) => WRAPPERS.has(name) || RIGHTS.has(name) || SHELL.test(name)
  if (others(program) || BUILTINS.has(program)) return WRAPPED
  if (!form && STARTS_OTHERS.has(program) && !ELSEWHERE.has(program) && !HARMS.has(program))
    return WRAPPED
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
  if (words.some((word) => DEVICES.test(word.replace(/\/(?:\.?\/)+/g, '/')))) return DEVICE
  if (names.slice(1).some((name) => RIGHTS.has(name) || SHELL.test(name) || name === 'xargs'))
    return WRAPPED
  if (read.some((word) => /^(?:exec|eval|env)$/.test(word))) return WRAPPED
  if (!form && ELSEWHERE.has(program)) return ELSEWHERE_ASKS
  if (HARMS.has(program)) return RISKY
  if (names.includes('git')) {
    const [does = '', ...rest] = command.split(' ').slice(1)
    if (program !== 'git' || !GIT_MAY.has(does)) return GIT
    if (rest.some((word) => word.startsWith('-') && !GIT_FLAGS.has(word))) return GIT
  } else if (form && !form.takes(words.slice(1))) return onlyThese(program, form.only)
  else if (!form && handsOn(program, words.slice(1))) return WRAPPED
  return checkCommand(command).kind === 'clear' ? null : RISKY
}

/** Whether Score knows what this program does. A file of the folder it doesn't, whatever its name says. */
export function programKnown(command: string, inBox = false): boolean {
  const [first = ''] = command.split(' ')
  return (
    first === 'git' || /^\.\/(?:gradlew|mvnw)$/.test(first) || formOf(first, inBox) !== undefined
  )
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
