import { APP_SAVE_EVERY_MS, type AppAskResponse, type AppJson, type AppMessageOut } from '@score/contract' // prettier-ignore
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { openChannel, type Channel, type Clock, type News } from './app-channel.ts'
import { QUESTIONS_WAITING_MAX } from './app-messages.ts'
import { ASK_FAILED, TOO_MANY } from './app-words.ts'

/** Time that only the test moves. */
class TestClock implements Clock {
  at = 0
  timers = new Map<number, { run: () => void; due: number }>()
  #next = 1
  now = () => this.at
  set = (run: () => void, after: number) => {
    this.timers.set(this.#next, { run, due: this.at + after })
    return this.#next++
  }
  clear = (timer: unknown) => void this.timers.delete(timer as number)
  async pass(time: number) {
    const until = this.at + time
    for (;;) {
      const next = [...this.timers].filter(([, { due }]) => due <= until).sort(([, a], [, b]) => a.due - b.due)[0] // prettier-ignore
      if (!next) break
      this.timers.delete(next[0])
      this.at = next[1].due
      next[1].run()
      await settle()
    }
    this.at = until
  }
}
/** Messages of a port come as tasks of their own. */
const settle = async () => {
  for (let at = 0; at < 3; at++) await new Promise((done) => setImmediate(done))
}

const open: Stage[] = []
afterEach(() => {
  for (const stage of open.splice(0)) stage.end()
})
class Stage {
  clock = new TestClock()
  heard: AppMessageOut[] = []
  saves: { state: AppJson; at: number }[] = []
  asks: { prompt: string; done: (answer: AppAskResponse) => void; fail: () => void }[] = []
  reads: ((state: AppJson) => void)[] = []
  news: News[] = []
  pongs = true
  saveWorks = true
  acts = 0
  port!: MessagePort
  channel: Channel
  constructor() {
    const inside = {
      postMessage: (_: unknown, origin: string, [port]: [MessagePort]) => {
        expect(origin).toBe('*')
        this.port = port
        port.onmessage = ({ data }: MessageEvent<AppMessageOut>) => {
          if (data.type !== 'ping') this.heard.push(data)
          else if (this.pongs) port.postMessage({ type: 'pong', n: data.n })
        }
      },
    }
    const act = <T>(answer: Promise<T>) => {
      this.acts++
      return answer
    }
    let ping = 0
    this.channel = openChannel(
      { contentWindow: { 0: inside } as unknown as Window },
      {
        read: () =>
          act(new Promise((done) => this.reads.push((state) => done({ data: this.reads.length, at: null, state })))), // prettier-ignore
        save: (state) => {
          this.saves.push({ state, at: this.clock.at })
          return act(this.saveWorks ? Promise.resolve() : Promise.reject(new Error('no')))
        },
        ask: (prompt) =>
          act(new Promise((done, fail) => this.asks.push({ prompt, done, fail: () => fail(new Error('no')) }))), // prettier-ignore
        news: (what) => this.news.push(what),
      },
      this.clock,
      () => ++ping,
    )!
    open.push(this)
  }
  async say(...messages: unknown[]) {
    for (const message of messages) this.port.postMessage(message)
    await settle()
  }
  last = () => this.news.at(-1)
  end() {
    this.channel.close()
    this.port.close()
  }
}

test('data and state come after `ready`, new data without the state', async () => {
  const stage = new Stage()
  stage.channel.changed()
  expect(stage.reads).toHaveLength(0)
  await stage.say({ type: 'ready' })
  stage.reads[0]!('kept')
  await settle()
  expect(stage.heard).toEqual([{ type: 'data', data: 1, at: null }, { type: 'state', state: 'kept' }]) // prettier-ignore
  stage.channel.changed()
  stage.channel.changed()
  stage.reads[1]!('kept')
  await settle()
  // Changed again while it was read: read once more, so the newest is what the app has last.
  stage.reads[2]!('kept')
  await settle()
  expect(stage.heard.slice(2)).toEqual([{ type: 'data', data: 2, at: null }, { type: 'data', data: 3, at: null }]) // prettier-ignore
})

test('a page without an app in it gets no channel', () => {
  const handlers = { read: never, save: never, ask: never, news: never }
  expect(openChannel({ contentWindow: {} as Window }, handlers)).toBeNull()
  expect(openChannel({ contentWindow: null }, handlers)).toBeNull()
})
const never = (): never => {
  throw new Error('nobody asked for this')
}

test('a state is written at most every two seconds, the last one wins, and leaving writes it at once', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(fc.nat(1500), { minLength: 1, maxLength: 25 }), async (gaps) => {
      const stage = new Stage()
      for (const [index, gap] of gaps.entries()) {
        await stage.say({ type: 'save', state: index })
        await stage.clock.pass(gap)
      }
      stage.saves.slice(1).forEach(({ at }, before) => expect(at - stage.saves[before]!.at).toBeGreaterThanOrEqual(APP_SAVE_EVERY_MS)) // prettier-ignore
      stage.channel.close()
      expect(stage.saves.at(-1)!.state).toBe(gaps.length - 1)
      const states = stage.saves.map(({ state }) => state as number)
      expect(states).toEqual([...new Set(states)].sort((a, b) => a - b))
      stage.end()
    }),
    { numRuns: 25 },
  )
})

