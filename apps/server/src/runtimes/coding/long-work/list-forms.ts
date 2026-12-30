// The programs that the list "Allowed outside the box" knows (decision 245), each with the forms it takes. Of these programs
// anything else is refused, however it is shortened or spelled. Programs that aren't here may be approved; the window says that
// Score doesn't know them.

const set = (words: string): ReadonlySet<string> => new Set(words.trim().split(/\s+/))
interface Form {
  takes: (args: readonly string[]) => boolean
  /** What can be on the list, for the sentence that refuses the rest. */
  only: string
}
const isFlag = (arg: string) => arg.startsWith('-')
const nameOf = (flag: string) => flag.split('=')[0]!
const version = (args: readonly string[]) =>
  args.length === 1 && /^(?:--version|-v|-V|version)$/.test(args[0]!)
const orVersion = (takes: Form['takes']) => (args: readonly string[]) =>
  version(args) || takes(args)

/** One of these words first, and none of the flags that name another folder, program or file of settings. */
const oneOf = (words: string, never = /^$/, only = words.trim().split(/\s+/).join(', ')): Form => {
  const may = set(words)
  return {
    takes: orVersion(
      ([first = '', ...rest]) =>
        may.has(first) &&
        // Nor something that is fetched to be run.
        !rest.some((arg) => arg.includes('//') || (isFlag(arg) && never.test(nameOf(arg)))),
    ),
    only,
  }
}

const INSTALL =
  set(`--frozen-lockfile --offline --prefer-offline --ignore-scripts --no-audit --no-fund --immutable --silent -s
  --prod --production --no-save --frozen-lockfile=true --include=dev`)
const BEFORE_SCRIPT = set('--silent -s --if-present --workspaces --ws --reporter=dot')
const SCRIPT = /^[A-Za-z0-9][\w:.-]*$/
/** npm keeps what comes before `--` for itself; all of them have flags that lead to another folder or shell. */
const scriptArgs = (args: readonly string[]) => {
  const end = args.indexOf('--')
  return (end < 0 ? args : args.slice(0, end)).every(
    (arg) => !isFlag(arg) || BEFORE_SCRIPT.has(arg),
  )
}
const packages: Form = {
  takes: orVersion((all) => {
    let args = all
    for (;;) {
      if (/^(?:-r|--recursive|-s|--silent)$/.test(args[0] ?? '')) args = args.slice(1)
      else if (/^--(?:filter|workspace)=./.test(args[0] ?? '')) args = args.slice(1)
      else if (/^--(?:filter|workspace)$/.test(args[0] ?? '')) args = args.slice(2)
      else break
    }
    const [does = '', ...rest] = args
    if (/^(?:run|run-script)$/.test(does)) {
      const [name = ''] = rest
      // `npm run env` prints every variable; yarn and bun also run a program of that name.
      return SCRIPT.test(name) && !/^(?:env|node|bun)$/.test(name) && scriptArgs(rest)
    }
    if (/^(?:test|t)$/.test(does)) return scriptArgs(rest)
    return /^(?:ci|install|i)$/.test(does) && rest.every((arg) => INSTALL.has(arg))
  }),
  only: 'run, test, ci and install without a package name, with simple options',
}

/** A file that it runs, with whatever the file is given. */
const isFile = (arg: string) => !isFlag(arg) && /[./]/.test(arg) && !arg.includes(':')
const script = (more: Form['takes'] = () => false): Form => ({
  takes: orVersion((args) => isFile(args[0] ?? '') || more(args)),
  only: 'a file by its name, without options before it',
})
const PYTHON_MODULES = set('pytest unittest mypy ruff black isort flake8 pyright compileall')

const TOOLS =
  set(`vitest jest mocha ava tsc vue-tsc eslint prettier stylelint biome oxlint playwright vite rollup webpack
  esbuild svelte-check knip`)
/** They may name a program of their own to start, or another file of settings. */
const TOOL_FLAGS = /^--?(?:exec|command|cmd|shell|import|require|loader|r)$/
const tool: Form = {
  takes: (args) => !args.some((arg) => isFlag(arg) && TOOL_FLAGS.test(nameOf(arg))),
  only: 'simple options',
}

