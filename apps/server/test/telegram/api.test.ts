import { inspect } from 'node:util'
import { expect, test } from 'vitest'
import { MADE_UP_TOKEN, MadeUpTelegram } from '../../src/fake/telegram.ts'
import type { PinnedDeps } from '../../src/net/pinned-client.ts'
import { PinnedError } from '../../src/net/pinned-error.ts'
import { redact } from '../../src/redact.ts'
import { isBotToken, TelegramError, telegramAt } from '../../src/telegram/api.ts'

// RT.U5-2 d and e: what a request of the bot can say to anybody, and where it can go.

const signal = new AbortController().signal
const SECRET = MADE_UP_TOKEN.split(':')[1]!
const failure = async (work: Promise<unknown>): Promise<TelegramError> => {
  const error = await work.then(
    () => null,
    (thrown: unknown) => thrown,
  )
  expect(error).toBeInstanceOf(TelegramError)
  return error as TelegramError
}
/** Everything of an error that anybody could write down: its text, its stack, its fields, what caused it. */
const allOf = (error: Error) =>
  [inspect(error, { depth: 9, showHidden: true }), error.stack, JSON.stringify(error)].join('\n')
const over = (net: Partial<PinnedDeps>) => ({ ...new MadeUpTelegram().net, ...net })
const saying = (status: number, body?: unknown, headers?: Record<string, string>) => {
  const there = new MadeUpTelegram()
  there.before = () => ({ status, body, ...(headers ? { headers } : {}) })
  return there.net
}
const refusedAt = (port: string) =>
  Object.assign(new Error(`connect ECONNREFUSED ${port} /bot${MADE_UP_TOKEN}/getMe`), {
    syscall: 'connect',
  })

const elsewhere = `https://elsewhere.example/bot${MADE_UP_TOKEN}/getMe`
const TROUBLES: [string, PinnedDeps, Partial<TelegramError>][] = [
  [
    'a refused connection',
    over({ connect: () => Promise.reject(refusedAt('1.2.3.4:443')) }),
    { kind: 'unreached' },
  ],
  [
    'a name that isn’t found',
    over({ lookup: () => Promise.reject(new Error(MADE_UP_TOKEN)) }),
    { kind: 'unreached' },
  ],
  [
    'a bad certificate',
    over({ secure: () => Promise.reject(new PinnedError('tls')) }),
    { kind: 'unreached' },
  ],
  ['a redirect', saying(302, {}, { location: elsewhere }), { kind: 'unreached' }],
  ['a 4xx', saying(401, { description: elsewhere }), { kind: 'refused', status: 401 }],
  ['a 5xx', saying(502, { description: elsewhere }), { kind: 'busy', status: 502 }],
  ['an answer that is none', saying(200, { result: elsewhere }), { kind: 'unreached' }],
]

test.each(TROUBLES)(
  '%s says a kind and a number, and nothing of the address',
  async (_, net, is) => {
    const telegram = telegramAt(MADE_UP_TOKEN, net)
    for (const work of [
      telegram.me(signal),
      telegram.download('file_1', signal),
      telegram.sendFile(1, { name: 'a', bytes: new Uint8Array(3) }, signal),
    ]) {
      const error = await failure(work)
      expect(error).toMatchObject(is)
      expect(allOf(error)).not.toContain(SECRET)
      expect(allOf(error)).not.toContain('api.telegram.org')
      expect(error.cause).toBeUndefined()
    }
  },
)

test('the redactor knows the token and its secret half from the first use on', () => {
  telegramAt(MADE_UP_TOKEN)
  expect(redact(`see https://api.telegram.org/bot${MADE_UP_TOKEN}/getMe`)).not.toContain(SECRET)
  expect(redact(`only ${SECRET} of it`)).not.toContain(SECRET)
})

test('it only ever looks up and speaks to Telegram’s own name, and follows no redirect', async () => {
  const there = new MadeUpTelegram()
  const names = new Set<string>()
  const net = { ...there.net, lookup: (name: string) => (names.add(name), there.net.lookup(name)) }
  const telegram = telegramAt(MADE_UP_TOKEN, net)
  await telegram.me(signal)
  await telegram.updates({ offset: null, waitS: 0, limit: 5 }, signal)
  there.before = () => ({ status: 307, headers: { location: 'https://elsewhere.example/' } })
  await failure(telegram.send(1, { text: 'x' }, signal))
  expect([...names]).toEqual(['api.telegram.org'])
})

test('a path that leads anywhere else than to a file is not asked for', async () => {
  const there = new MadeUpTelegram()
  for (const file_path of ['../../bot1:x/getMe', 'a/../../b', '//x', 'a?b', 'a#b', 'a b', '', '%2e%2e/x']) {
    there.before = ({ method }) =>
      method === 'getFile' ? { status: 200, body: { ok: true, result: { file_path } } } : undefined
    const error = await failure(telegramAt(MADE_UP_TOKEN, there.net).download('f', signal))
    expect(error.kind).toBe('refused')
  }
  expect(there.asked.some(({ method }) => method === 'file')).toBe(false)
}) // prettier-ignore

test('how long to wait is taken from Telegram when it is there, else it is left open', async () => {
  const after = (parameters: unknown) => saying(429, { ok: false, parameters })
  const asked = async (net: PinnedDeps) => failure(telegramAt(MADE_UP_TOKEN, net).me(signal))
  expect(await asked(after({ retry_after: 12 }))).toMatchObject({ kind: 'busy', retryAfterMs: 12_000 }) // prettier-ignore
  for (const odd of [undefined, {}, { retry_after: 'soon' }, { retry_after: -1 }, 7])
    expect(await asked(after(odd))).toMatchObject({ kind: 'busy', retryAfterMs: null })
})

test('a file goes whole, and its name can’t end the line it stands in', async () => {
  const there = new MadeUpTelegram()
  const name = 'a"\r\nContent-Disposition: form-data; name="chat_id"\r\n\r\n9\\.txt'
  const id = await telegramAt(MADE_UP_TOKEN, there.net).sendFile(4711, { name, bytes: Buffer.from('x') }, signal) // prettier-ignore
  expect(there.sent).toMatchObject([{ id, chat: 4711, file: expect.not.stringContaining('\r') }])
})

test('what is a bot’s token', () => {
  expect(isBotToken(MADE_UP_TOKEN)).toBe(true)
  for (const no of [
    '',
    SECRET,
    `${MADE_UP_TOKEN}/x`,
    `${MADE_UP_TOKEN} `,
    '1:short',
    `x:${SECRET}`,
  ])
    expect(isBotToken(no)).toBe(false)
})
