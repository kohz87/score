import { posix } from 'node:path'
import type { CommandCheck } from '../../../domain/engine/command-check/types.ts'
import { isInside } from '../../../workspace/policy.ts'
import { wholePath } from './protected.ts'
import type { Asking } from './question-types.ts'

// Whether a command runs files of the agent's own folder (RT.CC-11). The agent changes those without asking, so a yes for the
// whole job would be a yes to anything, and a single yes counts only for the file as it was. A small list of programs, not a
// proof: one it doesn't know is taken for a program of the computer.

export type Runs =
  | { files: 'none' }
  /** Exactly one, and Score has read it. */
  | { files: 'one'; path: string; content: string }
  /** Several, or nobody can say which. */
  | { files: 'some' }

const SHELLS = /^(?:ba|z|da|k|fi)?sh$/
/** They run the file they are given. */
const RUNNERS =
  /^(?:python[\d.]*|pypy\d?|node|nodejs|tsx|ts-node|ruby|perl|php|lua|Rscript|osascript)$/
/** They run what a file of the folder says: `package.json`, a `Makefile`, tests, plug-ins. */
const BUILDERS = new RegExp(
  `^(?:${[
    'npm|npx|pnpm|pnpx|yarn|corepack|bunx?|deno|gulp|grunt|turbo|nx|lerna|husky',
    'g?make|cmake|ctest|ninja|meson|just|task|rake|bundle|gradlew?|mvnw?|ant|sbt|cargo|go|dotnet|swift|zig',
    'tox|nox|pytest|jest|vitest|mocha|ava|playwright|cypress|tsc|eslint|prettier|vite|webpack|rollup|esbuild',
    'docker|docker-compose|podman|composer|pip[\\d.]*|uvx?|poetry|hatch|pre-commit',
  ].join('|')})$`,
)
/** Git runs a project's hooks with these. */
const GIT_HOOKS =
  /^(?:commit|push|merge|rebase|pull|am|checkout|switch|cherry-pick|revert|clone|worktree)$/
/** What stands before the program that runs. */
const BEFORE =
  /^(?:then|do|else|if|elif|while|until|!|\{|\(|time|nohup|exec|command|env|sudo|doas|timeout|nice|ionice|stdbuf|setsid|xargs|parallel|watch|entr)$/
/** Options whose value is a file or a module that is run. */
const LOADS_FILE =
  /^(?:-m|-r|--(?:require|import|loader|experimental-loader|init-file|rcfile|env-file|test|watch))/
/** Code on the command line that may load more. */
const LOADS = /require|import|source|exec|open|load|include|spawn|system|read|\.\.?\//i

/** The option after which each takes its code from the command line. The others name a file somewhere. */
const inline = (program: string): RegExp =>
  program.startsWith('py')
    ? /^-[a-zA-Z]*c$/
    : /^(?:node|nodejs|tsx|ts-node)$/.test(program)
      ? /^(?:-p?e|-p|--(?:eval|print)(?:=.*)?)$/
      : program === 'perl'
        ? /^-[a-zA-Z0-9]*[eE]$/
        : /^-[a-z]*e$/
/** No path has this name. */
const SOME = '\0some'

const wordsOf = (part: string): string[] =>
  (part.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? []).map((word) => word.replace(/["']/g, ''))

/** The file one simple command runs; `some`: files nobody can name; null: none. */
function scriptOf(part: string, folder: string, home: string): string | null {
  const words = wordsOf(part)
  while (/^[A-Za-z_]\w*=/.test(words[0] ?? '')) words.shift()
  const [first, ...args] = words
  if (first === undefined) return null
  const isOwn = (word: string) =>
    word.includes('/') && isInside(folder, wholePath(word, folder, home))
  // The command check names the program behind these as a part of its own, but without the `./` before it.
  const behind = BEFORE.test(first)
    ? args
    : first === 'find'
      ? args.slice(args.findIndex((arg) => /^-(?:exec|ok)/.test(arg)) + 1 || args.length)
      : []
  const own = behind.find(isOwn)
  if (own !== undefined) return own
  if (isOwn(first)) return first
  const program = posix.basename(first)
  if (program === 'source' || program === '.') return args[0] ?? null
  if (BUILDERS.test(program)) return SOME
  if (program === 'git') return args.some((arg) => GIT_HOOKS.test(arg)) ? SOME : null
  const shell = SHELLS.test(program)
  if (!shell && !RUNNERS.test(program)) return null
  // What comes in through `<` or a pipe is run as well.
  if (args.length === 0 || args.some((arg) => arg === '-' || arg === '-s' || arg.includes('<')))
    return SOME
  for (const [i, arg] of args.entries()) {
    if (!/^[-+]/.test(arg)) return arg
    if (LOADS_FILE.test(arg)) return SOME
    // The commands after `sh -c` are parts of their own.
    if (shell && /^-[a-z]*c$/.test(arg)) return null
    if (!shell && inline(program).test(arg))
      return LOADS.test(args.slice(i).join(' ')) ? SOME : null
  }
  return null
}
const GOES = /(?:^|[\s;&|(])(?:cd|pushd|popd)(?:\s|$)/

/** `check`: what the command check says of it. */
export function filesItRuns(check: CommandCheck, { folder, kept, contentOf }: Asking): Runs {
  // Where the reading stopped, a part may be missing.
  if (check.kind === 'blocked' || (check.kind === 'match' && check.partial))
    return { files: 'some' }
  const scripts = check.parts.flatMap((part) => scriptOf(part, folder, kept.home) ?? [])
  if (scripts.length === 0) return { files: 'none' }
  if (scripts.includes(SOME) || check.parts.some((part) => GOES.test(part)))
    return { files: 'some' }
  if (scripts.some((script) => /[$*?[{`]/.test(script))) return { files: 'some' }
  const paths = [...new Set(scripts.map((script) => wholePath(script, folder, kept.home)))]
  const [path] = paths
  const own = (one: string) => isInside(folder, one) || isInside(folder, kept.real(one))
  // Elsewhere the agent has to ask before it changes one.
  if (!paths.some(own)) return { files: 'none' }
  const content = paths.length === 1 ? contentOf(path!) : null
  return content === null ? { files: 'some' } : { files: 'one', path: kept.real(path!), content }
}
