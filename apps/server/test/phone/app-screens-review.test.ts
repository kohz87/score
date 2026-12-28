import { APP_ROOT, AppMessagesSchema, type BotScreenStatus } from '@score/contract'
import fc from 'fast-check'
import { randomBytes } from 'node:crypto'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'
import { request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'
import type { TLSSocket } from 'node:tls'
import { afterEach, expect, test } from 'vitest'
import { framesFor } from '../../src/runtimes/coding/translate-frames.ts'
import type { RunTranslation } from '../../src/runtimes/coding/translate-types.ts'
import type { ToolDetail } from '../../src/runtimes/coding/types.ts'
import { showEnd, showStart } from '../../src/runtimes/score/tool-views.ts'
import type { CheckedCall } from '../../src/runtimes/score/tools/types.ts'
import { FORM, handBack, screened, SHOP, take, type Taken } from '../score/r6-helpers.ts'
import { PASSWORD, until, type Joined } from '../score/join-helpers.ts'
import { atWork, screen, screens, screenWorld } from './screen-helpers.ts'
import { atEnd, endStreams, listen } from './stream-helpers.ts'

// What the review of the screens found (docs/bugs/v2.md, NEW A8): who has control in the moment of the answer, and what a step says.

afterEach(endStreams)

const NOTHING = { state: 'person', what: null, step: null }
const base = (id: string) => `/api/agents/${id}/bot-screen`

/** Holds back the answer of a screen until the test lets go, and says when it was asked. */
function slow(score: Joined, id: string, isAsked: 'before' | 'after') {
  const port = score.server.port.desks!
  const real = port.botScreenStatus.bind(port)
  const [asked, go] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  port.botScreenStatus = async (agentId, viewer) => {
    if (agentId !== id || viewer !== undefined) return real(agentId, viewer)
    // `after`: Score has its answer, and it says that nobody is there.
    const early: BotScreenStatus | null = isAsked === 'after' ? await real(agentId) : null
    asked.resolve()
    await go.promise
    return early ?? real(agentId)
  }
  return {
    asked: asked.promise,
    end() {
      go.resolve()
      port.botScreenStatus = real
    },
  }
}

test('taken over while the answer waits for another screen or for its own: nothing of its work leaves', async () => {
  const { score, chat, phone } = await screenWorld()
  await screened(score, 'painter')
  await atWork(score, chat)
  const ask = {
    async list() {
      const row = (await screens(phone)).live.find(({ agentId }) => agentId === 'writer')
      expect(row).toMatchObject(NOTHING)
    },
    async one() {
      expect(await screen(phone)).toMatchObject({ ...NOTHING, run: null, title: null, steps: [], stop: null, seq: null }) // prettier-ignore
    },
    async home() {
      expect((await phone.good('GET', '/home')).screen?.agentId).not.toBe('writer')
    },
  }
  for (const [who, when, how] of [
    ['painter', 'before', 'list'],
    ['writer', 'after', 'list'],
    ['writer', 'after', 'one'],
    ['writer', 'after', 'home'],
  ] as const) {
    const held = slow(score, who, when)
    const answer = ask[how]()
    // Whatever becomes of it, it is looked at below.
    answer.catch(() => undefined)
    await held.asked
    const taken = await take(score, base('writer'))
    held.end()
    await answer
    await handBack(score, base('writer'), taken)
  }
  // Nobody can say who has control: nothing either.
  const port = score.server.port.desks!
  const real = port.botScreenHeld.bind(port)
  port.botScreenHeld = () => Promise.reject(new Error('Not now'))
  const { status, json } = await phone.ask('GET', '/screens/writer')
  expect([status, json.error.code]).toEqual([503, 'not_known'])
  const row = (await screens(phone)).rest.find(({ agentId }) => agentId === 'writer')
  expect(row).toMatchObject({ state: 'off', what: null, step: null, why: 'Score can’t show this screen.' }) // prettier-ignore
  expect((await phone.good('GET', '/home')).screen?.agentId).not.toBe('writer')
  port.botScreenHeld = real
  expect(await screen(phone)).toMatchObject({ state: 'live', step: 'Read the page' })
}, 60_000)

test('the shared browser while a person has it: none of its steps, and all of them again afterwards', async () => {
  const { score, chat, phone } = await screenWorld()
  await score.api('PUT', '/api/settings/shared-browser', { on: true, password: PASSWORD })
  await atWork(score, chat, `shared ${FORM}; read; shared ${SHOP}`)
  let taken: Taken | null = null
  const acts = ['take', 'back', 'list', 'one'] as const
  await fc.assert(
    fc.asyncProperty(fc.array(fc.constantFrom(...acts), { maxLength: 8 }), async (order) => {
      for (const act of [...order, 'list', 'one', 'back', 'one'] as const)
        if (act === 'take') taken ??= await take(score, '/api/shared-browser')
        else if (act === 'back') {
          if (taken) await handBack(score, '/api/shared-browser', taken)
          taken = null
        } else {
          const all = async () => (await screens(phone)).live.find(({ agentId }) => agentId === 'writer') // prettier-ignore
          const seen = act === 'one' ? await screen(phone) : await all()
          expect(seen).toMatchObject(taken ? { ...NOTHING, why: 'Somebody works in the shared browser.' } : { state: 'web', step: 'Read the page' }) // prettier-ignore
          if (taken) expect(JSON.stringify(seen)).not.toContain('Read')
        }
    }),
    { numRuns: 10 },
  )
}, 60_000)

const view = (runId: string, call: number) => ({ runId, agentId: 'writer', step: 90 + Math.floor(call / 16), call: call % 16 }) // prettier-ignore
const done = (page?: { address: string; title: string }) => ({ state: 'ok' as const, text: 'ok', ...(page && { page }) }) // prettier-ignore

test('no command, file or address with something behind it leaves, in the words that Score really writes of a step', async () => {
  const { score, chat, phone } = await screenWorld()
  const runId = await atWork(score, chat)
  const mark = 'hidden-thing'
  const Word = fc.constantFrom(mark, `p@${mark}`, `${mark} ${mark}`, `"${mark}"`, `/${mark}/x`)
  const Address = Word.map((word) => `https://shop.example/find?word=${encodeURIComponent(word)}#${mark}`) // prettier-ignore
  const Command = fc.oneof(
    Address.map((url) => `curl ${url}`),
    Word.map((word) => `mysql -u root -p${word} app`),
    Word.map((word) => `\n  ${word}\nls`),
  )
  const Path = Word.map((word) => `/home/someone/${word}/${mark}.md`)
  /** What a page calls its thing, in quotes as the browser gives it. */
  const Quoted = fc.tuple(fc.constantFrom('“”', '""', '„“', '”“'), fc.constantFrom('', 'two ', '“'), fc.constantFrom('', ' words', '” words')).map(([[open, close], before, after]) => `shop.example/find?word=${open}${before}${mark}${after}${close}`) // prettier-ignore
  const Name = fc.oneof(Address, Quoted, Quoted.map((name) => `“Find” ${name} ${mark}`), fc.constant(`shop.example/find?word=${mark}`)) // prettier-ignore
  const Target = Name.map((name) => `link “${name}”`)
  const Key = fc.constantFrom(
    '?',
    '#',
    '/',
    '"',
    '“',
    '@',
    ':',
    '&',
    'Enter',
    'Control+a',
    'Shift+?',
  )
  const browser = { tool: 'browser' as const, desk: 'own' as const, site: 'shop.example' }
  const Call: fc.Arbitrary<{ call: CheckedCall; page?: string }> = fc.oneof(
    Command.map((command) => ({ call: { tool: 'shell' as const, command, timeoutMs: 1000 } })),
    fc.tuple(Path, Word).map(([path, text]) => ({ call: { tool: 'write_file' as const, path, text } })), // prettier-ignore
    fc.tuple(Path, Word).map(([path, text]) => ({ call: { tool: 'edit_file' as const, path, old: 'a', new: text } })), // prettier-ignore
    Address.map((url) => ({ call: { tool: 'web_fetch' as const, url }, page: url })),
    Address.map((url) => ({ call: { ...browser, action: { do: 'open' as const, url } }, page: url })), // prettier-ignore
    fc.tuple(Address, Target).map(([page, target]) => ({ call: { ...browser, action: { do: 'click' as const, ref: 'e1', target } }, page })), // prettier-ignore
  )
  const Pressed = fc.tuple(Address, Key).map(([page, key]) => ({ call: { ...browser, action: { do: 'key' as const, key } } as CheckedCall, page })) // prettier-ignore
  const Coding: fc.Arbitrary<ToolDetail> = fc.oneof(
    Command.map((command) => ({ type: 'command' as const, command })),
    fc.tuple(Path, Word).map(([path, content]) => ({ type: 'write' as const, path, content })),
    fc.tuple(Path, fc.constantFrom('add' as const, 'update' as const, 'delete' as const)).map(([path, change]) => ({ type: 'file' as const, path, change })), // prettier-ignore
  )
  let n = 0
  await fc.assert(
    fc.asyncProperty(fc.array(fc.oneof({ weight: 5, arbitrary: Call }, Pressed), { minLength: 1, maxLength: 12 }), fc.array(Coding, { maxLength: 6 }), async (calls, coding) => {
      const at = new Date().toISOString()
      score.server.db.tx((sqlite) => {
        for (const { call, page } of calls) {
          const mine = view(runId, ++n)
          showStart(sqlite, mine, call, at)
          showEnd(sqlite, mine, call, done(page === undefined ? undefined : { address: page, title: mark }), at) // prettier-ignore
        }
        const translation = { runId, agentId: 'writer' } as RunTranslation
        for (const detail of coding)
          framesFor(sqlite, translation, `coding-${++n}`, at, detail, { hook: 'post', ok: true, output: mark, exitCode: 0 }, n % 2 ? 'parent' : null) // prettier-ignore
      })
      const one = await screen(phone)
      expect(one.steps.length).toBeGreaterThan(2)
      expect(JSON.stringify([one, await screens(phone)])).not.toMatch(/hidden-thing|someone|mysql|curl|\?word/) // prettier-ignore
      const said = /^(?:Sub-agent · )?(?:Ran a command|(?:Wrote|Edited|Added|Deleted) a file|Opened (?:form|shop)\.example(?:\/find)?|Read the page|Clicked the link|Pressed the key \S+)$/ // prettier-ignore
      for (const { words } of one.steps) expect(words).toMatch(said)
      const keys = calls.flatMap(({ call }) => call.tool === 'browser' && call.action.do === 'key' ? [`Pressed the key ${call.action.key}`] : []) // prettier-ignore
      expect(one.steps.flatMap(({ words }) => (words.startsWith('Pressed') ? [words] : [])).slice(-keys.length || Infinity)).toEqual(keys) // prettier-ignore
    }), // prettier-ignore
    { numRuns: 20 },
  )
}, 60_000)

test('a page that is fetched without a screen is nothing to watch, and isn’t its last use', async () => {
  const { score, chat, phone } = await screenWorld()
  const stream = await listen(phone)
  const runId = await atWork(score, chat, 'close')
    .catch(() => null)
    .then(() => until(() => score.server.db.sqlite.prepare("SELECT id FROM runs WHERE profile = 'writer'").get()?.['id'] as string)) // prettier-ignore
  const at = new Date().toISOString()
  const step = (call: CheckedCall, n: number) =>
    score.server.db.tx((sqlite) => {
      sqlite.prepare("UPDATE runs SET status = 'running', ended_at = NULL WHERE id = ?").run(runId)
      sqlite.prepare("UPDATE message_runs SET state = 'active' WHERE run_id = ?").run(runId)
      sqlite.prepare("UPDATE messages SET streaming = 1 WHERE id = (SELECT message_id FROM message_runs WHERE run_id = ?)").run(runId) // prettier-ignore
      showStart(sqlite, view(runId, n), call, at)
      showEnd(sqlite, view(runId, n), call, done({ address: FORM, title: 'A page' }), at)
    })
  const marked = async () => {
    const page = await phone.good('GET', `/chats/${chat.roomId}/messages`)
    return AppMessagesSchema.parse(page).items.flatMap(({ screen: whose }) => whose ?? [])
  }
  const row = async () => {
    const { live, rest } = await screens(phone)
    return [...live, ...rest].find(({ agentId }) => agentId === 'writer')
  }
  step({ tool: 'web_fetch', url: FORM }, 1)
  expect(await marked()).toEqual([])
  expect((await row())?.lastUsed).toBeNull()
  expect(stream.frames.filter(({ data }) => data.what === 'screen')).toEqual([])
  step({ tool: 'browser', desk: 'own', site: 'form.example', action: { do: 'open', url: FORM } }, 2)
  expect(await marked()).toEqual(['writer'])
  expect((await row())?.lastUsed).toBe(at)
}, 60_000)

test('a phone that doesn’t read its pictures holds two of them at most, and nobody else waits for it', async () => {
  const { score, phone } = await screenWorld()
  const port = score.server.port.desks!
  const bytes = randomBytes(4_000_000)
  const held = { now: 0, most: 0 }
  port.botScreenStatus = async () => ({ state: 'running', width: 800, height: 600, frameSeq: 7 })
  port.botScreenFrame = async () => {
    held.now += 1
    held.most = Math.max(held.most, held.now)
    return { seq: 7, png: bytes }
  }
  // On a busy computer the system takes a whole picture at times before the phone has stopped reading. Score holds nothing of it then.
  const sent = (message: unknown) => {
    const { request, response } = message as { request: IncomingMessage; response: ServerResponse }
    if (request.url?.includes('/picture') && response.statusCode === 200) held.now -= 1
  }
  subscribe('http.server.response.finish', sent)
  atEnd(() => unsubscribe('http.server.response.finish', sent))
  const row = await screens(phone)
  expect(row.rest.some(({ agentId }) => agentId === 'writer')).toBe(true)
  score.server.db.tx((sqlite) => {
    const at = new Date().toISOString()
    sqlite.prepare("INSERT INTO runs (id, profile, origin, status, started_at, updated_at) VALUES ('looked-at', 'writer', 'gateway', 'running', ?, ?)").run(at, at) // prettier-ignore
  })
  const { door } = phone
  const path = `${APP_ROOT}/screens/writer/picture?size=small`
  const sockets: TLSSocket[] = []
  /** It asks, and never reads a byte of the answer. */
  const asks = async () => {
    const socket = await phone.connect(door!.port, door!.key)
    socket.on('error', () => undefined)
    const status = await new Promise<number>((resolve, reject) => {
      httpRequest({ ...{ createConnection: () => socket, path }, headers: { 'x-score-app': '1' } }, (answer) => {
        answer.pause()
        resolve(answer.statusCode!)
      }).on('error', reject).end() // prettier-ignore
    })
    if (status === 200) sockets.push(socket)
    else socket.destroy()
    return status
  }
  for (let refused = 0; refused < 3;) {
    const before = held.now
    const status = await asks()
    if (status !== 200) {
      expect([status, before]).toEqual([429, 2])
      refused += 1
    }
    // Slower than three in a second, which is refused too.
    await wait(450)
  }
  expect(held.most).toBe(2)
  // The rest of the API still answers it at once.
  expect((await phone.ask('GET', '/screens')).status).toBe(200)
  expect((await phone.ask('GET', `/screens/writer/picture?size=small`)).status).toBe(429)
  for (const socket of sockets) socket.destroy()
  await wait(1100)
  const again = await phone.ask('GET', '/screens/writer/picture?size=small')
  expect([again.status, again.bytes.length]).toEqual([200, bytes.length])
}, 60_000)
