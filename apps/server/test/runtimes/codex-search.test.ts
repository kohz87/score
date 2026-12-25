import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { ProgramAnswer } from '../../src/domain/web-search/program.ts'
import { CliLocator } from '../../src/runtimes/coding/cli.ts'
import { newSearchFolder } from '../../src/runtimes/coding/search/folders.ts'
import { CodexSearch, type CODEX_SEARCH_LIMITS } from '../../src/runtimes/coding/search/search.ts'
import { FAKE_CLI } from './coding-fixtures.ts'
import { alive } from './coding-process-helpers.ts'

// RT.R3-30 with real processes: a made-up Codex, through the launcher a coding run uses. No network, no Codex.
vi.setConfig({ testTimeout: 60_000 })
const ALL_OFF =
  'apps browser_use browser_use_external computer_use goals hooks image_generation in_app_browser multi_agent ' +
  'multi_agent_v2 plugins remote_plugin shell_tool skill_search sleep_tool tool_suggest view_image'
interface Started {
  args: string[]
  cwd: string
  files: string[]
  prompt: string
  env: string[]
  pid: number
}
let dir: string
let temp: string
let log: string
let search: CodexSearch
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'codex-search-test-'))
  temp = join(dir, 'tmp')
  mkdirSync(temp)
  vi.stubEnv('TMPDIR', temp)
  log = join(dir, 'log')
  writeFileSync(log, '')
})
afterEach(async () => {
  await search.close()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

function make(
  env: Record<string, string> = {},
  over: { limits?: Partial<typeof CODEX_SEARCH_LIMITS>; frozen?: () => string | null } = {},
) {
  const fakes = { CODEX_VERSION: '0.170.0', LOGIN_STATUS: 'in', LOG: log, ...env }
  const locator = new CliLocator({
    fakeCli: FAKE_CLI,
    env: {
      ...{ PATH: process.env.PATH ?? '', CODEX_HOME: join(dir, 'codex'), OPENAI_API_KEY: 'sk-no' },
      ...Object.fromEntries(
        Object.entries(fakes).map(([name, value]) => [`SCORE_CODING_FAKE_${name}`, value]),
      ),
    },
  })
  search = new CodexSearch({ locator, home: '/home/someone/.score', graceMs: 200, ...over })
  return search
}
const started = () =>
  readFileSync(log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Started)
const ask = (words: string, signal = new AbortController().signal) => search.search(words, signal)
const nothingLeft = () => {
  expect(started().filter(({ pid }) => alive(pid))).toEqual([])
  expect(readdirSync(temp).filter((name) => name.startsWith('score-search-'))).toEqual([])
}

test('a search: the words over stdin alone, an empty folder of its own that is gone afterwards, pages and a summary', async () => {
  make()
  const answer = await ask('latest release\nof "example" $(id)')
  expect(answer).toMatchObject({
    problem: null,
    tokens: { model: null, input: 57129, cached: 29245, cacheWrite: 0, output: 187 },
  })
  const { pages, summary } = answer as Extract<ProgramAnswer, { problem: null }>
  expect(pages.map(({ url }) => url)).toEqual([
    'https://example.com/releases/',
    'https://example.org/notes',
    'https://example.com/releases',
  ])
  expect(pages[2]!.snippet).toBeNull()
  expect(summary).toMatch(/^The current release is/)

  const [one, ...more] = started()
  expect(more).toEqual([])
  expect(one!.files).toEqual([])
  expect(one!.cwd.startsWith(join(temp, 'score-search-'))).toBe(true)
  expect(one!.args[one!.args.indexOf('-C') + 1]).toBe(one!.cwd)
  expect(one!.args.join(' ')).not.toContain('example')
  expect(one!.prompt).toContain('Search words: latest release of "example" $(id)\n')
  expect(one!.env).not.toContain('OPENAI_API_KEY')
  nothingLeft()
})

test('the command is the one that was tried, with everything that could act switched off', async () => {
  make()
  await ask('x')
  const [{ args, cwd }] = started() as [Started]
  expect(args.filter((_, index) => args[index - 1] === '--disable').sort()).toEqual(
    ALL_OFF.split(' '),
  )
  expect(
    args.filter((arg, index) => arg !== '--disable' && args[index - 1] !== '--disable'),
  ).toEqual([
    ...['exec', '--json', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules'],
    ...[
      '--strict-config',
      '--ephemeral',
      '-s',
      'read-only',
      '-C',
      cwd,
      '-c',
      'approval_policy="never"',
    ],
    ...['-c', 'web_search="live"', '-c', 'model_reasoning_effort="low"'],
    // The person's own AGENTS.md and skills, and helper agents, stay out.
    ...['-c', 'project_doc_max_bytes=0', '-c', 'skills.include_instructions=false'],
    ...[
      '-c',
      'skills.bundled.enabled=false',
      '-c',
      'agents.enabled=false',
      '-c',
      'agents.max_depth=0',
      '-',
    ],
  ])
})

test.each([
  ['quota', 'quota'],
  ['stderr-quota', 'quota'],
  ['broken', 'failed'],
  ['shell', 'not_only_search'],
  ['patch', 'not_only_search'],
  ['late-patch', 'not_only_search'],
  ['strict', 'cant_limit'],
  ['cut', 'failed'],
  ['exit', 'failed'],
])(
  'it ends with %s: %s, without a word of the program, and nothing is left',
  async (how, problem) => {
    make({ SEARCH: how })
    const answer = await ask('x')
    expect(answer.problem).toBe(problem)
    expect(JSON.stringify(answer)).not.toContain('secret-looking-words')
    expect(answer).not.toHaveProperty('pages')
    nothingLeft()
  },
)

test('a program that leaves another one behind: both are gone before the place is free', async () => {
  make({ SEARCH: 'orphan' })
  expect((await ask('x')).problem).toBeNull()
  nothingLeft()
})

test('stopped, too slow, and one that ignores the first signals: each is gone afterwards', async () => {
  make({ SEARCH: 'stubborn' })
  const stop = new AbortController()
  const running = ask('x', stop.signal)
  await vi.waitFor(() => expect(started()).toHaveLength(1), { timeout: 20_000 })
  stop.abort(new Error('stopped by a person'))
  await expect(running).rejects.toThrow('stopped by a person')
  nothingLeft()

  make({ SEARCH: 'hang' }, { limits: { maxMs: 1500 } })
  expect(await ask('x')).toEqual({ problem: 'timeout', tokens: null })
  nothingLeft()
})

test('two at once, the others in the order they came; one that gave up waiting never starts', async () => {
  make({ SEARCH_MS: '600' })
  const gone = new AbortController()
  let running = 0
  let most = 0
  const watch = setInterval(() => {
    running = started().filter(({ pid }) => alive(pid)).length
    most = Math.max(most, running)
  }, 20)
  const all = ['a', 'b', 'c', 'd'].map((word) => ask(word))
  const waiting = ask('gave up', gone.signal)
  gone.abort(new Error('enough'))
  await expect(waiting).rejects.toThrow('enough')
  expect((await Promise.all(all)).map(({ problem }) => problem)).toEqual([null, null, null, null])
  clearInterval(watch)
  expect(most).toBe(2)
  const words = started().map(({ prompt }) => /Search words: (.*)\n/.exec(prompt)![1])
  expect(words.slice(0, 2).sort()).toEqual(['a', 'b'])
  expect(words.slice(2).sort()).toEqual(['c', 'd'])
})

test('closing Score ends what runs, and nothing starts any more', async () => {
  make({ SEARCH: 'hang' })
  const running = ask('x')
  running.catch(() => undefined)
  await vi.waitFor(() => expect(started()).toHaveLength(1), { timeout: 20_000 })
  await search.close()
  nothingLeft()
  await expect(running).rejects.toThrow('shutting down')
  await expect(ask('y')).rejects.toThrow('shutting down')
  expect(started()).toHaveLength(1)
})

test('what a crash left is swept at the start, and only that', async () => {
  make()
  const mine = await newSearchFolder('/home/someone/.score')
  writeFileSync(join(mine, 'left'), 'x')
  const other = await newSearchFolder('/another/home')
  const file = join(temp, mine.slice(temp.length + 1).replace(/.{6}$/, 'a-file'))
  writeFileSync(file, 'x')
  search.recover()
  expect(readdirSync(temp).sort()).toEqual(
    [other, file].map((path) => path.slice(temp.length + 1)).sort(),
  )
})

test.each<[Record<string, string>, string]>([
  [{}, 'ready'],
  [{ LOGIN_STATUS: 'out' }, 'signed_out'],
  [{ LOGIN_STATUS: 'key' }, 'other_sign_in'],
  [{ LOGIN_STATUS: 'odd' }, 'unknown'],
  [{ CODEX_VERSION: '0.169.9' }, 'too_old'],
  // It says nothing of these options, or its names can't be read.
  [{ CODEX_VERSION: '0.171.0' }, 'cant_limit'],
  [{ CODEX_VERSION: '0.171.0', HELP: 'whole', FEATURES: 'fail' }, 'cant_limit'],
  [{ CODEX_VERSION: '0.171.0', HELP: 'whole', FEATURES: 'apps new_shell' }, 'cant_limit'],
  [{ CODEX_VERSION: '0.171.0', HELP: 'whole' }, 'ready'],
])(
  'ready or what is missing: %j is %s, and nothing is searched unless it is ready',
  async (env, state) => {
    make(env.HELP ? { ...env, HELP: wholeHelp() } : env)
    expect(await search.state()).toBe(state)
    const { problem } = await ask('x')
    expect(problem).toBe(state === 'ready' ? null : state)
    expect(started()).toHaveLength(state === 'ready' ? 1 : 0)
  },
)

test('a search of the web that failed is no other tool: the answer stays', async () => {
  make({ SEARCH: 'web-failed' })
  expect((await ask('x')).problem).toBeNull()
})

test('a version that doesn’t know a setting it is limited with isn’t asked again', async () => {
  make({ SEARCH: 'strict' })
  expect(await search.state()).toBe('ready')
  expect((await ask('x')).problem).toBe('cant_limit')
  expect(await search.state()).toBe('cant_limit')
  expect((await ask('x')).problem).toBe('cant_limit')
  expect(started()).toHaveLength(1)
})

test('a newer version is only told the names it knows', async () => {
  make({ CODEX_VERSION: '0.171.0', HELP: wholeHelp(), FEATURES: `${ALL_OFF} something_new` })
  expect((await ask('x')).problem).toBeNull()
  const { args } = started()[0]!
  expect(args.filter((_, index) => args[index - 1] === '--disable')).not.toContain('something_new')
})

test('while Score holds all agent work nothing is asked or started', async () => {
  make({}, { frozen: () => 'Held.' })
  expect(await search.state()).toBe('unknown')
  expect((await ask('x')).problem).toBe('unknown')
  expect(started()).toEqual([])
})

/** The help of 0.160.1 with the two options that Score's excerpt of it leaves out. */
function wholeHelp(): string {
  const file = join(dir, 'help.txt')
  const known = readFileSync(join(FAKE_CLI, '..', 'help', 'codex.txt'), 'utf8')
  writeFileSync(
    file,
    `${known.trimEnd()}\n\n      --ephemeral\n          x\n\n      --disable <FEATURE>\n          x\n\n      --strict-config\n          x\n`,
  )
  return file
}
