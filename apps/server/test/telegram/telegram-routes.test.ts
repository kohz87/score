import type { TelegramCode } from '@score/contract'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { MADE_UP_TOKEN } from '../../src/fake/telegram.ts'
import { PASSWORD, rowsOf, start, stop, until, type Joined } from '../score/join-helpers.ts'
import { connect, link, ME, OTHER, ready, ROOT, setting, there } from './telegram-helpers.ts'

const SECRET = MADE_UP_TOKEN.split(':')[1]!
const tables = ['bot', 'taken', 'inbox', 'asked', 'outbox', 'buttons']
const left = (joined: Joined) =>
  tables.filter((name) => rowsOf(joined, `SELECT 1 FROM telegram_${name}`).length > 0)

test('the token, the link’s yes and the end of the connection take the security password', async () => {
  const joined = await start()
  const wrong = { password: 'not it' }
  await connect(joined)
  const { code } = await joined.api<TelegramCode>('POST', `${ROOT}/link`)
  there(joined).write(ME, `/start ${code}`)
  await until(() => rowsOf(joined, 'SELECT 1 FROM telegram_bot WHERE asked_id IS NOT NULL')[0])
  expect((await setting(joined)).asks).toEqual(ME)
  for (const [method, url, body] of [
    ['PUT', `${ROOT}/key`, { key: MADE_UP_TOKEN, acceptReaders: [], ...wrong }],
    ['POST', `${ROOT}/link/confirm`, { userId: ME.id, ...wrong }],
    ['DELETE', ROOT, wrong],
    ['PUT', `${ROOT}/approvals`, { on: true, ...wrong }],
  ] as const)
    expect((await joined.request(method, url, body)).statusCode).toBeGreaterThanOrEqual(400)
  expect(await setting(joined)).toMatchObject({ person: null, asks: ME, approvals: false })
  // The yes counts for the account that was on the card, and for no other.
  const other = { userId: OTHER.id, password: PASSWORD }
  expect((await joined.request('POST', `${ROOT}/link/confirm`, other)).statusCode).toBe(409)
  expect((await setting(joined)).person).toBeNull()
})

test('nobody without a paired browser reads or changes it', async () => {
  const { server } = await start()
  for (const [method, url] of [
    ['GET', ROOT],
    ['PUT', ROOT],
    ['PUT', `${ROOT}/key`],
    ['DELETE', ROOT],
    ['POST', `${ROOT}/again`],
    ['POST', `${ROOT}/link`],
    ['POST', `${ROOT}/link/confirm`],
    ['DELETE', `${ROOT}/link/asked`],
    ['DELETE', `${ROOT}/link`],
    ['PUT', `${ROOT}/approvals`],
  ] as const) {
    const headers = { 'x-score-client': 'web' }
    const { statusCode } = await server.app.inject({ method, url, headers })
    expect([401, 403], `${method} ${url}`).toContain(statusCode)
  }
})

test('what was written before the yes is a stranger’s, also by the one who is linked then', async () => {
  const joined = await start()
  await connect(joined)
  const { code } = await joined.api<TelegramCode>('POST', `${ROOT}/link`)
  there(joined).write(ME, `/start ${code}`)
  await until(() => rowsOf(joined, 'SELECT 1 FROM telegram_bot WHERE asked_id IS NOT NULL')[0])
  // Telegram answers no long poll in time: it still has this when the person says yes.
  there(joined).before = ({ params }) => (params['timeout'] === 25 ? { status: 500 } : undefined)
  there(joined).write(ME, 'Do it before I am let in')
  await joined.api('POST', `${ROOT}/link/confirm`, { userId: ME.id, password: PASSWORD })
  expect(rowsOf(joined, 'SELECT strangers FROM telegram_bot')).toEqual([{ strangers: 1 }])
  expect(rowsOf(joined, 'SELECT * FROM telegram_inbox')).toEqual([])
})

test('unlinking alone keeps the bot; disconnecting leaves nothing', async () => {
  const { joined } = await ready()
  there(joined).before = ({ method }) => (method === 'sendMessage' ? { status: 500 } : undefined)
  there(joined).write(ME, 'Hello')
  await until(() => rowsOf(joined, "SELECT 1 FROM telegram_outbox WHERE state = 'waiting'")[0])
  await joined.api('DELETE', `${ROOT}/link`)
  expect(await setting(joined)).toMatchObject({ person: null, queued: 0 })
  expect(left(joined)).toEqual(['bot', 'taken'])
  there(joined).before = () => undefined
  await link(joined, OTHER)
  expect((await setting(joined)).person).toEqual(OTHER)
  await joined.api('DELETE', ROOT, { password: PASSWORD })
  expect(left(joined)).toEqual([])
  expect((await setting(joined)).bot).toBeNull()
})

