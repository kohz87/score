// Programs that run another command or a script they are given as text.
// Adapted from tools/approval_detection.py of NousResearch/hermes-agent (MIT, Copyright (c) 2025 Nous Research).

/** What a command carries: texts that are commands themselves, and whether it holds a script Score doesn't read. */
export interface Carried {
  unreadable: boolean
  commands: string[]
}

const set = (words: string): ReadonlySet<string> => new Set(words.split(' '))

/** Words after which a command follows. */
export const RESERVED = set('if then else elif do while until ! { } coproc')
/** Words after which data follows. */
export const DATA_WORDS = set('for case select esac fi done')

/** Wrappers: the options that take the next word, the options that make them run nothing, and how many words come first. */
interface Wrapper {
  values?: ReadonlySet<string>
  runsNothing?: ReadonlySet<string>
  words?: number
}
export const WRAPPERS: ReadonlyMap<string, Wrapper> = new Map<string, Wrapper>([
  [
    'sudo',
    {
      values: set(
        '-C -c --close-from -D --chdir -g --group -h --host -p --prompt -R --chroot -r --role -T --command-timeout -t --type -U --other-user -u --user',
      ),
    },
  ],
  ['doas', { values: set('-a -C -u') }],
  ['busybox', {}],
  [
    'xargs',
    {
      values: set(
        '-a --arg-file -d --delimiter -E -I -L -n --max-args -P --max-procs --process-slot-var -s --max-chars',
      ),
    },
  ],
  ['flock', { values: set('-E --conflict-exit-code -w --timeout --wait'), words: 1 }],
  ['watch', { values: set('-n --interval -q --equexit -s --shotsdir') }],
  ['env', { values: set('-a --argv0 -C --chdir -u --unset') }],
  ['exec', { values: set('-a') }],
  ['nohup', {}],
  ['setsid', {}],
  ['time', { values: set('-f --format -o --output') }],
  ['command', { runsNothing: set('-v -V') }],
  ['builtin', {}],
  ['nice', { values: set('-n --adjustment') }],
  ['timeout', { values: set('-k --kill-after -s --signal'), words: 1 }],
  ['stdbuf', { values: set('-e --error -i --input -o --output') }],
  [
    'ionice',
    { values: set('-c --class -n --classdata'), runsNothing: set('-p --pid --pgid --uid') },
  ],
  ['chrt', { runsNothing: set('-p --pid'), words: 1 }],
  ['taskset', { runsNothing: set('-p --pid'), words: 1 }],
  ['chroot', { values: set('--groups --userspec'), words: 1 }],
])

/** Whether an option of a wrapper takes the next word: `-u`, and `-nu`, where the last letter of a bundle does. */
export function takesNext(values: ReadonlySet<string> | undefined, option: string): boolean {
  if (!values) return false
  if (values.has(option)) return true
  if (!/^-[^-]./.test(option)) return false
  const owner = [...option].findIndex((letter, at) => at > 0 && values.has(`-${letter}`))
  return owner > 0 && owner === [...option].length - 1
}

const FIND_RUNS = set('-exec -execdir -ok -okdir')

/** The commands `find` runs, each as a range of its words: `-exec … ;` and `-exec … {} +`. */
export function findCommands(args: readonly string[]): [from: number, to: number][] {
  const found: [number, number][] = []
  for (let at = 0; at < args.length; at += 1) {
    if (!FIND_RUNS.has(args[at]!)) continue
    const from = (at += 1)
    while (at < args.length && args[at] !== ';' && !(args[at] === '+' && args[at - 1] === '{}'))
      at += 1
    found.push([from, at])
  }
  return found
}

export const SHELLS = set('bash sh zsh ksh dash')
const SHELL_VALUES = set('-O +O -o +o --init-file --rcfile')
const SHELL_LETTERS = /^[ilrsDcabefhkmnptuvxBCEHPTOo]*$/

/** The command text of `bash -c`. Null: there is no `-c`. */
function shellPayload(args: readonly string[]): string | null {
  for (let at = 0; at < args.length;) {
    const arg = args[at]!
    if (arg === '--' || !/^[-+]/.test(arg)) return null
    const letters = arg.slice(1)
    if (SHELL_VALUES.has(arg)) at += 2
    else if (arg.startsWith('--') || !SHELL_LETTERS.test(letters)) at += 1
    else {
      // `-O` and `-o` take a word, also from within `-oc`.
      const taken = /o/i.test(letters) ? 1 : 0
      if (letters.includes('c')) return args[at + 1 + taken] ?? ''
      at += 1 + taken
    }
  }
  return null
}