test('a state that couldn’t be saved is told, and one that could takes it back', async () => {
  const stage = new Stage()
  stage.saveWorks = false
  await stage.say({ type: 'save', state: 1 })
  expect(stage.news).toContainEqual({ is: 'not saved' })
  stage.saveWorks = true
  await stage.say({ type: 'save', state: 2 })
  await stage.clock.pass(APP_SAVE_EVERY_MS)
  expect(stage.news.filter(({ is }) => /saved/.test(is)).at(-1)).toEqual({ is: 'saved' })
})

test('answers reach the question they belong to, one is asked at a time, and ten wait', async () => {
  const outcome = fc.constantFrom('answered', 'refused', 'failed')
  await fc.assert(
    fc.asyncProperty(fc.array(outcome, { minLength: 1, maxLength: 16 }), async (outcomes) => {
      const stage = new Stage()
      await stage.say(...outcomes.map((_, at) => ({ type: 'ask', id: `q${at}`, prompt: `p${at}` })))
      const taken = outcomes.slice(0, QUESTIONS_WAITING_MAX + 1)
      const turnedAway = outcomes.slice(taken.length).map((_, at) => ({ type: 'refused', id: `q${taken.length + at}`, reason: TOO_MANY })) // prettier-ignore
      expect(stage.heard).toEqual(turnedAway)
      const expected = []
      for (const [at, how] of taken.entries()) {
        expect(stage.asks.map(({ prompt }) => prompt)).toEqual(taken.slice(0, at + 1).map((_, n) => `p${n}`)) // prettier-ignore
        const { done, fail } = stage.asks[at]!
        if (how === 'answered') done({ status: 'answered', text: `t${at}` })
        else if (how === 'refused') done({ status: 'refused', reason: `r${at}` })
        else fail()
        const reason = how === 'refused' ? `r${at}` : ASK_FAILED
        expected.push(how === 'answered' ? { type: 'answer', id: `q${at}`, text: `t${at}` } : { type: 'refused', id: `q${at}`, reason }) // prettier-ignore
        await settle()
      }
      expect(stage.heard.slice(turnedAway.length)).toEqual(expected)
      stage.end()
    }),
    { numRuns: 25 },
  )
})

test('U3-4c: a closed or stopped app changes nothing any more, and nothing that was on its way reaches it', async () => {
  const message = fc.constantFrom<unknown>({ type: 'ready' }, { type: 'save', state: 1 }, { type: 'ask', id: 'a', prompt: 'x' }) // prettier-ignore
  const some = fc.array(message, { maxLength: 6 })
  await fc.assert(
    fc.asyncProperty(some, some, fc.boolean(), async (before, after, hostile) => {
      const stage = new Stage()
      await stage.say(...before)
      if (hostile) await stage.say(...Array<string>(200).fill('?'))
      else stage.channel.close()
      if (hostile) expect(stage.last()).toEqual({ is: 'stopped', for: 'unknown' })
      const [acts, heard, news] = [stage.acts, stage.heard.length, stage.news.length]
      await stage.say(...after)
      stage.asks.forEach(({ done }) => done({ status: 'answered', text: 'late' }))
      stage.reads.forEach((done) => done('late'))
      stage.channel.changed()
      stage.channel.flush()
      stage.channel.close()
      await settle()
      await stage.clock.pass(60_000)
      expect([stage.acts, stage.heard.length, stage.news.length]).toEqual([acts, heard, news])
      expect(stage.clock.timers.size).toBe(0)
      stage.end()
    }),
    { numRuns: 40 },
  )
})

test('an app that doesn’t answer for five seconds is silent, and one that does again is back', async () => {
  const stage = new Stage()
  await settle()
  expect(stage.last()).toEqual({ is: 'answering' })
  stage.pongs = false
  await stage.clock.pass(5_000 + 4_999)
  expect(stage.last()).toEqual({ is: 'answering' })
  await stage.clock.pass(1)
  expect(stage.last()).toEqual({ is: 'silent' })
  // Late, but the number is that of the ping which is still out: the first ping was 1.
  await stage.say({ type: 'pong', n: 2 })
  expect(stage.last()).toEqual({ is: 'answering' })
})

test('a computer that slept says nothing about the app', async () => {
  const stage = new Stage()
  await settle()
  stage.pongs = false
  await stage.clock.pass(5_000)
  // Asleep for an hour: the timer comes an hour late.
  const [timer, { run }] = [...stage.clock.timers][0]!
  stage.clock.timers.delete(timer)
  stage.clock.at += 3_600_000
  run()
  expect(stage.last()).toEqual({ is: 'answering' })
  await stage.clock.pass(5_000)
  expect(stage.last()).toEqual({ is: 'silent' })
})

test('a message that brings a port with it counts as one Score doesn’t know', async () => {
  const stage = new Stage()
  const { port1 } = new MessageChannel()
  stage.port.postMessage({ type: 'save', state: 1 }, [port1])
  await settle()
  expect(stage.saves).toEqual([])
})
