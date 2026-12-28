import fs from 'node:fs'
import path from 'node:path'
import { CODE_ASK_OPEN_MS, CODE_LINE_MAX_BYTES, type CodeCommand } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { askDigest } from '../../src/code/asks.ts'
import { registerCodeCommandRoutes } from '../../src/http/code-commands.ts'
import { folderKey } from '../../src/workspace/agent-workspace.ts'
import { allow, askOf, serve, world } from './command-helpers.ts'
import { AGENT, code, PROJECT, TWIN } from './helpers.ts'

// RT.U4-3: one answer of a person, for the one card that was shown.

const risky = 'rm -rf build'
const started = () => {
  const all = world()
  return { ...all, server: serve(all) }
}
const refusal = (status: number, message = /./) => ({
  ...{ status, message: expect.stringMatching(message) as string },
})

test('a card changed by one character after it was shown: the answer is refused', async () => {
  const { soon, at, clock, docker, server } = started()
  const { sqlite } = at.db
  // Only here can a card change: the database itself refuses it (U4-1b).
  sqlite.exec('DROP TRIGGER code_asks_stay')
  const change = sqlite.prepare('UPDATE code_asks SET card = ? WHERE id = ?')
  const words = fc
    .string({ unit: 'binary', maxLength: 30 })
    .filter((text) => !/[\n\r\0]/.test(text) && text.isWellFormed())
  await fc.assert(
    fc.asyncProperty(
      words,
      fc.nat(),
      fc.constantFrom('x', ' ', '\u200b', '"'),
      fc.constantFrom('command', 'reasons', 'digest'),
      async (text, where, added, field) => {
        const command = await soon(server.commands.runLine(AGENT, `${risky} "${text}`))
        const ask = askOf(server, command)
        if (ask.kind !== 'command') throw new Error('not a command')
        const longer = (old: string) => {
          const letters = [...old]
          return letters.toSpliced(where % (letters.length + 1), 0, added).join('')
        }
        const card = { ...ask.card }
        if (field === 'command') card.command = longer(card.command)
        if (field === 'reasons') card.reasons = card.reasons.with(0, longer(card.reasons[0]!))
        change.run(JSON.stringify(card), ask.id)
        const other = ask.digest.replace(/^./, (digit) => (digit === '0' ? '1' : '0'))
        const sent = field === 'digest' ? other : ask.digest
        for (const choice of ['allow', 'refuse'] as const) {
          const answer = soon(server.asks.answer(ask.id, choice, sent))
          await expect(answer).rejects.toMatchObject(refusal(409, /isn’t what you were shown/))
        }
        expect(askOf(server, command).state).toBe('open')
      },
    ),
    { numRuns: 60 },
  )
  await clock.pass(1000)
  expect(docker.started).toEqual([])
}, 60_000)

test('the digest covers the kind, the folder and the card', () => {
  const card = { command: 'a', reasons: ['b'] }
  const [here, there] = [folderKey('/a'), folderKey('/b')]
  const all = [
    askDigest('command', here, card),
    askDigest('push', here, card),
    askDigest('command', there, card),
    askDigest('command', here, { ...card, reasons: ['b', 'c'] }),
  ]
  expect(new Set(all).size).toBe(4)
  expect(askDigest('command', here, { reasons: ['b'], command: 'a' })).toBe(all[0])
})

test('the card holds the whole line, however long, with what can’t be seen written out', async () => {
  const { soon, server } = started()
  const long = `${risky} ${'a'.repeat(CODE_LINE_MAX_BYTES - risky.length - 1)}`
  const command = await soon(server.commands.runLine(AGENT, long))
  expect(askOf(server, command).card).toMatchObject({ command: long })
  const line = `${risky}\u001b[2K\u202e \\u{202e}`
  const hidden = await soon(server.commands.runLine(AGENT, line))
  expect(askOf(server, hidden).card).toMatchObject({
    command: `${risky}\\u{1b}[2K\\u{202e} \\u{5c}u{202e}`,
  })
})

test.each([
  ['allow', 'allow'],
  ['allow', 'refuse'],
  ['refuse', 'allow'],
] as const)('%s and %s at once: one counts, and at most one box starts', async (...choices) => {
  const { soon, clock, docker, server } = started()
  const command = await soon(server.commands.runLine(AGENT, risky))
  const { id, digest } = askOf(server, command)
  const answers = choices.map((choice) => server.asks.answer(id, choice, digest))
  const ends = await soon(Promise.allSettled(answers))
  const taken = ends.flatMap((end) => (end.status === 'fulfilled' ? [end.value.state] : []))
  expect(taken).toHaveLength(1)
  const other = ends.find((end) => end.status === 'rejected')
  expect(other?.reason).toMatchObject(refusal(409, /answered or closed already/))
  await clock.pass(5000)
  expect(docker.started).toHaveLength(taken[0] === 'used' ? 1 : 0)
  const { state } = await soon(server.commands.rest(AGENT, command.id, 0))
  expect(state).toBe(taken[0] === 'used' ? 'ended' : 'refused')
})