interface Interpreter {
  name: RegExp
  runs: ReadonlySet<string>
  values: ReadonlySet<string>
}
const INTERPRETERS: readonly Interpreter[] = [
  {
    name: /^(?:py|python[23]?(?:\.\d+)*)(?:\.exe)?$/,
    runs: set('-c'),
    values: set('-W -X --check-hash-based-pycs'),
  },
  {
    name: /^node(?:js)?(?:\.exe)?$/,
    runs: set('-e --eval -p --print'),
    values: set(
      '-C --conditions --cpu-prof-dir --diagnostic-dir --icu-data-dir --import --loader --openssl-config --require --title',
    ),
  },
  {
    name: /^perl\d*(?:\.\d+)*(?:\.exe)?$/,
    runs: set('-e --eval'),
    values: set('-0 -F -I -M -m -x'),
  },
  { name: /^ruby[0-9.]*(?:\.exe)?$/, runs: set('-e'), values: set('-C -E -F -I -K -r') },
  { name: /^php(?:\.exe)?$/, runs: set('-r'), values: set('-c -d -z') },
  {
    name: /^bun(?:\.exe)?$/,
    runs: set('-e --eval'),
    values: set('--config --cwd --env-file --preload --require'),
  },
  { name: /^deno(?:\.exe)?$/, runs: set('eval -e --eval'), values: set('-L --log-level') },
  // PowerShell's flags are compared in lower case and are never bundles.
  {
    name: /^(?:powershell|pwsh)(?:\.exe)?$/,
    runs: set('-command -c -file -f'),
    values: set(
      '-configurationname -custompipename -executionpolicy -inputformat -outputformat -settingsfile -version -windowstyle -workingdirectory',
    ),
  },
]

function runsScript({ name, runs, values }: Interpreter, args: readonly string[]): boolean {
  const powershell = name.test('pwsh')
  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at]!
    if (arg === '--') return false
    if (!powershell && !arg.startsWith('-'))
      return name.test('deno') && arg.toLowerCase() === 'eval'
    const equals = arg.indexOf('=')
    const written = equals < 0 ? arg : arg.slice(0, equals)
    const option = powershell ? written.toLowerCase() : written
    if (runs.has(option)) return true
    // `-Wonce` and `-rjson` hold a value; `-ne` is a bundle.
    if (!powershell && !option.startsWith('--') && !values.has(option.slice(0, 2)))
      if ([...option.slice(1)].some((letter) => runs.has(`-${letter}`))) return true
    if (values.has(option) && equals < 0) at += 1
  }
  return false
}

/** Tools that only read, but for one option that names a program: the option, options and letters that take the next word. */
interface ReadTool {
  runs: ReadonlySet<string>
  values: ReadonlySet<string>
  letters: string
}
const READ_TOOLS: ReadonlyMap<string, ReadTool> = new Map([
  [
    'rg',
    {
      runs: set('--pre --hostname-bin'),
      values: set(
        '--after-context --before-context --color --colors --context --context-separator --dfa-size-limit --encoding --engine --field-context-separator --field-match-separator --file --generate --glob --hyperlink-format --iglob --ignore-file --max-columns --max-count --max-depth --max-filesize --path-separator --pre-glob --regex-size-limit --regexp --replace --sort --sortr --threads --type --type-add --type-clear --type-not',
      ),
      letters: 'efEmjgdtTABCMr',
    },
  ],
  [
    'sort',
    {
      runs: set('--compress-program'),
      values: set(
        '--batch-size --buffer-size --field-separator --files0-from --key --output --parallel --random-source --sort --temporary-directory',
      ),
      letters: 'koStT',
    },
  ],
  [
    'man',
    {
      runs: set('--pager --html -P -H'),
      values: set(
        '--config-file --encoding --extension --locale --manpath --preprocessor --prompt --recode --sections --systems',
      ),
      letters: 'CRLmMSserEPp',
    },
  ],
  [
    'ag',
    {
      runs: set('--pager'),
      values: set(
        '--ackmate-dir-filter --color-line-number --color-match --color-path --depth --filename-pattern --file-search-regex --ignore --ignore-dir --max-count --path-to-ignore --width --workers',
      ),
      letters: 'gGmpW',
    },
  ],
])

/** The program a read tool is told to run. Null: none. */
function readToolProgram(name: string, tool: ReadTool, args: readonly string[]): string | null {
  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at]!
    if (arg === '--') return null
    if (name === 'man' && /^-[PH]./.test(arg)) return arg.slice(2)
    const equals = arg.indexOf('=')
    const option = equals < 0 ? arg : arg.slice(0, equals)
    if (tool.runs.has(option)) {
      const program = equals < 0 ? args[at + 1] : arg.slice(equals + 1)
      if (program) return program
    } else if (tool.values.has(option)) at += equals < 0 ? 1 : 0
    else if (/^-[^-]/.test(arg)) {
      const owner = [...arg].findIndex(
        (letter, place) => place > 0 && tool.letters.includes(letter),
      )
      if (owner === arg.length - 1) at += 1
    }
  }
  return null
}

export function carriedBy(
  name: string,
  args: readonly string[],
  heredocs: readonly string[],
): Carried {
  if (SHELLS.has(name)) {
    const payload = shellPayload(args)
    return {
      unreadable: payload !== null,
      commands: payload === null ? [...heredocs] : [payload, ...heredocs],
    }
  }
  if (name === 'eval') return { unreadable: true, commands: [args.join(' ')] }
  const interpreter = INTERPRETERS.find((entry) => entry.name.test(name))
  if (interpreter)
    return { unreadable: heredocs.length > 0 || runsScript(interpreter, args), commands: [] }
  const tool = READ_TOOLS.get(name)
  const program = tool ? readToolProgram(name, tool, args) : null
  return program === null
    ? { unreadable: false, commands: [] }
    : { unreadable: true, commands: [program] }
}

const GIT_VALUES = set('-C -c --git-dir --work-tree --namespace --config-env --exec-path')

/** How many of git's words come before its own command: `git -C ../app push`. */
export function gitOptions(args: readonly string[]): number {
  let at = 0
  while (at < args.length && args[at]!.startsWith('-')) at += GIT_VALUES.has(args[at]!) ? 2 : 1
  return Math.min(at, args.length)
}
