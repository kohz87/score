import fc from 'fast-check'
import { expect, test } from 'vitest'
import '../helpers/fast-check-seed.ts'
import { PROJECT_SETTINGS_BELOW } from '../../src/runtimes/coding/asks/protected.ts'
import { claudeWriteRules } from '../../src/runtimes/coding/claude.ts'
import { at, card, HOME, judge, kept, refusal } from './coding-ask-question-helpers.ts'

// Bugs NEW CC-11c to g: what a yes must not open. Settings that decide what is asked, a tool with another name, a folder
// further down, and a script that the agent changes after the yes.

const KEPT = /^Score keeps this from every agent/
const FILE_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Unheard']
const file = (tool: string, path: string) =>
  tool === 'NotebookEdit'
    ? { notebook_path: path, new_source: 'x' }
    : tool === 'MultiEdit'
      ? { file_path: path, edits: [{ old_string: 'a', new_string: 'b' }] }
      : { file_path: path, content: 'x', old_string: 'a', new_string: 'b' }

const SETTINGS = [
  '.claude/settings.json',
  '.claude/settings.local.json',
  '.claude/hooks/pre.sh',
  // Each brings rights of its own that are never asked about (tried with 2.1.355).
  '.claude/skills/a/SKILL.md',
  '.claude/agents/a.md',
  '.claude/commands/a.md',
  '.mcp.json',
  '.codex/config.toml',
]

test('no tool writes the settings that decide what is asked, in any folder and however the path is written', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...SETTINGS),
      fc.constantFrom(
        '',
        '/work/',
        '/srv/other/',
        './',
        'sub/',
        '../',
        '../../',
        '/work/x/../',
        '~/p/',
      ),
      fc.constantFrom('', '"', "'"),
      fc.constantFrom('echo x > ', 'cp a ', 'tee ', 'rm -f ', 'cat a >>'),
      (setting, before, quote, verb) => {
        const path = `${before}${setting}`
        for (const tool of FILE_TOOLS) expect(refusal(tool, file(tool, path)), tool).toMatch(KEPT)
        expect(refusal('Bash', { command: `${verb}${quote}${path}${quote}` })).toMatch(KEPT)
      },
    ),
  )
  for (const path of [
    `${HOME}/.claude/settings.json`,
    '~/.claude/CLAUDE.md',
    '~/.claude.json',
    '~/.codex/config.toml',
    '/srv/desks/a/Cookies',
  ])
    for (const tool of FILE_TOOLS) expect(refusal(tool, file(tool, path)), path).toMatch(KEPT)
})

test.each([
  'cd .claude && echo x > settings.json',
  'cd .claude/skills && cat x > ../settings.json',
  'cp -r tpl/.claude .',
  'mv x .claude',
  'cp x .claude/sett*.json',
  'cp x .claude/{a,settings}.json',
  'ln -s ~/.claude y',
  'echo x > ~/.claude.json',
])('a command that names them is refused: %s', (command) => {
  expect(refusal('Bash', { command })).toMatch(KEPT)
})

test('a project’s notes are an ordinary file, and settings and skills may be read', () => {
  for (const path of ['CLAUDE.md', 'settings.json', 'src/skills/a/SKILL.md'])
    expect(refusal('Write', file('Write', `/srv/p/${path}`)), path).toBeNull()
  for (const path of ['.claude/settings.json', '.claude/skills/a/SKILL.md'])
    expect(refusal('Read', { file_path: `/srv/p/${path}` })).toBeNull()
  expect(refusal('Read', { file_path: '~/.claude/CLAUDE.md' })).toBeNull()
  expect(refusal('Read', { file_path: '~/.ssh/id_example' })).toMatch(KEPT)
  expect(refusal('Read', { file_path: '/srv/desks/a/Cookies' })).toMatch(KEPT)
  expect(refusal('Bash', { command: 'cat src/settings.json skills/a/SKILL.md' })).toBeNull()
})

