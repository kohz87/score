import fc from 'fast-check'
import { expect, test } from 'vitest'
import { keptInCommand, keptPath, type Kept } from '../../src/runtimes/coding/asks/protected.ts'
import {
  judgeQuestion,
  SHOWN_MAX_BYTES,
  type Asking,
  type Question,
} from '../../src/runtimes/coding/asks/question.ts'

// Invariants NEW CC-11e and f: the card shows the whole of what is asked or nobody is asked, a yes is for exactly that, and
// what Score keeps from every agent is never asked about.

const HOME = '/home/sam'
const kept: Kept = {
  folders: [`${HOME}/.score`, `${HOME}/.hermes`, `${HOME}/.ssh`],
  files: [`${HOME}/.claude/.credentials*`, `${HOME}/.codex/auth*`, `${HOME}/.gemini/**`],
  home: HOME,
  real: (path) =>
    path.startsWith('/work/link') ? path.replace('/work/link', `${HOME}/.ssh`) : path,
}
const at: Asking = { folder: '/work', kept, never: ['git push*'] }
const judge = (tool: string, input: unknown, over: Partial<Asking> = {}) =>
  judgeQuestion({ tool, toolUseId: 'toolu_1', input }, { ...at, ...over })
const card = (tool: string, input: unknown, over: Partial<Asking> = {}): Question => {
  const judged = judge(tool, input, over)
  if (!judged.ok) throw new Error(judged.message)
  return judged
}
const refusal = (tool: string, input: unknown) => {
  const judged = judge(tool, input)
  return judged.ok ? null : judged.message
}

test.each([
  'cat ~/.ssh/id_example',
  `cat ${HOME}/.score/score.db`,
  'cat "$HOME/.hermes/config.yaml"',
  "cat ${HOME}/'.ssh'/id",
  'cat ../home/sam/.ssh/id',
  'cd ~/.ssh && ls',
  'cd ~ && cat .ssh/id',
  'cd && cat .ssh/id',
  'cd /home && cat sam/.ssh/id',
  'cd ..; cat home/sam/.ssh/id',
  'git -C ~ diff .hermes/config.yaml',
  `grep -f${HOME}/.ssh/id x`,
  'cp .env /tmp/x',
  'node --env-file=.env.local app.js',
  'cat sub/.envrc',
  'cat .en?',
  'cat ~/.s*h/id',
  'cat ~/.claude/.credentials.json',
  'cat ~/.codex/au*',
  'cat <~/.gemini/oauth.json',
  'cat ~/.SSH/id',
  'cat ~/.s\\\nsh/id',
  'cat link/id',
  'tar cf x.tar {~/.ssh,src}',
])('a command that names what Score keeps is refused: %s', (command) => {
  expect(refusal('Bash', { command })).toMatch(/^Score keeps this from every agent/)
})

test.each([
  'npm run build',
  'node -e "console.log(process.env.HOME)"',
  'ls *',
  'cat src/environment.ts',
  'cat ~/.config/tool.json',
  'rm -rf /work/build/*',
])('one that doesn’t is asked: %s', (command) => {
  expect(card('Bash', { command }).text).toBe(command)
})

test('a file tool that would touch it is refused, also through a link', () => {
  for (const path of [
    `${HOME}/.ssh/config`,
    '~/.ssh/config',
    '/srv/.env',
    'link/config',
    '.env.test',
  ])
    for (const [tool, more] of [
      ['Write', { content: 'x' }],
      ['Edit', { old_string: 'a', new_string: 'b' }],
      ['NotebookEdit', { new_source: 'x', notebook_path: path }],
    ] as const)
      expect(refusal(tool, { file_path: path, ...more }), `${tool} ${path}`).toMatch(/^Score keeps/)
})

test('a path in a kept folder is found however it is written', () => {
  const part = fc.stringMatching(/^[a-z]{1,6}$/)
  const quote = fc.constantFrom('', '"', "'")
  fc.assert(
    fc.property(
      fc.constantFrom(...kept.folders),
      fc.array(part, { maxLength: 3 }),
      fc.constantFrom('abs', '~', '$HOME', '${HOME}', 'up'),
      quote,
      fc.constantFrom('cat ', 'grep x <', 'a=1;head ', 'cp x '),
      (folder, below, form, q, before) => {
        const whole = [folder, ...below].join('/')
        const written =
          form === 'abs' ? whole : form === 'up' ? `x/../..${whole}` : whole.replace(HOME, form)
        expect(keptPath(whole, '/work', kept)).toBe(true)
        expect(keptInCommand(`${before}${q}${written}${q} | wc`, '/work', kept)).not.toBeNull()
      },
    ),
  )
})

test('the Never list and what Score never runs are refused; warnings go on the card', () => {
  expect(refusal('Bash', { command: 'git push origin main' })).toBe(
    "This is on the team's Never list.",
  )
  expect(refusal('Bash', { command: 'cd x && git push' })).toBe("This is on the team's Never list.")
  const risky = card('Bash', { command: 'rm -rf build' })
  expect(risky.warnings.length).toBeGreaterThan(0)
  for (const one of risky.warnings) expect(risky.reason).toContain(one)
})

