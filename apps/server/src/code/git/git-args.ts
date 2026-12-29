import { CODE_LOG_MAX, type CodeAuthor } from '@score/contract'

// Every argument Git gets in Code (RT.U4-4), and its environment. The box is the wall; these are the second one: no hook, no
// pager, no signing program and no other place on the network. A value in braces is filled in inside the box, as one whole
// argument, with an id Git gave, a path after `--`, or a name `refs.ts` has checked. Every command must work with Git 2.39, the
// one of the box.

/** Of the folder's branches, the newest first: more would hardly spare anything. */
export const TIPS_MAX = 1000

const settings = (values: Readonly<Record<string, string>>): string[] =>
  Object.entries(values).flatMap(([name, value]) => ['-c', `${name}=${value}`])

const ALWAYS = [
  // Never looked for, so that no folder above and no `core.worktree` is taken instead.
  ...['--git-dir=.git', '--work-tree=.', '--literal-pathspecs'],
  ...settings({
    'core.hooksPath': '/dev/null',
    'core.fsmonitor': 'false',
    'core.pager': 'cat',
    'core.quotePath': 'false',
    'safe.directory': '*',
    'submodule.recurse': 'false',
    'protocol.allow': 'never',
    'commit.gpgSign': 'false',
    'i18n.commitEncoding': 'UTF-8',
    'i18n.logOutputEncoding': 'UTF-8',
    'diff.suppressBlankEmpty': 'false',
  }),
]
const read = (...args: string[]) => ['--no-optional-locks', ...ALWAYS, ...args]
const write = (...args: string[]) => [...ALWAYS, ...args]

const status = (untracked: 'all' | 'no') =>
  read(
    ...['status', '--porcelain=v2', '-z', '--branch', '--no-ahead-behind', '--find-renames'],
    // A submodule is never entered: only whether it stands at another commit.
    ...[`--untracked-files=${untracked}`, '--ignored=no', '--ignore-submodules=dirty'],
  )
const diff = (...which: string[]) =>
  read(
    ...['diff', ...which, '--no-ext-diff', '--no-textconv', '--no-color', '--no-relative'],
    ...['--find-renames', '--submodule=short', '--ignore-submodules=dirty', '--unified=3'],
    ...['--src-prefix=a/', '--dst-prefix=b/', '--', '{paths}'],
  )
/** Between two commits; the folder's own order of files is left out. */
const between = (...how: string[]) =>
  read(
    ...['diff', ...how, '--no-ext-diff', '--no-textconv', '--no-color', '--no-relative'],
    ...['--find-renames', '--submodule=short', '--unified=3', '--src-prefix=a/', '--dst-prefix=b/'],
    ...['-O/dev/null', '{old}', '{id}', '--'],
  )
// `author.name` of the folder would win over `user.name`.
const signed = ({ name, email }: CodeAuthor) =>
  settings(
    Object.fromEntries(
      ['user', 'author', 'committer'].flatMap((who) => [
        [`${who}.name`, name],
        [`${who}.email`, email],
      ]),
    ),
  )
const NOBODY: CodeAuthor = { name: 'Score', email: 'score@localhost' }

/**
 * Settings that name a program, or a file with more settings. Git writes the first and the last part of a name in small letters.
 * Some of them are harmless with some values, but no value is ever read.
 */
const PROGRAM_SETTINGS = `^(${[
  ...['core\\.(fsmonitor|hookspath|sshcommand|gitproxy|pager|editor|askpass|alternaterefscommand)'],
  ...['sequence\\.editor', 'pager\\..*', 'alias\\..*', 'include\\.path', 'includeif\\..*\\.path'],
  ...['filter\\..*\\.(clean|smudge|process)', 'diff\\.external', 'diff\\..*\\.(command|textconv)'],
  ...['merge\\..*\\.driver', '(diff|merge|gui)tool\\..*\\.(cmd|path)', 'interactive\\.difffilter'],
  ...[
    'credential\\.(.*\\.)?helper',
    'gpg\\.(.*\\.)?(program|defaultkeycommand)',
    'trailer\\..*\\.(cmd|command)',
  ],
  ...[
    'remote\\..*\\.(uploadpack|receivepack|vcs)',
    'submodule\\..*\\.update',
    'tar\\..*\\.command',
  ],
  ...['(browser|man)\\..*\\.(cmd|path)', 'protocol\\.ext\\.allow'],
].join('|')})$`