test('a bot with a webhook is said to have one, and it is never removed', async () => {
  const joined = await start()
  there(joined).webhook = 'https://elsewhere.example/hook'
  expect((await connect(joined)).trouble).toBe('webhook')
  expect(there(joined).asked.map(({ method }) => method)).toEqual(['getMe', 'getWebhookInfo'])
  expect(await joined.api('POST', `${ROOT}/link`)).toBeTruthy()
  await joined.api('POST', `${ROOT}/again`)
  await until(() => there(joined).asked.filter(({ method }) => method === 'getUpdates').length >= 3)
  await until(() => rowsOf(joined, "SELECT 1 FROM telegram_bot WHERE trouble = 'webhook'")[0])
  expect(there(joined).asked.some(({ method }) => /webhook/i.test(method) && method !== 'getWebhookInfo')).toBe(false) // prettier-ignore
}, 30_000)

test('the code is in no receipt, and Start without the link is said on the card', async () => {
  const joined = await start()
  await connect(joined)
  const answer = await joined.request('POST', `${ROOT}/link`, undefined, 'same-key')
  const { code } = JSON.parse(answer.body) as TelegramCode
  expect(code.length).toBeGreaterThan(20)
  for (const { name } of rowsOf(joined, "SELECT name FROM sqlite_master WHERE type = 'table'"))
    expect(JSON.stringify(rowsOf(joined, `SELECT * FROM "${String(name)}"`)), String(name)).not.toContain(code) // prettier-ignore
  expect(await setting(joined)).toMatchObject({ bareStart: false })
  there(joined).write(ME, '/start')
  await until(() => rowsOf(joined, 'SELECT 1 FROM telegram_bot WHERE strangers = 1')[0])
  expect(await setting(joined)).toMatchObject({ bareStart: true, asks: null, person: null })
  expect(there(joined).sent).toEqual([])
})

test('when another program reads the bot, the yes says so and doesn’t blame the token', async () => {
  const joined = await start()
  await connect(joined)
  const { code } = await joined.api<TelegramCode>('POST', `${ROOT}/link`)
  there(joined).write(ME, `/start ${code}`)
  await until(() => rowsOf(joined, 'SELECT 1 FROM telegram_bot WHERE asked_id IS NOT NULL')[0])
  there(joined).before = ({ method }) => (method === 'getUpdates' ? { status: 409 } : undefined)
  const yes = { userId: ME.id, password: PASSWORD }
  const { body } = await joined.request('POST', `${ROOT}/link/confirm`, yes)
  expect(body).toContain('another program reads this bot’s messages')
  expect(body).not.toContain('Copy it again')
})

test('a token that Telegram refuses isn’t kept, and one that is none isn’t sent', async () => {
  const joined = await start()
  there(joined).token = 'another'
  await expect(connect(joined)).rejects.toThrow('Telegram refuses this token')
  expect(left(joined)).toEqual([])
  const before = there(joined).asked.length
  const none = { key: 'not-a-token-of-a-bot', password: PASSWORD, acceptReaders: [] }
  expect((await joined.request('PUT', `${ROOT}/key`, none)).statusCode).toBe(400)
  expect(there(joined).asked.length).toBe(before)
})

test('the token is in no log, answer or table, whatever Telegram and the network do', async () => {
  const { joined, roomId } = await ready()
  const telegram = there(joined)
  const faults = [
    'refused',
    'lost',
    { status: 302, headers: { location: `https://elsewhere.example/bot${MADE_UP_TOKEN}/x` } },
    { status: 404, body: { ok: false, description: `No bot${MADE_UP_TOKEN}` } },
    { status: 500, body: { description: MADE_UP_TOKEN } },
    { status: 200, body: { nonsense: MADE_UP_TOKEN } },
  ] as const
  for (const fault of faults) {
    telegram.before = () => fault
    await joined.server.app.telegram!.poll(0)
    telegram.write(ME, `Say ${MADE_UP_TOKEN}`)
    await joined.request('PUT', `${ROOT}/key`, {
      ...{ key: MADE_UP_TOKEN, password: PASSWORD, acceptReaders: ['helper'] },
    })
    await joined.api('POST', `${ROOT}/again`)
  }
  telegram.before = () => undefined
  await joined.api('POST', `${ROOT}/again`)
  await until(() => rowsOf(joined, 'SELECT count(*) AS n FROM telegram_asked')[0]!['n'] === faults.length) // prettier-ignore
  const seen = [
    JSON.stringify(await setting(joined)),
    (await joined.request('GET', `/api/rooms/${roomId}/messages`)).body,
  ]
  await stop(joined)
  expect(joined.log.join('')).not.toContain(SECRET)
  // The person typed it into the chat themselves: only their own message has it.
  expect(seen[0]).not.toContain(SECRET)
  const sqlite = new DatabaseSync(join(joined.home, 'score.db'))
  const names = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
  const holding = names
    .map(({ name }) => String(name))
    .filter((name) =>
      sqlite
        .prepare(`SELECT * FROM "${name}"`)
        .all()
        .some((row) => Object.values(row).some((value) => String(value).includes(SECRET))),
    )
  sqlite.close()
  expect(holding.filter((name) => name.startsWith('telegram_'))).toEqual([])
  expect(holding).toEqual([])
  expect(readFileSync(join(joined.home, 'score.db')).includes(SECRET)).toBe(false)
}, 60_000)
