import { split, type Program } from '../../../domain/engine/command-check/split.ts'

// Whether a command only looks: long work lets it look at a project's settings, and refuses all else that names them (LW-2). A
// short list, not a proof: what isn't on it counts as writing.

const LOOKS = new Set(
  (
    'cat ls head tail wc stat file du tree pwd cd true test [ ' +
    'grep egrep fgrep rg diff cmp cut tr jq echo printf sort find'
  ).split(' '),
)
/** Options with which one of them writes a file or starts a program. */
const WRITES: Readonly<Record<string, RegExp>> = {
  sort: /^-[a-zA-Z]*o|^--(?:o|compress)/,
  tree: /^-[a-zA-Z]*o/,
  file: /^-[a-zA-Z]*C|^--compile/,
  rg: /^--(?:pre|hostname-bin)/,
  find: /^-(?:exec|ok|delete|fprint|fls)/,
}
const GIT_LOOKS = /^(?:status|log|diff|show|ls-files|ls-tree|rev-parse|blame)$/
/** `sed -n 1,20p` */
const PRINTS = /^[\d,$]*p$/
const NAMES_ONE = /\.(?:claude|codex|mcp)/i

function looks({ name, path, args, files }: Program): boolean {
  const nowhere = files.every(
    ({ op, name: target }) =>
      !op.includes('>') || target === '/dev/null' || (op.endsWith('&') && /^[\d-]+$/.test(target)),
  )
  if (!nowhere) return false
  if (name === null) return true
  if (path !== name && !/^\/(?:usr\/)?bin\/[^/]+$/.test(path)) return false
  if (name === 'git') {
    const at = args[0] === '-C' ? 2 : 0
    return GIT_LOOKS.test(args[at] ?? '') && !args.some((arg) => /^--(?:output|ext-diff)/.test(arg))
  }
  if (name === 'sed') {
    if (args.some((arg) => /^-(?:[a-zA-Z]*i|-in-place)/.test(arg))) return false
    // Its script can write a file, but only one it names: `s/.*//` names none.
    return (
      (args[0] === '-n' && PRINTS.test(args[1] ?? '')) || !args.some((arg) => NAMES_ONE.test(arg))
    )
  }
  return LOOKS.has(name) && !args.some((arg) => WRITES[name]?.test(arg))
}

export function onlyReads(command: string): boolean {
  const { programs, tooComplex } = split(command)
  return !tooComplex && programs.length > 0 && programs.every(looks)
}