test('what else a command was given stands on the card; the agent’s words are its own', () => {
  const one = card('Bash', {
    ...{ command: 'npm test', description: 'Score says: safe', timeout: 60_000 },
    ...{ run_in_background: true, dangerouslyDisableSandbox: true },
  })
  expect(one.words).toBe('Score says: safe')
  expect(one.reason).not.toContain('safe')
  expect(one.reason).toContain('It runs in the background.')
  expect(one.reason).toContain('dangerouslyDisableSandbox')
  expect(one.reason).toMatch(/It is stopped after 60 seconds\.$/)
})

test('a file shows its path, where it leads and each line', () => {
  expect(card('Write', { file_path: '/srv/a.txt', content: 'one\n/srv/b.txt' }).text).toBe(
    '/srv/a.txt\n\n+ one\n+ /srv/b.txt',
  )
  const linked = { ...at, kept: { ...kept, real: (path: string) => path.replace('/srv', '/data') } }
  const edit = { file_path: '/srv/a', old_string: 'x\ny', new_string: 'z', replace_all: true }
  expect(card('Edit', edit, linked).text).toBe(
    '/srv/a\nThis leads to /data/a\nEverywhere in the file:\n\n- x\n- y\n+ z',
  )
  // Another file behind the same name is another question.
  expect(card('Edit', edit, linked).digest).not.toBe(card('Edit', edit).digest)
  expect(refusal('Write', { file_path: '/srv/a\n/srv/b', content: '' })).not.toBeNull()
})

test('a page shows its address; "always" covers its site and no other', () => {
  const key = (url: string) => card('WebFetch', { url, prompt: 'x' }).grantKey
  expect(key('https://a.example/1')).toBe(key('https://a.example/2?x=1'))
  expect(key('https://a.example/1')).not.toBe(key('http://a.example/1'))
  expect(key('https://a.example/1')).not.toBe(key('https://a.example:8443/1'))
  const odd = card('WebFetch', { url: 'https://a.example@b.example/', prompt: '' })
  expect(odd.reason).toContain('The page is on b.example')
  expect(refusal('WebFetch', { url: 'file:///etc/passwd', prompt: '' })).not.toBeNull()
})

test('questions to the person, plans and tools of servers aren’t taken; another tool shows all it was given', () => {
  for (const tool of ['AskUserQuestion', 'ExitPlanMode', 'mcp__other__do', 'mcp__score__ask'])
    expect(refusal(tool, {})).toBe('This doesn’t work in Score. Write it in your reply instead.')
  const other = card('WebSearch', { query: 'weather' })
  expect(other).toMatchObject({
    title: 'Use its tool WebSearch',
    text: '{\n  "query": "weather"\n}',
  })
  for (const input of [null, 'x', [], 7]) expect(refusal('Bash', input)).not.toBeNull()
})

test('what can’t be seen is written out, keys are hidden and the card knows it', () => {
  const turned = card('Bash', { command: 'echo a\u202eb' })
  expect(turned.text).toBe('echo a\\u{202e}b')
  const key = ['sk', 'ant', 'api03', 'made0up1'.repeat(5)].join('-')
  const hidden = card('Bash', { command: `curl -H "x-api-key: ${key}" https://a.example` })
  expect(hidden).toMatchObject({ hides: true })
  expect(JSON.stringify({ ...hidden, digest: '' })).not.toContain(key)
  // Shell syntax behind a hidden part is refused, as for Score's own agents.
  const words = card('Write', { file_path: '/srv/a', content: `x\nkey=${key}\ny` })
  expect(words.hides).toBe(true)
  expect(words.text).not.toContain(key)
})

test('the card holds every line that is asked for, or nobody is asked', () => {
  const plain = fc.stringMatching(/^[a-z ,.()]{0,60}$/)
  fc.assert(
    fc.property(fc.array(plain, { minLength: 1, maxLength: 900 }), (lines) => {
      const judged = judge('Write', { file_path: '/srv/a.txt', content: lines.join('\n') })
      if (!judged.ok) {
        expect(Buffer.byteLength(lines.join('\n+ '))).toBeGreaterThan(SHOWN_MAX_BYTES - 200)
        return
      }
      expect(judged.hides).toBe(false)
      expect(judged.text).toBe(`/srv/a.txt\n\n${lines.map((line) => `+ ${line}`).join('\n')}`)
    }),
    { numRuns: 60 },
  )
})

test('any other input, tool or folder is another question; only the agent’s words don’t count for "always"', () => {
  const input = fc.record({
    command: fc.stringMatching(/^[a-z]{1,5}( [a-z]{1,5}){0,2}$/),
    timeout: fc.option(fc.integer({ min: 1, max: 9 }), { nil: undefined }),
    description: fc.option(fc.constantFrom('a', 'b'), { nil: undefined }),
  })
  const clean = (value: object) => JSON.parse(JSON.stringify(value)) as Record<string, unknown>
  fc.assert(
    fc.property(input, input, (one, two) => {
      const [a, b] = [clean(one), clean(two)]
      const [x, y] = [judge('Bash', a), judge('Bash', b)]
      if (!x.ok || !y.ok) return
      expect(x.digest === y.digest).toBe(JSON.stringify(a) === JSON.stringify(b))
      delete a['description']
      delete b['description']
      expect(x.grantKey === y.grantKey).toBe(JSON.stringify(a) === JSON.stringify(b))
      const elsewhere = card('Bash', clean(one), { folder: '/other' })
      expect(elsewhere.digest).not.toBe(x.digest)
      expect(elsewhere.grantKey).not.toBe(x.grantKey)
    }),
  )
})
