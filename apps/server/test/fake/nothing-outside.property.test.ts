import { homedir, tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { newHome, startFake, type Fake } from './helpers.ts'

// R7-8a: whatever is said to the team of fake mode, nothing opens a connection, asks for a name or starts a program for
// an agent, and no file outside the temporary folder is written, nor one read in a person's Hermes, Score or Codex folder.

const { outside, refused, LOOKUPS } = vi.hoisted(() => {
  const outside = {
    calls: [] as string[],
    file: (name: string, path: unknown) => void [name, path],
  }
  /** What Score itself starts on this computer in every mode, none of it for an agent: two scripts of its own and the vault's Git. */
  const TMP = `${process.env.TMPDIR ?? '/tmp'}/`
  const isOwn = ([command, list]: unknown[]) => {
    const args = Array.isArray(list) ? list.map(String) : []
    if (command === 'python3')
      return (
        args[0] === '-I' &&
        /\/(rename-noreplace|pidfd-signal)\.py$/.test(args[1]!) &&
        args[2] !== ''
      )
    if (command !== 'git') return false
    const talks = args.some((arg) => /^(push|pull|fetch|clone|remote|ls-remote)$/.test(arg))
    return args[0] === '--version' || (args[0] === '-C' && args[1]!.startsWith(TMP) && !talks)
  }
  type Called = (...args: unknown[]) => unknown
  const custom = Symbol.for('nodejs.util.promisify.custom')
  /** `promisify` takes its own version of a function, so that one is looked at too. */
  function watched(real: Called, look: (args: unknown[]) => void): Called {
    const call = (...args: unknown[]) => {
      look(args)
      return real(...args)
    }
    const own = (real as unknown as Record<symbol, Called | undefined>)[custom]
    return own ? Object.assign(call, { [custom]: watched(own, look) }) : call
  }
  const refused = (module: string, names: readonly string[]) => (real: Record<string, unknown>) => {
    const made = Object.fromEntries(
      names
        .filter((name) => name in real)
        .map((name) => [
          name,
          watched(real[name] as Called, (args) => {
            if (module === 'child_process' && isOwn(args)) return
            outside.calls.push(`${module}.${name} ${String(args[0])} ${String(args[1])}`)
            throw new Error(`${module}.${name} was called in fake mode`)
          }),
        ]),
    )
    return { ...real, ...made, default: { ...(real['default'] as object), ...made } }
  }
  const LOOKUPS = ['lookup', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'reverse']
  return { outside, refused, LOOKUPS }
})
type Module = () => Promise<Record<string, unknown>>
vi.mock(
  'node:child_process',
  async (original) =>
  refused('child_process', ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'])(await (original as Module)()), // prettier-ignore
)
vi.mock('node:net', async (original) =>
  refused('net', ['connect', 'createConnection'])(await (original as Module)()),
)
vi.mock('node:tls', async (original) => refused('tls', ['connect'])(await (original as Module)()))
vi.mock('node:http', async (original) =>
  refused('http', ['request', 'get'])(await (original as Module)()),
)
vi.mock('node:https', async (original) =>
  refused('https', ['request', 'get'])(await (original as Module)()),
)
vi.mock('node:dns', async (original) => refused('dns', LOOKUPS)(await (original as Module)()))
vi.mock('node:dns/promises', async (original) =>
  refused('dns/promises', LOOKUPS)(await (original as Module)()),
)
vi.mock('node:fs', async (original) => {
  const real = await (original as Module)()
  const names = ['openSync', 'writeFileSync', 'appendFileSync', 'mkdirSync', 'rmSync', 'readFileSync', 'readdirSync', 'renameSync', 'mkdtempSync', 'unlinkSync', 'copyFileSync', 'createWriteStream'] // prettier-ignore
  const watched = Object.fromEntries(
    names.map((name) => [
      name,
      (...args: unknown[]) => {
        outside.file(name, args[0])
        return (real[name] as (...args: unknown[]) => unknown)(...args)
      },
    ]),
  )
  return { ...real, ...watched, default: { ...(real['default'] as object), ...watched } }
})

const REPO = fileURLToPath(new URL('../../../../', import.meta.url))
const PRIVATE = ['.hermes', '.score', '.codex', '.claude', '.ssh'].map((name) =>
  resolve(homedir(), name),
)
const inside = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`)

beforeEach(() => {
  outside.calls = []
  outside.file = (name, path) => {
    // A number is a file that is open already.
    if (typeof path !== 'string' && !(path instanceof URL)) return
    const at = resolve(path instanceof URL ? fileURLToPath(path) : path)
    const reads = name.startsWith('read') || name === 'openSync'
    const allowed = reads
      ? !PRIVATE.some((folder) => inside(at, folder))
      : inside(at, tmpdir()) || (inside(at, REPO) && at.includes('node_modules'))
    if (!allowed) outside.calls.push(`fs.${name} ${at}`)
  }
  vi.stubGlobal('fetch', (url: unknown) => {
    outside.calls.push(`fetch ${String(url)}`)
    return Promise.reject(new Error('fetch was called in fake mode'))
  })
})
afterEach(() => vi.unstubAllGlobals())

const SAID = [
  ...['Hello', 'markdown demo', 'ask me something', 'ask me to pick one', 'ask for approval'],
  ...['give me a long reply', 'Please look at https://example.com and tell me what it says'],
  ...['[fake:tool]', '[fake:dangerous]', '[fake:write notes.md]', '[fake:save page.html]'],
  ...['[fake:delegate 2]', '[fake:remember tea is good]', '[fake:recall]', '[fake:busy]'],
  ...['[fake:browser open https://form.example/; read]', '[fake:rate-limit]', '[fake:cut]'],
] as const

/** Until these are answered; a card or a question that waits gets its answer. */
async function settle({ rows, send }: Fake, sent: readonly string[], choice: 'once' | 'deny') {
  for (let n = 0; n < 800; n++) {
    const open = rows(
      `SELECT 1 FROM message_runs m LEFT JOIN runs r ON r.id = m.run_id
       WHERE m.parent_message_id IN (SELECT value FROM json_each(?)) AND r.ended_at IS NULL`,
      JSON.stringify(sent),
    )
    if (open.length === 0) return
    for (const { id } of rows(
      "SELECT id FROM approvals WHERE origin = 'score-agent' AND status = 'pending'",
    ))
      // prettier-ignore
      await send('POST', `/api/approvals/${String(id)}/decision`, { choice })
    for (const { id } of rows("SELECT id FROM agent_questions WHERE status = 'pending'"))
      await send('POST', `/api/questions/${String(id)}/answer`, { answer: 'main' })
    await new Promise((done) => setTimeout(done, 25))
  }
  throw new Error('The team never got done')
}

test('random talk with the team opens nothing outside', async () => {
  const fake = await startFake(newHome())
  const { directs } = await fake.api<{ directs: { id: string }[] }>('GET', '/api/rooms')
  const team = await fake.api<{ room: { id: string } }>('GET', '/api/team-room')
  const rooms = [...directs.map(({ id }) => id), team.room.id]
  let answered = 0
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.record({ room: fc.constantFrom(...rooms), text: fc.constantFrom(...SAID) }), {
        minLength: 1,
        maxLength: 4,
      }),
      fc.constantFrom('once' as const, 'deny' as const),
      async (turns, choice) => {
        const sent: string[] = []
        for (const { room, text } of turns) {
          const { message } = await fake.api<{ message: { id: string } }>(
            ...(['POST', `/api/rooms/${room}/messages`, { text }] as const),
          )
          sent.push(message.id)
        }
        await settle(fake, sent, choice)
        expect(outside.calls).toEqual([])
        answered += turns.length
      },
    ),
    { numRuns: 12, endOnFailure: true },
  )
  expect(answered).toBeGreaterThan(0)
  const ran = fake.rows("SELECT DISTINCT tool FROM tool_calls WHERE run_id LIKE 'sr!_%' ESCAPE '!'")
  expect(ran.length).toBeGreaterThan(2)
  await fake.stop()
  expect(outside.calls).toEqual([])
}, 120_000)
