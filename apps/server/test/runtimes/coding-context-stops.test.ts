import { afterEach, expect, test, vi } from 'vitest'
import { stoppedAnswer } from '../../src/runtimes/coding/service-compact.ts'
import { answered, answers, chat, compact, context, shortenings } from './coding-context-helpers.ts'
import {
  addAgent,
  calls,
  coding,
  db,
  finished,
  ingest,
  launches,
  rebootWith,
  request,
  roomId,
  runs,
  say,
  setEnv,
  setupCodingRuntime,
} from './coding-runtime-helpers.ts'

// "Compact now" that is stopped, refused or not told to its end, with the real runtime and routes.

setupCodingRuntime()
afterEach(() => setEnv('SCORE_CODING_FAKE_CONTEXT', undefined))

const path = () => `/api/agents/coder/sessions/score-${roomId}-coder/compact`
const stop = () => request('POST', `${path()}/stop`, {})
const sumsUp = () =>
  vi.waitFor(() => expect(runs()[1]?.status).toBe('running'), { timeout: 10_000 })

test('past the time limit it says so in minutes, and nobody pressed Stop', async () => {
  await chat()
  await rebootWith({ maxTurnMs: 1_500 })
  const answer = await answered('[slow]')
  expect(answer).toMatchObject({ status: 'failed', why: 'Score stopped it after 0 minutes.' })
  expect(answer.stopped).toBeUndefined()
  expect(runs()[1]).toMatchObject({ status: 'failed', error: 'Stopped after 0 minutes' })
})

test('closed in the middle: the reason, and nobody pressed Stop', async () => {
  await chat()
  const sessionId = `score-${roomId}-coder`
  const answer = coding.compactSession({ agentId: 'coder', sessionId, keep: '[slow]' })
  await sumsUp()
  await coding.close()
  const said = await answer
  expect(said).toMatchObject({ status: 'failed', why: 'Score was closed in the meantime.' })
  expect(said).not.toHaveProperty('stopped')
  expect(runs()[1]!.status).toBe('interrupted')
})

test('each reason has its words', () => {
  expect(stoppedAnswer('user', 1)).toMatchObject({ stopped: true })
  expect(stoppedAnswer('user', 1).why).toBeUndefined()
  const others = (['timeout', 'output_limit', 'shutdown'] as const).map((reason) =>
    stoppedAnswer(reason, 30 * 60_000),
  )
  expect(others.map(({ why }) => why)).toEqual([
    'Score stopped it after 30 minutes.',
    'Score stopped it, because Claude Code wrote too much.',
    'Score was closed in the meantime.',
  ])
  expect(others.every(({ stopped }) => stopped === undefined)).toBe(true)
})

test('its own Stop ends only the compaction: the message that waited is answered', async () => {
  await chat()
  expect((await stop()).statusCode).toBe(409)
  expect((await compact('[slow]')).statusCode).toBe(202)
  // From the first moment on, before its run is there too: a page that waits for it reads this.
  expect((await context()).now).toBe('compacting')
  await sumsUp()
  await say('@coder [size:250000] And the second?')
  expect((await stop()).statusCode).toBe(202)
  await finished(3)
  expect(answers()).toMatchObject([{ status: 'failed', stopped: true }])
  expect(runs().map((run) => run.status)).toEqual(['completed', 'cancelled', 'completed'])
  expect(await context()).toMatchObject({ now: null, used: 250_000 })
})

/** Boots so that something happens once the run is saved, and before it stands in the agent's line. */
const inTheGap = (happens: () => Promise<unknown>, ends?: Promise<unknown>) =>
  rebootWith({
    ingestWrap: (real) => ({
      async submit(observation) {
        if (observation.identity.endsWith(':terminal')) await ends
        const saved = await real.submit(observation)
        if (observation.identity.startsWith('compaction:')) await happens()
        return saved
      },
    }),
  })

test('Stop before it stands in the agent’s line: nothing is started', async () => {
  await chat()
  await inTheGap(async () => expect((await stop()).statusCode).toBe(202))
  const before = launches
  expect(await answered()).toMatchObject({ status: 'failed', stopped: true })
  expect(launches).toBe(before)
  expect(runs()[1]!.status).toBe('cancelled')
})

