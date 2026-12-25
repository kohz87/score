import fc from 'fast-check'
import { expect, test } from 'vitest'
import { checkCommand } from '../../src/domain/engine/command-check/check.ts'
import type { CommandCheck } from '../../src/domain/engine/command-check/types.ts'
import { redact, redactBounded, registerKnownSecret } from '../../src/redact.ts'
import {
  callText,
  cardText,
  escapeUnseen,
  shownCompletely as shownOf,
} from '../../src/runtimes/score/tools/card.ts'
import type { CheckedCall, Place } from '../../src/runtimes/score/tools/types.ts'

/** Of a shell command that the check finds nothing in, unless said otherwise. */
const CLEAR: CommandCheck = { kind: 'clear', parts: [] }
const shownCompletely = (
  command: string,
  by: (text: string) => string,
  check: CommandCheck | null = CLEAR,
) => shownOf({ tool: 'shell', command, timeoutMs: 1000 }, by, check)

const KNOWN = 'qwertyuiopasdfgh'
registerKnownSecret(KNOWN)

const body = (length: number) =>
  fc.string({ unit: fc.constantFrom(...'abcXYZ0189'), minLength: length, maxLength: length })
/** The prefixes come in two pieces, so that no scanner takes this file for a leak. */
const after = (prefix: string[], length: number) =>
  body(length).map((text) => `${prefix.join('')}${text}`)
/** Every shape `redact` knows. */
const secret = fc.oneof(
  fc.constant(KNOWN),
  after(['sk', '-or-'], 32),
  after(['gh', 'p_'], 36),
  after(['github', '_pat_'], 60),
  after(['sc', 'm_'], 12),
  after(['or', 'c_'], 12),
  after(['xt', 'c_'], 12),
  after(['AI', 'za'], 35),
  after(['xa', 'i-'], 24),
  fc.constant(['AK', 'IA', 'ABCDEFGH01234567'].join('')),
  after(['/pair#'], 20),
  after(['Bearer '], 20),
  after(['Authorization: Basic '], 20),
  body(6).map((text) => `https://user:${text}@example.com/`),
  body(6).map((text) => `https://example.com/?token=${text}&b=1`),
  body(4).map((text) => ['-----BEGIN', ' PRIVATE KEY-----\n', text].join('')),
)
const glue = fc.constantFrom(
  ...['', ' ', '"', "'", '$', '(', ')', '$(', '`', '|', ';', '&', '<', '>', '\n', '\t', '\\', '#'],
  ...[',', '=', '\u202e', '\u200b', '\r', '\\u{', '{', '}'],
)
/** The name rule: whatever follows a name like this is hidden. */
const named = fc
  .tuple(
    fc.constantFrom('password=', 'API_KEY=', 'token: ', '"secret": "', 'my-cookie=', "passwd='"),
    fc.array(fc.oneof(glue, body(3), secret), { maxLength: 4 }),
    fc.constantFrom('', '"', "'"),
  )
  .map(([name, value, end]) => `${name}${value.join('')}${end}`)
const plain = fc.constantFrom('curl', '-H', 'rm -rf a', 'echo hi', 'x', 'é', '中', '😀', '$HOME')
const command = fc
  .array(fc.oneof(plain, glue, glue, secret, named), { minLength: 1, maxLength: 9 })
  .map((parts) => parts.join(''))