test('after 10 minutes nobody can answer, also when the computer slept over the timer', async () => {
  const { soon, clock, server, events } = started()
  const command = await soon(server.commands.runLine(TWIN, risky))
  const ask = askOf(server, command)
  await clock.pass(CODE_ASK_OPEN_MS + 10)
  expect(askOf(server, command).state).toBe('expired')
  const [row] = await soon(server.commands.list(AGENT))
  expect(row).toMatchObject({ state: 'refused' })
  expect(row!.note).toMatch(/10 minutes/)
  const answer = soon(server.asks.answer(ask.id, 'allow', ask.digest))
  await expect(answer).rejects.toMatchObject(refusal(409))
  // Both names of the folder were told of its opening and its end.
  for (const ref of [AGENT, TWIN])
    expect(events.filter(({ id, folder }) => id === ask.id && folder === ref)).toHaveLength(2)

  const second = await soon(server.commands.runLine(AGENT, risky))
  const { id, digest } = askOf(server, second)
  clock.time += CODE_ASK_OPEN_MS
  // Not moved on by hand: the timer hasn't fired yet.
  await expect(server.asks.answer(id, 'allow', digest)).rejects.toMatchObject(
    refusal(409, /10 minutes/),
  )
  expect(askOf(server, second).state).toBe('expired')
  await clock.pass(61 * 60_000)
  expect(server.asks.list()).toEqual([])
})

test('once Score is being stopped no question is opened that nobody could answer', async () => {
  const { soon, at, server } = started()
  const folder = { ref: PROJECT, key: folderKey(at.site) }
  const card = { address: 'https://git.example/app.git', addressIsNew: true, branch: 'main' }
  server.asks.close()
  await expect(soon(server.asks.openAsk('pull', folder, card))).rejects.toThrow(/being stopped/)
  expect(server.asks.list()).toEqual([])
})

test('an ask of a pull can be used up only when it was allowed, once, and with its own digest', async () => {
  const { soon, at, server } = started()
  const folder = { ref: PROJECT, key: folderKey(at.site) }
  const card = { address: 'https://git.example/app.git', addressIsNew: true, branch: 'main' }
  const ask = await soon(server.asks.openAsk('pull', folder, card))
  const take = (digest: string) => () =>
    at.db.tx((sqlite) => server.asks.take(sqlite, ask.id, digest))
  expect(take(ask.digest)).toThrow(/new answer/)
  const allowed = await soon(server.asks.answer(ask.id, 'allow', ask.digest))
  expect(allowed.state).toBe('allowed')
  expect(take('0'.repeat(64))).toThrow(/new answer/)
  take(ask.digest)()
  expect(take(ask.digest)).toThrow(/new answer/)
})

test('a folder that is another one by now: the answer starts nothing', async () => {
  const { soon, at, clock, docker, server } = started()
  const command = await soon(server.commands.runLine(AGENT, risky))
  at.team.get('builder')!.cwd = at.site
  await expect(soon(allow(server, command))).rejects.toMatchObject(refusal(409, /another/))
  await clock.pass(5000)
  expect(docker.started).toEqual([])
})

test('over HTTP: a paired browser only, once for a key, and the whole way of an ask', async () => {
  const { soon, at, clock, docker, server } = started()
  const { asks, commands } = server
  registerCodeCommandRoutes(at.app, { db: at.db, asks, commands })
  const base = `${code(AGENT)}/commands`
  for (const [method, url] of [
    ['GET', base],
    ['POST', base],
    ['GET', `${base}/x`],
    ['POST', `${base}/x/stop`],
    ['GET', '/api/code/asks'],
    ['POST', '/api/code/asks/x/answer'],
  ] as const) {
    const answer = await at.app.inject({ method, url, ...(method === 'POST' && { payload: {} }) })
    expect({ url, status: answer.statusCode }).toEqual({ url, status: 401 })
  }
  const send = (...args: Parameters<typeof at.send>) => soon(at.send(...args))
  const key = { 'idempotency-key': 'one' }
  const first = await send('POST', base, { line: risky }, key)
  const again = await send('POST', base, { line: risky }, key)
  expect([first.statusCode, again.statusCode]).toEqual([201, 201])
  expect(first.headers['cache-control']).toBe('no-store')
  const command = first.json<CodeCommand>()
  expect(again.json()).toEqual(command)
  const list = (await send('GET', '/api/code/asks')).json<{
    asks: { id: string; digest: string }[]
  }>()
  expect(list.asks).toHaveLength(1)
  const { id, digest } = list.asks[0]!
  const answerUrl = `/api/code/asks/${id}/answer`
  const wrong = { choice: 'allow', digest: 'f'.repeat(64) }
  expect((await send('POST', answerUrl, wrong)).statusCode).toBe(409)
  expect((await send('POST', answerUrl, { choice: 'always', digest })).statusCode).toBe(400)
  expect((await send('POST', '/api/code/asks/x/answer', wrong)).statusCode).toBe(404)
  const allowed = await send('POST', answerUrl, { choice: 'allow', digest })
  expect([allowed.statusCode, allowed.json().state]).toEqual([200, 'used'])
  await clock.pass(5000)
  expect(docker.started).toHaveLength(1)
  const url = `${base}/${command.id}`
  expect((await send('GET', `${url}?after=0`)).json()).toMatchObject({ state: 'ended', from: 0 })
  expect((await send('GET', `${url}?after=-1`)).statusCode).toBe(400)
  expect((await send('POST', `${url}/stop`, {})).json()).toMatchObject({ state: 'ended' })
  expect((await send('GET', base)).json().commands).toHaveLength(1)
  expect((await send('POST', base, { line: 'ls\nls' })).statusCode).toBe(400)
})

