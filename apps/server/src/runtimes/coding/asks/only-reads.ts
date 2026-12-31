import { split, type Program } from '../../../domain/engine/command-check/split.ts'

// Whether a command only looks: long work lets it look at a project's settings, and refuses all else that names them (LW-2). A
// short list, not a proof: what isn't on it counts as writing. A coding agent's notes go by it too: what only reads files fetched nothing
// (`memory/unseen.ts`). Judged are the words as the shell reads them, for `/dev/t""cp` is `/dev/tcp`.

const LOOKS = new Set(
  (
    'cat ls head tail wc stat file du tree pwd cd true test [ ' +
    'grep egrep fgrep rg diff cmp cut tr jq echo printf sort find'
  ).split(' '),
)
/** Options with which one of them writes a file or starts a program, also shortened. */
const WRITES: Readonly<Record<string, RegExp>> = {
  sort: /^-[a-zA-Z]*o|^--(?:o|co)/,
  tree: /^-[a-zA-Z]*o/,
  file: /^-[a-zA-Z]*C|^--co/,
  rg: /^--(?:pre|hostname-bin)/,
  find: /^-(?:exec|ok|delete|fprint|fls)/,
  git: /^--(?:out|ext|textc)/,
}
const GIT_LOOKS = /^(?:status|log|diff|show|ls-files|ls-tree|rev-parse|blame)$/
/** `sed -n 1,20p`, and `s/a/b/g`: other scripts can write a file or start a program. */
const PRINTS = /^[\d,$]*p$/
const REPLACES = /^s([/|#,])(?:(?!\1)[^\\\n]|\\.)*\1(?:(?!\1)[^\\\n]|\\.)*\1[gpI\d]*$/
/** Bash opens a connection for a name below these. */
const CONNECTS = /^\/dev\/(?:tcp|udp)(?:\/|$)/
/** A name or an option that only the shell knows once it runs. */
const UNREADABLE = /[$`{*?[]/
/** Several words in one, which may be options: `{-exec,nc}`, `$(echo -exec nc)`. */
const SPLITS = /\$\(|`|\{[^}]*(?:,|\.\.)/
/** Arithmetic, and what a variable holds taken apart: a `$(…)` in the text of a variable is run there. */
const COMPUTES = /\$\(\(|\$\[|\$\{(?!\w+\})/

function goesNowhere({ op, name: target }: Program['files'][number]): boolean {
  if (op.startsWith('<<')) return true
  if (op.endsWith('&') && /^[\d-]+$/.test(target)) return true
  if (op.includes('>')) return target === '/dev/null'
  return !UNREADABLE.test(target) && !CONNECTS.test(target)
}

function looks({ name, path, args, before, files }: Program): boolean {
  // `GIT_EXTERNAL_DIFF=… git diff` starts a program, and a variable that was set can be the text that `(( … ))` runs.
  if (before.length > 0 || !files.every(goesNowhere)) return false
  if (args.some((arg) => COMPUTES.test(arg))) return false
  if (name === null) return true
  if (path !== name && !/^\/(?:usr\/)?bin\/[^/]+$/.test(path)) return false
  // Both run the `$(…)` in the subscript of a name after `-v`.
  if (name === 'test' || name === '[') return !args.some((arg) => /^-[vR]$|[$`{]/.test(arg))
  if (name === 'printf') return !/^-v|^[$`{*?[]/.test(args[0] ?? '')
  const writes = WRITES[name]
  if (writes && args.some((arg) => writes.test(arg) || SPLITS.test(arg))) return false
  if (name === 'git') return GIT_LOOKS.test(args[args[0] === '-C' ? 2 : 0] ?? '')
  if (name === 'sed') {
    const at = args.findIndex((arg) => !/^-[nEr]$/.test(arg))
    const script = args[at] ?? ''
    return (
      (REPLACES.test(script) || (args[0] === '-n' && PRINTS.test(script))) &&
      !args.slice(at + 1).some((arg) => arg.startsWith('-') || SPLITS.test(arg))
    )
  }
  return LOOKS.has(name)
}

export function onlyReads(command: string): boolean {
  const { programs, tooComplex, broken } = split(command)
  return !tooComplex && !broken && programs.length > 0 && programs.every(looks)
}