/** The commands the program in the box knows by these names. `author`: whose name stands on a commit. */
export const gitCommands = (author: CodeAuthor = NOBODY) => ({
  status: status('all'),
  /** With what is ignored: a folder that a rule names stands for all in it. */
  withIgnored: status('all').map((arg) => (arg === '--ignored=no' ? '--ignored=matching' : arg)),
  statusTracked: status('no'),
  branch: read('symbolic-ref', '--quiet', 'HEAD'),
  head: read('rev-parse', '--quiet', '--verify', 'HEAD'),
  branches: read('for-each-ref', '--count=1000', '--format=%(refname)', 'refs/heads'),
  log: read(
    ...['log', `--max-count=${CODE_LOG_MAX}`, '-z', '--no-show-signature', '--no-color'],
    ...['--format=%H%x00%ct%x00%an%x00%s', 'HEAD', '--'],
  ),
  /** The id of exactly this ref: its name is read neither as a pattern nor as a revision. */
  exact: read('show-ref', '--verify', '--hash', '{ref}'),
  /** What only the first has, and what only the second has. */
  count: read('rev-list', '--left-right', '--count', '{range}', '--'),
  // With the scope, for the settings above are in it too. Never the values.
  programs: read(
    ...['config', '--includes', '--show-scope', '--name-only', '-z', '--get-regexp'],
    PROGRAM_SETTINGS,
  ),
  modesHead: read('ls-tree', '-z', 'HEAD', '--', '{paths}'),
  modesIndex: read('ls-files', '--stage', '-z', '--', '{paths}'),
  settings: read(
    ...['config', '--local', '--includes', '-z', '--get-regexp'],
    '^(remote\\..*\\.url|branch\\..*\\.remote|core\\.hookspath)$',
  ),
  diff: diff(),
  diffStaged: diff('--cached'),
  /** On a copy of the index, so that a new file has a diff. */
  announce: write('add', '--intent-to-add', '--force', '--', '{paths}'),
  /** Exact names, from standard input: `add` would take whatever lies below a name that is a folder by now. */
  stage: write('update-index', '--add', '--remove', '--replace', '-z', '--stdin'),
  index: write('update-index', '-z', '--index-info'),
  refresh: write('update-index', '-q', '--refresh'),
  entries: read('ls-files', '--stage', '-z'),
  /** With a sign for each that Git was told to overlook, and the two ways to make it look again. */
  overlooked: read('ls-files', '-v', '-z'),
  lookAgain: write('update-index', '--no-assume-unchanged', '-z', '--stdin'),
  lookAgainToo: write('update-index', '--no-skip-worktree', '-z', '--stdin'),
  blobs: read('cat-file', '--batch'),
  store: write('hash-object', '-w', '--no-filters', '--stdin-paths'),
  /** Without force: a file that is there stays. */
  restore: write('checkout-index', '--quiet', '-z', '--stdin'),
  tree: write('write-tree'),
  // The parts of a commit, so that no setting can make a program of it and nobody can stage in between.
  commit: write(...signed(author), 'commit-tree', '{tree}', '-p', '{head}'),
  firstCommit: write(...signed(author), 'commit-tree', '{tree}'),
  move: write(...signed(author), 'update-ref', '-m', 'commit: in Score', '{ref}', '{id}', '{old}'),
  // Without the last option an ignored file would be overwritten without a word.
  switch: write(
    ...signed(author),
    ...['switch', '--no-guess', '--no-progress', '--no-overwrite-ignore', '{branch}'],
  ),
  create: write(...signed(author), 'switch', '--no-track', '--no-progress', '--create', '{branch}'),

  // Handing commits over and taking them in (RT.U4-5).
  tip: read('rev-parse', '--quiet', '--verify', '{ref}'),
  tips: read(
    ...['for-each-ref', `--count=${TIPS_MAX}`, '--format=%(objectname)', '--sort=-committerdate'],
    ...['refs/heads', 'refs/remotes'],
  ),
  check: read('cat-file', '--batch-check'),
  newest: read('rev-list', '--max-count=1', '{ref}', '{known}', '--'),
  pack: write('bundle', 'create', '--quiet', '{file}', '{ref}', '{known}'),
  /** The one command that may read from a "remote", which is a file here: the program gives it `GIT_ALLOW_PROTOCOL=file`. */
  unpack: write(
    ...['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules'],
    ...['--no-auto-maintenance', '--', '{file}', '{source}'],
  ),
  track: write(...signed(author), 'update-ref', '-m', 'in Score', '{ref}', '{id}'),
  follows: read('config', '--local', '--includes', '--get', '{name}'),
  follow: write('config', '--local', '--replace-all', '{name}', '{value}'),
  within: read('merge-base', '--is-ancestor', '{old}', '{id}'),
  // `branch.*.mergeOptions` of the folder comes first, so all that it could ask for is taken back.
  forward: write(
    ...signed(author),
    ...['merge', '--ff-only', '--no-squash', '--commit', '--no-autostash', '--no-overwrite-ignore'],
    ...['--no-verify-signatures', '--no-stat', '--no-progress', '{id}'],
  ),

  // For the way back of a goal's work (decision 243). Nothing but new objects is written; code 1: the two sides don't fit.
  joinTrees: write('merge-tree', '--write-tree', '--name-only', '--no-messages', '{old}', '{id}'),
  joinCommit: write(...signed(author), 'commit-tree', '{tree}', '-p', '{old}', '-p', '{id}'),

  // For a review (RT.U4-9).
  base: read('merge-base', '{ref}', '{id}'),
  changedNames: between('--raw', '-z', '--no-abbrev'),
  changedTexts: between('--patch'),

  // For a project's copy (decision 239). Without a template no hook and no setting of this computer comes along.
  init: write(
    ...['init', '--quiet', '--template=', '--object-format', '{format}'],
    ...['--initial-branch', '{branch}'],
  ),
  start: write(
    ...signed(author),
    ...['switch', '--no-track', '--no-progress', '--no-overwrite-ignore'],
    ...['--create', '{branch}', '{id}'],
  ),
  /** Names that only the second has. */
  added: read(
    ...['diff-tree', '-r', '-z', '--no-renames', '--name-only', '--diff-filter=A', '{old}', '{id}'],
    '--',
  ),
  /** Only after a switch that was stopped in the middle, in a copy where nothing was open before it. */
  reset: write(...signed(author), 'reset', '--hard', '--quiet', 'HEAD', '--'),
  /** All that Git doesn't ignore: on a copy of the index, or right after the commit of the same. */
  addAll: write('add', '--all', '--', '.'),
  /** In a worktree of the same repository, which the program names in the environment. */
  statusThere: status('all').filter((arg) => arg !== '--git-dir=.git' && arg !== '--work-tree=.'),
  /** The copy stands on no branch then. */
  detach: write(...signed(author), 'update-ref', '--no-deref', '-m', 'in Score', 'HEAD', '{id}'),
  headTree: read('rev-parse', '--quiet', '--verify', 'HEAD^{tree}'),
  /** What each commit of a range put where, against each of its parents. */
  since: read(
    ...['log', '--format=', '--raw', '-z', '--no-abbrev', '--no-renames', '--root', '-m'],
    ...['--no-show-signature', '--no-color', '--no-relative', '--no-ext-diff', '--no-textconv'],
    ...['-O/dev/null', '{range}', '--'],
  ),
  counted: read('diff-tree', '-r', '-z', '--no-renames', '--numstat', '{old}', '{id}', '--'),
  ever: read(
    ...['log', '--format=', '--name-only', '-z', '--no-renames', '--diff-filter=A'],
    ...['--no-show-signature', '--no-color', '{id}', '--'],
  ),
  /**
   * Also of names that Git knows: by the rules alone. The one command that refuses `--literal-pathspecs`; the program puts `./` before
   * each name, and so none is read as a pattern.
   */
  ignored: read('check-ignore', '--no-index', '-z', '--stdin').filter(
    (arg) => arg !== '--literal-pathspecs',
  ),
  files: read('ls-tree', '-r', '-z', '{id}', '--'),
  /** What the commits on standard input have and those with a ^ before them don't, whatever their number. */
  beyond: read('rev-list', '--stdin'),
  /** Of a tag with a text of its own: the commit it names. */
  named: read(
    'for-each-ref',
    '--format=%(if)%(*objectname)%(then)%(*objectname)%(else)%(objectname)%(end)',
  ),
})
export type GitCommands = ReturnType<typeof gitCommands>

/** All that Git is told beside its arguments. */
export const GIT_ENV: Readonly<Record<string, string>> = {
  PATH: '/usr/local/bin:/usr/bin:/bin',
  HOME: '/tmp',
  LC_ALL: 'C',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_ATTR_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_EDITOR: 'true',
  // Whatever the folder's own `protocol.*` says. Another object in the place of the real one isn't what would be pushed.
  GIT_ALLOW_PROTOCOL: '',
  GIT_NO_LAZY_FETCH: '1',
  GIT_NO_REPLACE_OBJECTS: '1',
}