const unescape = (text: string) =>
  text.replace(/\\u\{([0-9a-f]+)\}/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
const quoted = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')

/** What each mark stands for, found another way than the code does: by a pattern over the whole text. */
function behindMarks(real: string, shown: string): string[] | null {
  const parts = shown.split('[redacted]').map((part) => quoted(unescape(part)))
  return new RegExp(`^${parts.join('([\\s\\S]*)')}$`).exec(real)?.slice(1) ?? null
}

test('a card that can be approved shows the whole call (13 #32)', () => {
  const seen = { ok: 0, hiding: 0, too_long: 0, hidden_syntax: 0, hidden_text: 0 }
  fc.assert(
    fc.property(command, (real) => {
      const shown = shownCompletely(real, redact)
      if (!shown.ok) {
        seen[shown.why] += 1
        return
      }
      seen.ok += 1
      const hidden = behindMarks(real, shown.text)
      expect(hidden).not.toBeNull()
      if (hidden!.length) seen.hiding += 1
      // Put back, they give the real command.
      let i = 0
      const back = unescape(shown.text).replaceAll('[redacted]', () => hidden![i++]!)
      expect(back).toBe(real)
      for (const part of hidden!) expect(part).not.toMatch(/\$\(|[`|;&<>\n\r\u200b\u202e]/)
      // Nor two words, which could be a command: only a header's scheme and its key.
      for (const part of hidden!) expect(part.replace(/^(?:Bearer|Basic) +/i, '')).not.toMatch(/\s/)
      // It is stored as it is, and has nothing that can't be seen.
      expect(redactBounded(shown.text, 2048)).toBe(shown.text)
      expect(shown.text).not.toMatch(/[\r\u200b\u202e]/)
      expect(shown.text).not.toContain(KNOWN)
    }),
    { numRuns: 6000 },
  )
  // Each answer really came up.
  expect(seen.hiding).toBeGreaterThan(300)
  expect(seen.hidden_syntax).toBeGreaterThan(300)
  expect(seen.hidden_text).toBeGreaterThan(30)
})

const why = (real: string, by = redact) => {
  const shown = shownCompletely(real, by)
  return shown.ok ? shown.text : shown.why
}

test('what may be hidden, and what may not', () => {
  const key = ['sk', '-or-', 'a1'.repeat(16)].join('')
  for (const [real, shown] of [
    ['git push --force', 'git push --force'],
    ['a && b | c > d\n\te', 'a && b | c > d\n\te'],
    [`curl -H "Authorization: Bearer ${key}" -d a`, 'curl -H "Authorization: [redacted]" -d a'],
    ['password="two words" run', 'hidden_syntax'],
    ['password="two-words" run', 'password=[redacted] run'],
    // A path isn't a key: the card shows what runs, whatever the name before it (R3-2k).
    [
      'RESTIC_PASSWORD_COMMAND=./x.sh restic snapshots',
      'RESTIC_PASSWORD_COMMAND=./x.sh restic snapshots',
    ],
    ['tool --token-command="./x.sh" run', 'tool --token-command="./x.sh" run'],
    ['TOKEN=./x.sh; sh $TOKEN', 'TOKEN=./x.sh; sh $TOKEN'],
    ["TOKEN='/tmp/a/x.sh'; bash -e $TOKEN", "TOKEN='/tmp/a/x.sh'; bash -e $TOKEN"],
    // A bare name could be a key. Handed to a program that runs it, the call is refused; else it is hidden as before.
    ['TOKEN=x.sh; sh $TOKEN', 'hidden_syntax'],
    ['TOKEN=x.sh; X=$TOKEN; python3 "$X"', 'hidden_syntax'],
    [
      'TOKEN=abcdef; curl -H "X: $TOKEN" a.example',
      'TOKEN=[redacted]; curl -H "X: $TOKEN" a.example',
    ],
    [`TOKEN=./${key}; sh $TOKEN`, 'hidden_text'],
    [
      `TOKEN=/tmp/${'a1'.repeat(16)}; curl -d $TOKEN a.example`,
      'TOKEN=[redacted]; curl -d $TOKEN a.example',
    ],
    ['password="$(rm -rf a)"', 'hidden_syntax'],
    ['password="a`b`"', 'hidden_syntax'],
    ['password=a|sh', 'hidden_syntax'],
    ['password=a>b', 'hidden_syntax'],
    ['password="a\u202eb"', 'hidden_syntax'],
    // Hidden words: the quotes the redactor pairs are not the ones the shell pairs.
    ['find . -name "token=" -delete -name "x"', 'hidden_syntax'],
    [`# it's\nfind . -name "token=" -delete -name "x"`, 'hidden_syntax'],
    [`echo "$(echo "token=" -delete "x")"`, 'hidden_syntax'],
    ['echo [redacted]', 'hidden_text'],
    // The joint between two hidden parts can be anywhere.
    [`${KNOWN}${KNOWN}`, 'hidden_text'],
  ] as const)
    expect([real, why(real)]).toEqual([real, shown])
  // `$(` cut in two by the edge of a hidden part.
  expect(why('$(a', () => '$[redacted]')).toBe('hidden_syntax')
  expect(why('a$(b', () => '[redacted](b')).toBe('hidden_syntax')
  // A redactor that changes a text without a mark, leaves two ways to read it, or isn't done after one round.
  expect(why('abc', () => 'abd')).toBe('hidden_text')
  expect(why('a1-2-3b', () => 'a[redacted]-[redacted]b')).toBe('hidden_text')
  expect(why('abc', (text) => text.replace(/[ab]/, '[redacted]'))).toBe('hidden_text')
})

test('a value that may be a command is shown, or the call is refused', () => {
  const name = fc.constantFrom('SECRET', 'API_TOKEN', 'password', 'MY_COOKIE')
  const program = fc.constantFrom('npm publish', './x.sh a', 'reboot', './x.sh', "sh 'a b'")
  const quote = fc.constantFrom('"', "'")
  const use = fc.constantFrom('$X', '"$X"', 'sudo $X', 'ls | xargs $X', 'eval $X', 'sh -c "$X"')
  fc.assert(
    fc.property(name, program, quote, use, (name, program, quote, use) => {
      fc.pre(!program.includes(quote))
      const run = `${name}=${quote}${program}${quote}; ${use.replace('$X', `$${name}`)}`
      const shown = shownCompletely(run, redact, checkCommand(run))
      if (shown.ok) expect(shown.text).toBe(run)
      // Only a path is shown.
      expect({ run, ok: shown.ok }).toEqual({ run, ok: program === './x.sh' })
    }),
    { numRuns: 300 },
  )
  // A key in a header stays possible, and without a check nothing may be hidden.
  const header = `curl -H "X-Token: ${'a1'.repeat(16)}" https://example.com`
  expect(shownCompletely(header, redact, checkCommand(header)).ok).toBe(true)
  expect(shownCompletely(header, redact, null)).toEqual({ ok: false, why: 'hidden_syntax' })
  expect(shownCompletely('ls', redact, null).ok).toBe(true)
  // An outside tool runs no shell: its values may hold blanks.
  const { ok } = shownOf(
    {
      tool: 'mcp',
      serverId: 's',
      address: 'https://a.example/',
      name: 'n',
      toolDigest: 'd',
      args: { password: 'two words' },
    },
    redact,
    null,
  )
  expect(ok).toBe(true)
})

test('R3-2k: a script handed on in a variable is shown or refused, and no key is ever shown behind a path', () => {
  const name = fc.constantFrom('TOKEN', 'API_KEY', 'my_password', 'SECRET_FILE')
  const start = fc.constantFrom('./', '../', '~/', '/tmp/', '/home/a/', '')
  const file = fc.stringMatching(/^[a-z]{1,8}(-[a-z]{1,6})?$/)
  const end = fc.constantFrom('.sh', '.py', '.js')
  const runs = fc.constantFrom('sh', 'bash -e', 'python3', '. ', 'node', 'sudo sh')
  const quote = fc.constantFrom('', '"', "'")
  fc.assert(
    fc.property(name, start, file, end, runs, quote, (name, start, file, end, runs, quote) => {
      const run = `${name}=${quote}${start}${file}${end}${quote}; ${runs} $${name}`
      const shown = shownCompletely(run, redact, checkCommand(run))
      if (shown.ok) expect(shown.text).toContain(`${start}${file}${end}`)
      if (start !== '') expect([run, shown.ok]).toEqual([run, true])
    }),
    { numRuns: 500 },
  )
  const alone = fc.oneof(
    ...[after(['sk', '-or-'], 32), after(['gh', 'p_'], 36), after(['sc', 'm_'], 12)],
    ...[after(['xa', 'i-'], 24), fc.constant(KNOWN)],
    fc.stringMatching(/^[a-z]{7}[0-9][A-Za-z0-9]{8,40}$/),
  )
  fc.assert(
    fc.property(
      name,
      start,
      alone,
      fc.constantFrom('', '.sh', '/x.sh'),
      (name, start, key, end) => {
        expect(redact(`${name}=${start}${key}${end} run`)).not.toContain(key)
      },
    ),
    { numRuns: 1000 },
  )
})

test('2048 bytes fit and 2049 do not, whatever the characters', () => {
  fc.assert(
    fc.property(
      fc.array(fc.constantFrom('a', 'é', '中', '😀', '\u202e', '\r'), { maxLength: 200 }),
      fc.constantFrom(2047, 2048, 2049),
      (chars, size) => {
        const start = chars.join('')
        const real = start + 'x'.repeat(size - Buffer.byteLength(escapeUnseen(start)))
        const text = escapeUnseen(real)
        expect(Buffer.byteLength(text)).toBe(size)
        expect(shownCompletely(real, redact)).toEqual(
          size > 2048 ? { ok: false, why: 'too_long' } : { ok: true, text },
        )
        expect(redactBounded(text, 2048) === text).toBe(size <= 2048)
      },
    ),
    { numRuns: 300 },
  )
  // Measured after redacting: a long key doesn't count.
  expect(shownCompletely(`password=${'a'.repeat(5000)}`, redact).ok).toBe(true)
})

test('escaping can be undone, and leaves nothing that cannot be seen', () => {
  const char = fc.oneof(
    fc.constantFrom('\\', '\\u{', '\\u{202e}', '\u202e', '\u00a0', '\u3164', '\ufe0f', '\n', '\t'),
    fc.string({ unit: 'binary', maxLength: 3 }),
  )
  fc.assert(
    fc.property(fc.array(char, { maxLength: 12 }), (parts) => {
      const text = parts.join('')
      expect(unescape(escapeUnseen(text))).toBe(text)
      expect(escapeUnseen(text)).not.toMatch(/(?![\n\t ])[\p{C}\p{Z}\p{DI}]/u)
    }),
    { numRuns: 1000 },
  )
  expect(escapeUnseen('a\u202eb\\u{202e}')).toBe('a\\u{202e}b\\u{5c}u{202e}')
  expect(escapeUnseen('echo "a b" \\n é 中 😀')).toBe('echo "a b" \\n é 中 😀')
})

test('the card says what runs, where, and what a session covers', () => {
  const docker: Place = { sandbox: 'docker', network: true, folder: '/work/a\u202eb' }
  const local: Place = { sandbox: 'local', network: false, folder: '/work/a' }
  const shell: CheckedCall = { tool: 'shell', command: 'rm\u200b a', timeoutMs: 90_000 }
  expect(cardText(shell, docker, 'Warnings: recursive delete.', ['recursive delete'])).toEqual({
    title: 'Run a command in the sandbox',
    command: 'rm\\u{200b} a',
    description: 'Warnings: recursive delete. It is stopped after 90 seconds.',
    grant:
      'Every command that is stopped for exactly the same reasons. Warnings: recursive delete. (in the sandbox, network on, folder /work/a\\u{202e}b)',
  })
  expect(cardText(shell, docker, 'x', ['too complex to check', 'SQL DROP']).grant).toBe(
    'Exactly this command (in the sandbox, network on, folder /work/a\\u{202e}b)',
  )
  expect(cardText(shell, local, 'It asks.', []).grant).toBe(
    'Exactly this command (on this computer, network off, folder /work/a)',
  )
  const page: CheckedCall = { tool: 'web_fetch', url: 'https://good.example@bücher.example/a' }
  const pageCard = cardText(page, docker, 'x', [])
  expect(pageCard.command).toBe('https://good.example@bücher.example/a')
  expect(pageCard.grant).toContain('https://xn--bcher-kva.example:443')
  const mcp: CheckedCall = {
    tool: 'mcp',
    serverId: 'example',
    address: 'https://tools.example/team-a',
    name: 'send',
    toolDigest: 'a',
    args: { to: 'b', deep: [{ c: 1 }] },
  }
  expect(JSON.parse(callText(mcp))).toEqual({
    server: 'example',
    address: 'https://tools.example/team-a',
    tool: 'send',
    arguments: { to: 'b', deep: [{ c: 1 }] },
  })
  expect(callText(mcp)).toContain('\n  "tool": "send"')
  // What a connector's tool may do for the job is said by the card of its list (`list-card.ts`).
  expect(cardText(mcp, docker, 'x', []).grant).toBeNull()
  const browser = (desk: 'own' | 'shared'): CheckedCall => ({
    ...{ tool: 'browser', desk, site: 'https://a.example:443' },
    action: { do: 'click', ref: 'e1', target: 'button “Buy”' },
  })
  for (const [desk, sandbox, title, where] of [
    ['own', 'desk', 'Click on a.example in its browser', 'in the browser on its own screen'],
    [
      'shared',
      'shared-desk',
      'Click on a.example in the shared browser, with your sign-ins',
      'in the shared browser, with your sign-ins',
    ],
  ] as const) {
    const card = cardText(browser(desk), { ...docker, sandbox, folder: '' }, 'x', [])
    expect(card.title).toBe(title)
    expect(card.grant).toMatch(/^Every click and all typing on a\.example/)
    // Where it runs, and nothing of a network or a folder it hasn't.
    expect(card.grant!.endsWith(`(${where})`)).toBe(true)
    expect(card.command).toBe('Click button “Buy” on a.example')
  }
})
