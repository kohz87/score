import { plainCommands, type PlainCommand, type PlainWord } from './plain-words.ts'

// Whether a command only looks: long work lets it look at a project's settings, and refuses all else that names them (LW-2). A
// short list, not a proof: what isn't on it counts as writing. A coding agent's notes go by it too: what only reads files fetched nothing
// (`memory/unseen.ts`). Whatever the shell would work out counts as writing, but for the value of a name (`plain-words.ts`).

const LOOKS = new Set(
  (
    'cat ls head tail wc stat file du tree pwd cd true ' +
    'grep egrep fgrep rg diff cmp cut tr jq echo sort find'
  ).split(' '),
)
/** Options with which one of them writes a file or starts a program, also shortened. */
const WRITES: Readonly<Record<string, RegExp>> = {
  sort: /^-[a-zA-Z]*o|^--(?:o|co)/,
  // With `-R` it writes a page into each folder.
  tree: /^-[a-zA-Z]*[oR]|^--o/,
  file: /^-[a-zA-Z]*C|^--co/,
  rg: /^--(?:pre|hostname-bin)/,
  find: /^-(?:exec|ok|delete|fprint|fls)/,
  git: /^--(?:out|ext|textc)/,
}
const GIT_LOOKS = /^(?:status|log|diff|show|ls-files|ls-tree|rev-parse|blame)$/
/** Of all variables only the language, which starts nothing: `GIT_EXTERNAL_DIFF=… git diff` does. */
const LANGUAGE = /^(?:LANG|LC_[A-Z]+)=(?:[A-Za-z][\w.-]*)?$/
/** Bash opens a connection for a name below these. */
const CONNECTS = /^\/dev\/(?:tcp|udp)(?:\/|$)/
/** `%n` sets the variable that is named: `PATH`, say. */
const COUNTS = /%[^%a-zA-Z]*[hlLjztq]*n/

/** What stands between the signs of `/…/`. A list in brackets that holds the sign itself is read in two ways, so it is none. */
const between = (sign: string) =>
  String.raw`(?:[^${sign}\\\n[]|\\[^\n]|\[\^?\]?[^\]${sign}\\\n]*\])*`
const PLACE = String.raw`(?:\d+|\$|/${between('/')}/)`
const REPLACE = ['/', '|', '#', ',']
  .map(
    (sign) =>
      `s[${sign}]${between(sign)}[${sign}]${String.raw`(?:[^${sign}\\\n]|\\[^\n])*`}[${sign}][gpiI\\d]*`,
  )
  .join('|')
/** One command of sed: `10,20p`, `/a/d`, `$p`, `s/a/b/g`. Others write a file or start a program. */
const SED_STEP = new RegExp(
  String.raw`[ \t]*(?:${PLACE}(?:,${PLACE})?[ \t]*)?(?:[pdqn]|${REPLACE})[ \t]*(?:[;\n]|$)`,
  'y',
)

function sedReads(script: string): boolean {
  let at = 0
  do {
    SED_STEP.lastIndex = at
    const step = SED_STEP.exec(script)
    if (!step) return false
    at += step[0].length
  } while (at < script.length)
  return true
}

function goesNowhere({ op, target: { value } }: PlainCommand['files'][number]): boolean {
  if (op.startsWith('<<')) return true
  if (op.endsWith('&') && /^(?:\d+|-)$/.test(value)) return true
  return op.includes('>') ? value === '/dev/null' : !CONNECTS.test(value)
}

/** Where an option can write, a name must not hide one: not as several words, and not behind a dash. */
const hidesOption = ({ value, named, loose }: PlainWord) =>
  loose || (named && value.startsWith('-'))

function looks({ words, files }: PlainCommand): boolean {
  if (!files.every(goesNowhere)) return false
  const start = words.findIndex(({ raw }) => !LANGUAGE.test(raw))
  if (start < 0) return true
  const [program, ...rest] = words.slice(start)
  if (!program || program.named) return false
  const name = program.value.replace(/^\/(?:usr\/)?bin\//, '')
  const args = rest.map(({ value }) => value)
  // Both run the `$(…)` in the subscript of a name after `-v`.
  if (name === 'test' || name === '[')
    return !rest.some(({ value, named }) => named || /^-[vR]$/.test(value))
  if (name === 'printf')
    return !rest[0]?.named && !args[0]?.startsWith('-') && !args.some((arg) => COUNTS.test(arg))
  if (name === 'sed') {
    const at = args.findIndex((arg) => !/^-[nEr]+$/.test(arg))
    const script = rest[at]
    if (!script || script.named || !sedReads(script.value)) return false
    return !rest.slice(at + 1).some((word) => word.value.startsWith('-') || hidesOption(word))
  }
  const writes = WRITES[name]
  if (writes && rest.some((word) => writes.test(word.value) || hidesOption(word))) return false
  if (name === 'git') return GIT_LOOKS.test(args[args[0] === '-C' ? 2 : 0] ?? '')
  return LOOKS.has(name)
}

export function onlyReads(command: string): boolean {
  const commands = plainCommands(command)
  return commands !== null && commands.length > 0 && commands.every(looks)
}
