import fc from 'fast-check'
import { expect, test } from 'vitest'
import { mayHoldKeys } from '../../../src/code/copies/keys-in.ts'

// Decision 241: a file for programs may hold a key unless every value in it is known to be harmless.

const json = (value: unknown) => mayHoldKeys('.mcp.json', JSON.stringify(value, null, 2))

test('settings with known values only are harmless', () => {
  expect(json({ permissions: { allow: ['Read', 'Bash(npm run test:*)', 'mcp__docs__search'], defaultMode: 'plan' }, model: 'opus' })).toBe(false) // prettier-ignore
  expect(json({ mcpServers: { docs: { command: 'npx', args: ['-y', '@example/docs'], env: { TOKEN: '${TOKEN}' } } } })).toBe(false) // prettier-ignore
  expect(json({ mcpServers: { docs: { type: 'http', url: 'http://localhost:3000/mcp' } } })).toBe(false) // prettier-ignore
  expect(mayHoldKeys('.codex/config.toml', 'model_reasoning_effort = "high"\n\n[tools]\nweb_search = true\n')).toBe(false) // prettier-ignore
})

test('any other word anywhere in settings is a doubt, wherever it stands', () => {
  // Capitals and digits: none of the words that Score knows.
  const secret = fc.stringMatching(/^[A-Z][a-z]{2,6}[0-9]{2}[A-Za-z0-9]{0,12}$/)
  const places = fc.constantFrom<(one: string) => unknown>(
    (one) => ({ env: { ANY: one } }),
    (one) => ({ headers: { 'X-Any': one } }),
    (one) => ({ args: ['--header', `Authorization: Bearer ${one}`] }),
    (one) => ({ args: ['run', '-e', `TOKEN=${one}`] }),
    (one) => ({ args: [`postgres://atlas:${one}@db.example.test/a`] }),
    (one) => ({ url: `https://example.test/mcp?api_key=${one}` }),
    (one) => ({ url: `http://localhost:1/${one}` }),
    (one) => ({ permissions: { allow: [`Bash(API_KEY=${one} npm test)`] } }),
    (one) => ({ permissions: { allow: [`Bash(npm test ${one})`] } }),
    (one) => ({ command: one }),
    (one) => ({ model: one }),
    (one) => [[{ deep: [one] }]],
  )
  fc.assert(
    fc.property(secret, places, (one, at) => {
      expect(json(at(one))).toBe(true)
    }),
    { numRuns: 300 },
  )
  expect(json({ env: { PIN: 123_456 } })).toBe(true)
})

test('what isn’t plain JSON or TOML is a doubt: the same name twice, a comment, a table in one line, another kind of file', () => {
  expect(mayHoldKeys('a.json', '{"model":"hunter2","model":"opus"}')).toBe(true)
  expect(mayHoldKeys('a.json', '{"model":"opus"} // hunter2')).toBe(true)
  expect(mayHoldKeys('a.json', '')).toBe(true)
  for (const line of [
    '# hunter2',
    'a = { b = "hunter2" }',
    'command = "hunter2"',
    '[a."hunter2"]',
    'bearer_token_env_var = "hunter2"',
    'pin = 1234',
    'model = "opus" # hunter2',
  ])
    // prettier-ignore
    expect(mayHoldKeys('.codex/config.toml', `model = "opus"\n${line}\n`), line).toBe(true)
  for (const name of ['.claude/hooks/a.sh', '.claude/statusline.py', 'none'])
    expect(mayHoldKeys(name, 'true\n')).toBe(true)
})

test('a value that begins with “$” is a variable only as its whole name, and only where Claude Code fills it in', () => {
  const env = (value: string) => ({ mcpServers: { docs: { env: { DB_PASSWORD: value } } } })
  expect(json(env('${DB_PASSWORD}'))).toBe(false)
  for (const value of [
    '$ecretpass',
    '$DB_PASSWORD',
    '${DB_PASSWORD:-pear}',
    '${DB}pear',
    '${a b}',
    '$',
  ])
    // prettier-ignore
    expect(json(env(value)), value).toBe(true)
  // Not in a place, or in a file, where it would only be a text.
  expect(json({ mcpServers: { docs: { note: '${DB_PASSWORD}' } } })).toBe(true)
  expect(mayHoldKeys('.claude/settings.json', '{"env":{"A":"${A}"}}')).toBe(true)
  expect(mayHoldKeys('.codex/config.toml', 'model = "${A}"')).toBe(true)
})

test('in a text only what looks like a key counts', () => {
  for (const text of [
    'Never print a token or a key.',
    'Set API_KEY=$KEY first.',
    'See https://example.test/a:b and mail@example.test.',
    'Ask for the password when you need it, and forget the password after that.',
    'Tokens:\n- never print them',
    'export TOKEN="${MY_TOKEN}" and curl -u "$USER:$PASSWORD" https://example.test',
    'api_key = <your key>',
    'Keyboard: every button has a name. The secret is to keep it short.',
  ])
    // prettier-ignore
    expect(mayHoldKeys('CLAUDE.md', text), text).toBe(false)
  for (const text of [
    'postgres://atlas:pear@db/a',
    'Authorization: Bearer abcdefgh1234',
    'export MY_TOKEN=pear',
    'DB_PASSWORD: pear',
    'Staging password: pear',
    '**Password:** pear',
    'Password=$ecretpass',
    'The password is pear2024',
    'Token: pear',
    'api_key = pear',
    'apiKey: "pear"',
    'client_secret: pear',
    'X-Api-Key: pear',
    '| Password | pear |',
    'curl -u atlas:pear https://example.test',
    'tool --password pear',
    'curl https://example.test/?token=pear',
    'https://example.test/services/T00/B00/pearpear',
    'glpat-madeupmadeup12',
  ])
    // prettier-ignore
    expect(mayHoldKeys('CLAUDE.md', text), text).toBe(true)
  // However it is written.
  fc.assert(
    fc.property(
      fc
        .constantFrom('password', 'token', 'api_key', 'x-api-key', 'secret', 'access key')
        .chain((word) => fc.mixedCase(fc.constant(word))),
      fc.constantFrom(': ', '=', ' = ', ':', '": "', ' | '),
      fc.stringMatching(/^[a-z0-9]{1,12}$/),
      (word, between, value) => {
        expect(mayHoldKeys('CLAUDE.md', `Use ${word}${between}${value} there.`)).toBe(true)
        expect(mayHoldKeys('CLAUDE.md', `Use the ${word} there, ${value}.`)).toBe(false)
      },
    ),
  )
})