const goodAll = (words: ReadonlySet<string>, flags: RegExp) => (args: readonly string[]) =>
  args.length > 0 &&
  args.every((arg) => (isFlag(arg) ? flags.test(arg) : words.has(arg.split(':').at(-1)!)))
const GRADLE = set(
  'build test check assemble tasks lint ktlintCheck detekt spotlessCheck compileJava compileKotlin testDebugUnitTest assembleDebug lintDebug',
)
const gradle: Form = {
  takes: orVersion(goodAll(new Set([...GRADLE].map((one) => one.toLowerCase())), /^--(?:offline|info|no-daemon|stacktrace|console=plain)$/)), // prettier-ignore
  only: 'build, test, check, assemble and lint',
}
const maven: Form = {
  takes: orVersion(goodAll(set('validate compile test package verify'), /^(?:-q|-b|-o|-ntp|--offline|--batch-mode)$/)), // prettier-ignore
  only: 'validate, compile, test, package and verify',
}
const make: Form = {
  takes: (args) => args.every((arg) => (isFlag(arg) ? /^-(?:j\d*|k|s|b)$/.test(arg) : !arg.includes('='))), // prettier-ignore
  only: 'targets by their names, without another folder, file or variable',
}
const DOCKER_COMPOSE = set('ps ls images version')
const docker: Form = {
  takes: orVersion(([does = '', what = '', ...rest]) => {
    const flags = (args: string[]) => args.every((arg) => !isFlag(arg) || /^(?:-a|-q|--all|--quiet)$/.test(arg)) // prettier-ignore
    if (does === 'compose') return DOCKER_COMPOSE.has(what) && flags(rest)
    return /^(?:ps|images|info)$/.test(does) && flags(what === '' ? [] : [what, ...rest])
  }),
  only: 'ps, images and compose ps',
}
const dotnet: Form = {
  takes: orVersion(goodAll(set('build test restore format'), /^--no-(?:restore|build)$/)),
  only: 'build, test, restore and format',
}
/** They only read, or make an empty file or folder. */
const LOOKS =
  set(`ls cat head tail wc du df file stat tree grep egrep fgrep rg diff cmp date pwd whoami uname hostname id which
  basename dirname realpath readlink echo true false sha256sum sha1sum md5sum cksum nproc free uptime jq cut nl column
  mkdir touch`)
/** The words come in small letters here. What writes a file, or sets something, with a program that else only looks. */
const WRITES: Record<string, RegExp> = {
  tree: /^-[a-z]*[or]/i,
  file: /^(?:-[a-z]*c|--compile)/i,
  date: /^(?:-s|-[a-zA-Z]*u[a-zA-Z]*s|--set|[^-+])/,
  hostname: /^(?:[^-]|-[a-z]*[bf]|--(?:boot|file))/i,
}
const looks = (name: string): Form => ({
  takes: (args) =>
    !args.some(
      (arg) => /^--(?:pre|output|hostname-bin)/.test(arg) || WRITES[name]?.test(arg) === true,
    ),
  only: 'options that write no file and start nothing',
})

const FORMS = new Map<string, Form>([
  ...['npm', 'pnpm', 'yarn', 'bun'].map((name) => [name, packages] as const),
  ...['npx', 'bunx', 'pnpx'].map(
    (name) =>
      [
        name,
        {
          takes: ([first = '', ...rest]: readonly string[]) => TOOLS.has(first) && tool.takes(rest),
          only: `tools that Score knows, such as ${[...TOOLS].slice(0, 6).join(', ')}`,
        },
      ] as const,
  ),
  ['node', script(([first = '', ...rest]) => first === '--test' && !rest.some(isFlag))],
  ...['python', 'python3'].map(
    (name) =>
      [
        name,
        script(([first, module = '']) => first === '-m' && PYTHON_MODULES.has(module)),
      ] as const,
  ),
  ...['tsx', 'ts-node', 'perl', 'ruby', 'php', 'lua', 'rscript', 'julia'].map(
    (name) => [name, script()] as const,
  ),
  ['deno', oneOf('test check lint fmt', /^--?(?:config|c|import|preload|r|allow|a)/)],
  ['make', make],
  ['gmake', make],
  ...['gradle', 'gradlew'].map((name) => [name, gradle] as const),
  ...['mvn', 'mvnw'].map((name) => [name, maven] as const),
  [
    'cargo',
    oneOf('build check test clippy fmt doc bench run', /^(?:--config|--manifest-path|-c|-z)/),
  ],
  ['go', oneOf('build test vet fmt', /^--?(?:exec|toolexec|c|o|overlay|modfile|vettool)$/)],
  ['dotnet', dotnet],
  ['composer', oneOf('install test validate', /^(?:-d|--w)/)],
  ['bundle', oneOf('install check', /^--(?:gemfile|path)/)],
  ['poetry', oneOf('install check', /^(?:-c|-p|--directory|--project)/)],
  ['docker', docker],
  ...[...TOOLS].map((name) => [name, tool] as const),
  ...['pytest', 'ruff', 'mypy', 'pyright', 'black', 'isort', 'flake8', 'phpunit', 'phpstan', 'rspec', 'rubocop', 'shellcheck', 'shfmt', 'golangci-lint', 'staticcheck'].map((name) => [name, tool] as const), // prettier-ignore
  ...[...LOOKS].map((name) => [name, looks(name)] as const),
])