test('that Stop is still being saved: nothing is started either', async () => {
  await chat()
  let release = () => {}
  const saved = new Promise<void>((resolve) => (release = resolve))
  let stopped: Promise<{ statusCode: number }> | undefined
  await inTheGap(() => {
    stopped = Promise.resolve(stop())
    return vi.waitFor(() =>
      expect(db.sqlite.prepare('SELECT 1 FROM coding_pending_terminals').all()).toHaveLength(1),
    )
  }, saved)
  const before = launches
  expect(await answered()).toMatchObject({ status: 'failed', stopped: true })
  expect(launches).toBe(before)
  release()
  expect((await stopped)?.statusCode).toBe(202)
  expect(runs()[1]!.status).toBe('cancelled')
})

test('Score closes before it stands in the line: nothing is started', async () => {
  await chat()
  await inTheGap(() => coding.close())
  const before = launches
  const sessionId = `score-${roomId}-coder`
  expect(await coding.compactSession({ agentId: 'coder', sessionId })).toMatchObject({
    why: 'Score was closed in the meantime.',
  })
  expect(launches).toBe(before)
  expect(runs()[1]!.status).toBe('interrupted')
})

test('Stop is for one agent’s chat: another one in the room has nothing to stop', async () => {
  await addAgent({ id: 'second', name: 'Second' })
  await chat()
  expect((await compact('[slow]')).statusCode).toBe(202)
  await sumsUp()
  const other = `/api/agents/second/sessions/score-${roomId}-second/compact/stop`
  const refused = await request('POST', other, {})
  expect([refused.statusCode, refused.json().error.code]).toEqual([409, 'conflict'])
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect((await context()).now).toBe('compacting')
  expect(runs()[1]!.status).toBe('running')
  expect((await stop()).statusCode).toBe(202)
  await vi.waitFor(() => expect(answers()).toHaveLength(1), { timeout: 10_000 })
})

test('between its end and its answer a read doesn’t say that nothing runs', async () => {
  await chat()
  const real = ingest.submit.bind(ingest)
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  const submit = vi.spyOn(ingest, 'submit').mockImplementation(async (observation) => {
    if (observation.source === 'compaction') await held
    return real(observation)
  })
  expect((await compact()).statusCode).toBe(202)
  await vi.waitFor(
    () => expect(submit.mock.calls.some(([one]) => one.source === 'compaction')).toBe(true),
    { timeout: 10_000 },
  )
  expect(runs()[1]!.status).toBe('completed')
  expect((await context()).now).toBe('compacting')
  release()
  await vi.waitFor(() => expect(answers()).toHaveLength(1))
  expect((await context()).now).toBeNull()
})

test('/context says nothing: the size isn’t the old one, it is not known until the next reply', async () => {
  await chat()
  setEnv('SCORE_CODING_FAKE_CONTEXT', 'silent')
  const done = await answered()
  expect(done).toMatchObject({ status: 'compacted', shortening: { before: 62, after: null } })
  expect(await context()).toMatchObject({ used: null, window: 400_000, autoCompactAt: 367_000 })
  await say('@coder [size:90000] And the second?')
  await finished(3)
  expect(await context()).toMatchObject({ used: 90_000, window: 400_000 })
  expect(await shortenings()).toMatchObject([{ before: 62, after: 23 }])
})

test('a turn that ends right after its chat was shortened leaves no old size', async () => {
  await chat('@coder [size:364000] [shortens] [ends] Go through the whole form.')
  expect(await shortenings()).toMatchObject([{ before: 91, after: null }])
  expect((await context()).used).toBeNull()
})

test.each([
  ['Coder', '/api/agents/coder/pause'],
  ['The team', '/api/team/pause'],
])('%s is paused: it is refused, and says so', async (who, url) => {
  await chat()
  const paused = await request('POST', url, {})
  expect(paused.statusCode, paused.body).toBeLessThan(300)
  const refused = await compact()
  expect([refused.statusCode, refused.json().error]).toMatchObject([
    409,
    { code: 'paused', message: `${who} is paused.` },
  ])
  // Paused after the route looked: the runtime looks for itself.
  const sessionId = `score-${roomId}-coder`
  expect(await coding.compactSession({ agentId: 'coder', sessionId })).toMatchObject({
    ...{ status: 'failed', why: `${who} is paused.` },
  })
  expect(runs()).toHaveLength(1)
})

test('the words are one line without what nobody sees, and name no file to the program', async () => {
  await chat()
  await answered(
    'the \u{0}col\u{1b}[31mours \u{202e}of\n/context @/etc/hosts, (@~/a.md) @"b c" and x@y',
  )
  expect(calls().at(-2)!.prompt).toBe(
    '/compact the col[31mours of /context @ /etc/hosts, (@ ~/a.md) @ "b c" and x@ y',
  )
})
