import { kindsOfWords, wordsOf, type Kind } from './words.ts'

// The work of a project: tests, builds, scripts, installs. Such a program is `code`: it may do anything its sandbox lets it. A
// name that says a deed keeps its kind (`npm run deploy`, `make publish`); what a script is given is none of its name.

type Args = readonly string[]
/** `network`: whether what a script is called can come true. */
export interface Where {
  inside: boolean
  network: boolean
}
type Judge = (name: string, args: Args, where: Where) => Kind[]

const set = (words: string): ReadonlySet<string> => new Set(words.split(/\s+/))
const PACKAGES = set(
  'npm pnpm yarn bun cargo twine gem poetry uv pdm pipenv pip pip3 composer deno',
)
const RUNNERS = set('make gmake just task rake gradle gradlew mvn mvnw ant nx turbo invoke')
const INTERPRETERS =
  /^(?:python|pypy|ruby|php|lua|node|nodejs|perl)[\d.]*$|^(?:tsx|ts-node|java|rscript|julia|bash|sh|zsh|ksh|dash|source|\.)$/
const TOOLS = set(
  `pytest tox nox ruff mypy pyright black isort flake8 pylint eslint prettier tsc vite vitest jest mocha playwright cypress webpack
   rollup esbuild biome stylelint oxlint cmake ninja meson gcc g++ cc c++ clang clang++ rustc go gofmt javac dotnet swift swiftc
   hugo jekyll mkdocs sphinx-build shellcheck shfmt pre-commit coverage unittest rspec phpunit bundle ld ar as configure`,
)
const NPX = set('npx bunx uvx pipx')
/** What stands before the name of a script and takes a word: `pnpm --filter web test`. */
const TAKES = /^(?:--filter|-F|--workspace|-w|-C|--dir|--cwd|--prefix|--directory|--project|--manifest-path|-p|--package)$/ // prettier-ignore
const LISTS = set('ls list ll view info show why outdated root bin prefix whoami help explain search licenses tree metadata freeze') // prettier-ignore
const WORKS = set(
  `install i ci add uninstall remove rm un update upgrade up dedupe prune rebuild link unlink init create test t tst start build
   check clippy fmt clean doc bench fix lint typecheck format sync lock venv new pack version import patch store fetch vendor
   require dump-autoload audit config cache env setup compile pip cov`,
)
const OWNERS = set('access owner deprecate undeprecate team org dist-tag star')

const words = (args: Args): string[] =>
  args.filter((arg, at) => !arg.startsWith('-') && !TAKES.test(args[at - 1] ?? ''))

/** The deeds in the name of a script or a target. Buying and money are only words there, so it is asked about. */
function deedsOf(name: string): Kind[] {
  const said = wordsOf(name)
  if (/^(?:tests?|spec|check|lint|e2e|build|clean|dry|dev|watch|mock|fake)$/.test(said[0] ?? '')) return [] // prettier-ignore
  const kinds = kindsOfWords(said)
  return [
    ...kinds.filter((kind) => kind === 'send' || kind === 'publish' || kind === 'delete'),
    ...(kinds.some((kind) => kind === 'buy' || kind === 'money') ? (['unknown'] as const) : []),
  ]
}
const script = (name: string): Kind[] => ['code', ...deedsOf(name)]
/** A file of the folder. Without a network its name can't come true. */
export const kindsOfFile = (path: string, { network }: Where): Kind[] =>
  network ? script(path.replace(/^.*\//, '').replace(/\.\w+$/, '')) : ['code']

function kindsOfPackages(name: string, args: Args, where: Where, judge: Judge): Kind[] {
  const said = words(args)
  const [does, what] = said
  if (does === undefined) return ['code']
  const first = said.slice(0, 3)
  if (first.includes('unpublish') || does === 'yank') return ['publish', 'delete']
  if (
    first.includes('publish') ||
    (name === 'twine' && does === 'upload') ||
    (name === 'gem' && does === 'push')
  )
    // prettier-ignore
    return ['publish']
  if (name === 'npm' || name === 'yarn' || name === 'pnpm' || name === 'cargo' || name === 'gem') {
    if (OWNERS.has(does)) return ['publish']
    if (/^(?:login|logout|adduser|token|profile)$/.test(does))
      return ['unknown', ...kindsOfWords(said.slice(1, 3)).filter((kind) => kind === 'money')]
  }
  if (LISTS.has(does)) return ['read']
  const rest = args.slice(args.indexOf(does) + 1).filter((arg, at) => !(at === 0 && arg === '--'))
  if (/^(?:exec|dlx|x)$/.test(does) || (does === 'run' && /^(?:uv|poetry|pdm|pipenv)$/.test(name)))
    return started(rest, where, judge)
  if (does === 'run' && (name === 'cargo' || name === 'deno')) return ['code']
  if (/^(?:run|run-script|rum)$/.test(does)) return what === undefined ? ['read'] : script(what)
  return WORKS.has(does) ? ['code'] : script(does)
}

/** A program that is fetched when it isn't there: known ones by their name, any other can be anything. */
function started(args: Args, where: Where, judge: Judge): Kind[] {
  const at = args.findIndex((arg) => !arg.startsWith('-'))
  if (at < 0) return ['unknown']
  const name = args[at]!.replace(/^(?=.)(@[^/]+\/)?([^@]+)@.*$/, '$1$2')
  return judge(/^(?:rimraf|del-cli)$/.test(name) ? 'rm' : name, args.slice(at + 1), where)
}

/** Null: it is no such program. */
export function kindsOfProject(
  name: string,
  args: Args,
  where: Where,
  judge: Judge,
): Kind[] | null {
  if (NPX.has(name)) return started(args[0] === 'run' ? args.slice(1) : args, where, judge)
  if (PACKAGES.has(name)) return kindsOfPackages(name, args, where, judge)
  if (RUNNERS.has(name)) {
    const targets = args.filter((arg, at) => !/^-|=/.test(arg) && !/^-[CfjI]$/.test(args[at - 1] ?? '')) // prettier-ignore
    return ['code', ...targets.flatMap(deedsOf)]
  }
  if (TOOLS.has(name)) return ['code']
  if (!INTERPRETERS.test(name)) return null
  // Only switches on what is installed there.
  if (/^(?:source|\.)$/.test(name) && /(?:^|\/)bin\/activate$/.test(args[0] ?? '')) return ['draft']
  const module = args.indexOf('-m')
  if (module >= 0 && /^(?:python|pypy)/.test(name)) {
    const [does = '', ...rest] = args.slice(module + 1)
    return /^(?:twine|pip|poetry|uv)$/.test(does) ? judge(does, rest, where) : ['code']
  }
  const file = args.find((arg) => !arg.startsWith('-'))
  return file === undefined || args.some((arg) => /^-(?:c|e|p|r)$/.test(arg)) ? ['code'] : kindsOfFile(file, where) // prettier-ignore
}

/** What a yes for the job stands for: the program with what it is told to do, `npm test`, not its other words. */
export function codeName(name: string, path: string, args: Args): string {
  if (path.includes('/')) return path
  const said = words(args)
  if (PACKAGES.has(name) || NPX.has(name))
    return [name, ...said.slice(0, /^(?:run|run-script|exec|dlx|x)$/.test(said[0] ?? '') ? 2 : 1)].join(' ') // prettier-ignore
  if (RUNNERS.has(name) || name === 'go' || name === 'dotnet') return [name, ...said].join(' ')
  // A shell is as good as its file.
  return /^(?:bash|sh|zsh|ksh|dash|source|\.)$/.test(name) ? [name, ...said.slice(0, 1)].join(' ') : name // prettier-ignore
}