/** In the box of an app there is no network, and the only database is the app's own: there tools that change one are fine too. */
const OF_DATABASES = set('prisma drizzle-kit knex sequelize sequelize-cli typeorm mikro-orm')
const inBoxForms = new Map<string, Form>([
  ...[...OF_DATABASES].map((name) => [name, tool] as const),
  // Outside, `npm start` stays off the lists; here it is how many apps start.
  ...['npm', 'pnpm', 'yarn', 'bun'].map((name) => {
    const takes: Form['takes'] = (args) =>
      args[0] === 'start' ? scriptArgs(args.slice(1)) : packages.takes(args)
    return [name, { ...packages, takes }] as const
  }),
  ...['npx', 'bunx', 'pnpx'].map((name) => {
    const outside = FORMS.get(name)!
    const takes: Form['takes'] = (args) =>
      OF_DATABASES.has(args[0] ?? '') ? tool.takes(args.slice(1)) : outside.takes(args)
    return [name, { ...outside, takes }] as const
  }),
])
/** The same words as they count there: what a database tool calls so publishes nothing. With Git they mean what they say. */
export const readInBox = (text: string): string =>
  /\bgit\b/i.test(text) ? text : text.replace(/\b(?:deploy|push|reset)\b/gi, 'apply')

/** `inBox`: of the app that agents look at. */
export const formOf = (program: string, inBox = false): Form | undefined =>
  (inBox ? inBoxForms.get(program) : undefined) ?? FORMS.get(program)

/** They reach other computers, bring in what somebody else wrote, or change a database. */
export const ELSEWHERE = set(`
  aws gcloud gsutil bq az kubectl oc helm terraform tofu pulumi ansible ansible-playbook svn hg jj fossil bzr p4 cvs
  curl wget http https xh rsync rclone s3cmd ftp lftp telnet nc ncat netcat socat twine gem pip pip3 pipx uv uvx conda mamba
  brew apt apt-get aptitude dnf yum pacman zypper snap flatpak podman nerdctl vercel netlify wrangler firebase fly flyctl heroku
  railway surge serverless sls cdk eb doctl hcloud supabase stripe prisma psql mysql mariadb mongosh mongo redis-cli sqlite3
  sqlite duckdb createdb dropdb pg_restore pg_dump lerna changeset nx
`)
/** Other agents: they do whatever they are asked, with rules of their own. */
export const AGENTS = set(`
  claude codex gemini opencode aider goose amp cursor cursor-agent copilot q qwen hermes ollama llm sgpt crush droid kiro
`)
/** They keep, open or hand out secrets. */
export const KEEPERS = set(`
  pass gopass passage gpg gpg2 gpgv gpg-agent gpgsm sops age rage bw rbw lpass keepassxc-cli security secret-tool ssh-add
  ssh-keygen ssh-agent kinit klist step certutil
`)
/** They end, empty or lay out anew what was there. */
export const HARMS =
  set(`truncate dd tee mkfs fdisk parted kill pkill killall shutdown reboot poweroff halt systemctl service
  launchctl mount umount crontab ps`)