test('the longest card there can be fits into the receipt of an answer', async () => {
  const { soon, at, server } = started()
  const { asks, commands } = server
  registerCodeCommandRoutes(at.app, { db: at.db, asks, commands })
  const line = `${risky} ${'\u0001'.repeat(CODE_LINE_MAX_BYTES - risky.length - 1)}`
  const url = `${code(AGENT)}/commands`
  const made = await soon(at.send('POST', url, { line }, { 'idempotency-key': 'a' }))
  expect(made.statusCode).toBe(201)
  const { id, digest } = asks.list()[0]!
  const answer = { choice: 'refuse', digest }
  const key = { 'idempotency-key': 'b' }
  const say = () => soon(at.send('POST', `/api/code/asks/${id}/answer`, answer, key))
  const said = await say()
  expect([said.statusCode, said.json().state]).toEqual([200, 'refused'])
  expect((await say()).json()).toEqual(said.json())
})

test('U4-3c: only a person’s own routes lead to an ask, and one file writes them', () => {
  const src = path.join(import.meta.dirname, '../../src')
  const texts = fs
    .readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts'))
    .map((name) => ({ name, text: fs.readFileSync(path.join(src, name), 'utf8') }))
  const naming = (pattern: RegExp) =>
    texts.flatMap(({ name, text }) => (pattern.test(text) ? [name] : [])).sort()
  // Whoever is added here must not be reached by a tool of an agent.
  const routes = 'http/code-commands.ts'
  expect(naming(/['"`][^'"`\n]*\/asks(?:\.ts)?['"`]/)).toEqual([
    ...['code/command.ts', 'code/remote/push-pull.ts'],
    // The made-up remote of fake mode, and the one place that joins the parts of Code.
    ...['fake/samples/code/remote.ts', routes],
    // Another folder of that name: what Claude Code asks (RT.CC-11).
    ...['runtimes/coding/service-asks.ts', 'start-server-code.ts'],
  ])
  expect(naming(/['"`][^'"`\n]*(?:code|\.)\/command(?:\.ts)?['"`]/)).toEqual([
    ...[routes, 'start-server-code.ts'],
  ])
  // It takes the size of an ask from there.
  expect(naming(/code-commands/)).toEqual(['http/code-remote.ts', 'start-server-code.ts'])
  expect(naming(/remote\/push-pull\.ts/)).toEqual([
    // Push on a goal's end card (decision 243), which only a paired browser's route reaches (http/goal-work.ts).
    'code/copies/bring-home.ts',
    ...['fake/samples/code/remote.ts', 'http/code-remote.ts', 'start-server-code.ts'],
  ])
  expect(naming(/createGoalHome\(/)).toEqual(['code/copies/bring-home.ts', 'start-server-code.ts'])
  // And who makes it: neither a tool of an agent nor anything the engines hold.
  expect(naming(/createAsks\(/)).toEqual(['code/asks.ts', 'start-server-code.ts'])
  expect(naming(/buildServerCode\(/)).toEqual([
    'app-routes-collaboration.ts',
    'start-server-code.ts',
  ])
  expect(naming(/(?:UPDATE|INTO)\s+code_asks/)).toEqual(['code/asks.ts'])
  expect(naming(/FROM code_asks/)).toEqual([
    'code/asks.ts',
    // Only which address was pushed to with a yes.
    ...['code/remote/known-addresses.ts', 'code/tidy.ts'],
    // Only that one waits, for the line in Telegram (RT.U5-2) and in the brief (RT.U5-1).
    'domain/what-waits.ts',
  ])
  expect(naming(/api\/code\/asks/)).toEqual([routes])
  const { text } = texts.find(({ name }) => name === routes)!
  // The guard is in one place, for all routes of Code (code-guard.test.ts).
  expect(text.match(/\bcodeRoutes\(app, /g)).toHaveLength(1)
  expect(text).not.toMatch(/\bapp\.(?:get|post)\b/)
})