test('the program’s own rules name the same files for every tool that writes, and take away no reading', () => {
  const rules = claudeWriteRules({ folders: ['/srv/desks'], settings: kept.settings })
  for (const tool of ['Edit', 'Write', 'NotebookEdit'])
    for (const path of [
      ...PROJECT_SETTINGS_BELOW,
      `${HOME}/.claude/**`,
      `${HOME}/.claude.json`,
      '/srv/desks/**',
    ])
      expect(rules).toContain(`${tool}(/${path})`)
  expect(PROJECT_SETTINGS_BELOW).toEqual(expect.arrayContaining(['/**/.claude', '/**/.claude/**']))
  expect(rules.filter((rule) => !/^(?:Edit|Write|NotebookEdit)\(\/\//.test(rule))).toEqual([])
  expect(rules.join()).not.toContain('CLAUDE.md')
})

test('a relative path to a kept file is found from any folder below', () => {
  const folder = `${HOME}/projects/site`
  fc.assert(
    fc.property(
      fc.constantFrom('.ssh/id_example', '.score/score.db', '.hermes/x', '.claude/settings.json'),
      fc.integer({ min: 2, max: 7 }),
      fc.constantFrom('cat ', 'cp ', 'head -1 <'),
      (secret, ups, verb) => {
        const path = `${'../'.repeat(ups)}${secret}`
        expect(refusal('Bash', { command: `${verb}${path}` }, { folder })).toMatch(KEPT)
        expect(refusal('Write', { file_path: path, content: '' }, { folder })).toMatch(KEPT)
      },
    ),
  )
  expect(refusal('Bash', { command: 'cat ../../notes/id_example' }, { folder })).toBeNull()
})

test('a command is judged as one whatever the tool is called', () => {
  for (const tool of ['Monitor', 'PowerShell', 'Skill', 'Anything']) {
    expect(refusal(tool, { command: 'git push origin main' })).toBe(
      "This is on the team's Never list.",
    )
    expect(refusal(tool, { command: 'cat ~/.ssh/id_example' })).toMatch(KEPT)
    const one = card(tool, { command: 'rm -rf build' })
    expect(one.title).toBe('Run a command on this computer')
    expect(one.reason).toContain(`Its tool ${tool} runs it.`)
    expect(one.warnings.length).toBeGreaterThan(0)
    expect(one.digest).not.toBe(card('Bash', { command: 'rm -rf build' }).digest)
  }
})

test('a tool Score doesn’t know says so, shows its whole input, and is refused for what it names', () => {
  const odd = card('Teleport', { where: 'x', deep: { list: ['a', 'b'] } })
  expect(odd.reason).toMatch(/^Score doesn’t know this tool/)
  expect(JSON.parse(odd.text)).toEqual({ where: 'x', deep: { list: ['a', 'b'] } })
  expect(card('WebSearch', { query: 'git push says no' }).reason).toMatch(/^Claude Code asks/)
  const wrap = fc.constantFrom<(text: string) => unknown>(
    (text) => ({ script: text }),
    (text) => ({ a: { b: [{ c: text }] } }),
    (text) => ({ args: text.split(' ') }),
    (text) => ({ [text]: 1 }),
  )
  fc.assert(
    fc.property(wrap, fc.stringMatching(/^[A-Z][a-z]{3,8}X$/), (put, tool) => {
      expect(refusal(tool, put('git push origin'))).toBe("This is on the team's Never list.")
      expect(refusal(tool, put(`cat ${HOME}/.ssh/id`))).toMatch(KEPT)
      expect(refusal(tool, put('hello there'))).toBeNull()
    }),
  )
})

test('what Glob looks for is judged from the folder it looks in', () => {
  for (const input of [
    { pattern: `${HOME}/.ssh/*` },
    { pattern: '*', path: '~/.ssh' },
    { pattern: '.ssh/*', path: HOME },
    { pattern: '../.ssh/*', path: `${HOME}/x` },
  ])
    expect(refusal('Glob', input), JSON.stringify(input)).toMatch(KEPT)
  expect(refusal('Glob', { pattern: '/opt/**/*.ts' })).toBeNull()
})

test('“~” in a file’s path is the home folder, on the card as in the rules', () => {
  expect(card('Write', { file_path: '~/.bashrc', content: 'x' }).text).toBe(
    `${HOME}/.bashrc\n\n+ x`,
  )
  const real = (path: string) => path.replace(`${HOME}/notes`, '/data/notes')
  const linked = { kept: { ...kept, real } }
  for (const [tool, input] of [
    ['NotebookEdit', file('NotebookEdit', '~/notes/a.ipynb')],
    ['MultiEdit', file('MultiEdit', '~/notes/a')],
    ['Read', { file_path: '~/notes/a' }],
  ] as const) {
    expect(card(tool, input, linked).text).toContain('leads to /data/notes/a')
    expect(card(tool, input, linked).digest).not.toBe(card(tool, input).digest)
  }
})

test.each([
  ...[
    'sh x.sh',
    './x.sh',
    'bash -e x.sh',
    'node x.js',
    'FOO=1 python3 -u x.py',
    'source x.sh',
    '. ./x',
  ],
  ...['npm test', 'pnpm run build', 'yarn', 'make', 'npx vitest', 'cargo test', 'pytest', 'just x'],
  ...[
    'cd sub && sh x.sh',
    'env A=1 sh x.sh',
    'timeout 5 ./x.sh',
    'sudo sh x.sh',
    'echo $(sh x.sh)',
  ],
  ...[
    'cat x | sh',
    'sh < x.sh',
    'bash -c "sh x.sh"',
    'python -m tool',
    'node -r ./a x.js',
    '(./x.sh)',
  ],
  ...[
    'sh x.sh && sh y.sh',
    'if true; then ./x.sh; fi',
    'find . -exec sh x.sh {} +',
    'find . -exec ./x.sh {} +',
    'sh "$F"',
  ],
  ...[
    `node -e "require('./a')"`,
    'python -E x.py',
    'git commit -m x',
    "node x.js 'a",
    '/work/bin/x',
  ],
])('there is no “always” for what runs files the agent can change: %s', (command) => {
  const one = card('Bash', { command }, { never: [] })
  expect(one.grant).toBeNull()
  expect(one.reason).toContain('“Always for this job” isn’t offered')
})

test.each([
  ...[
    'ls -la',
    'rm -r build',
    'cat x.sh',
    'git status',
    'node -e "1+1"',
    'df -h',
    '/usr/bin/sh -c "ls"',
  ],
  ...['grep -r npm .', 'echo make', 'sh /opt/tool/x.sh'],
])('and there is one for what runs none: %s', (command) => {
  const one = card('Bash', { command })
  expect(one.grant).toBe('Exactly this command, in this folder')
  expect(one.reason).not.toContain('Always')
})

test('a yes to one script is a yes to what stood in it', () => {
  const holds = (content: string | null) => ({
    contentOf: (path: string) => (path === '/work/x.sh' ? content : null),
  })
  const digest = (command: string, content: string | null) =>
    card('Bash', { command }, holds(content)).digest
  for (const command of ['sh x.sh', './x.sh --fast', 'timeout 9 bash ./x.sh'])
    fc.assert(
      fc.property(fc.string(), fc.string(), (one, two) => {
        expect(digest(command, one) === digest(command, two)).toBe(one === two)
        expect(digest(command, one)).not.toBe(digest(command, null))
      }),
      { numRuns: 30 },
    )
  expect(card('Bash', { command: 'sh x.sh' }, holds('a')).reason).toContain('it isn’t run')
  // Not one file, or nobody can read it: then the card says that it can change.
  for (const command of ['sh x.sh; sh y.sh', 'cd a; sh x.sh', 'sh z.sh', 'npm test'])
    expect(card('Bash', { command }, holds('a')).reason).toContain('also before you answer')
})

test('a hostile command is judged in good time', () => {
  const began = performance.now()
  for (const command of [
    'cd ../a/b; cat '.repeat(2000),
    '../'.repeat(10_000),
    '{'.repeat(16_000),
    `sh ${'-x '.repeat(10_000)}`,
    `${"'a' ".repeat(8000)}`,
    `cat ${Array.from({ length: 4000 }, (_, i) => `a${i}/b`).join(' ')}`,
  ])
    judge('Bash', { command }, { folder: `${HOME}/a/b/c`, never: at.never })
  expect(performance.now() - began).toBeLessThan(10_000)
})
