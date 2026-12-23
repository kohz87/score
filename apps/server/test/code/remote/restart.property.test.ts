import fs from 'node:fs'
import path from 'node:path'
import { CODE_ASK_OPEN_MS } from '@score/contract'
import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import type { RemoteGit } from '../../../src/code/remote/remote-git.ts'
import { dir } from '../../db-helpers.ts'
import { place, type Place } from '../helpers.ts'
import { allow, askNow, elsewhere, press, serve, world } from './helpers.ts'

// The server dies at any step of a push or pull, and another one starts on what is left. The question is spent or closed, never
// open and half done, and one answer never pushes twice.

// The locks live in the server's memory and die with it. Here both servers are one process, so they are let go by hand.
const locks = vi.hoisted(() => new Map<string, Promise<unknown>>())
vi.mock('../../../src/keyed-lock.ts', () => ({
  withKeyedLock<T>(key: string, work: () => Promise<T>): Promise<T> {
    const run = (locks.get(key) ?? Promise.resolve()).then(work, work)
    locks.set(
      key,
      run.catch(() => undefined),
    )
    return run
  },
}))

/** Everything the server stores, or asks Git or the box for, is a step; at its n-th it dies, before or after it is done. */
function mortal(diesAt: number, done: boolean) {
  const never = new Promise<never>(() => undefined)
  let steps = 0
  const state = { dead: false }
  const step = async <T>(work: () => Promise<T>): Promise<T> => {
    if (state.dead) return never
    steps += 1
    const last = steps === diesAt
    if (last && !done) {
      state.dead = true
      return never
    }
    const result = await work()
    if (last) state.dead = true
    return state.dead ? never : result
  }
  return { state, step }
}

test('wherever the server dies: the ask is spent or closed, the end is known or said to be unknown, and nothing goes twice', async () => {
  const ends = new Map<string, number>()
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 1, max: 45 }),
      fc.boolean(),
      fc.constantFrom('push' as const, 'pull' as const),
      async (diesAt, done, way) => {
        fs.rmSync(dir, { recursive: true, force: true })
        fs.mkdirSync(dir)
        const at = world(place())
        const first = at.head()
        if (way === 'pull') {
          at.run('push', '-q', at.bare, 'main')
          elsewhere(at, 'b.txt', 'b\n')
        }
        const before = at.arrived()
        const { state, step } = mortal(diesAt, done)
        let pushes = 0
        const wrap = (git: RemoteGit): RemoteGit => ({
          local: (...args) => step(() => git.local(...args)),
          network: (...args) =>
            step(() => {
              if (args[1].includes('push')) pushes += 1
              return git.network(...args)
            }),
        })
        const ingest: Pick<Place['ingest'], 'submit'> = {
          submit: (...args) => step(() => at.at.ingest.submit(...args)),
        }
        const run = at.box.run
        at.box.run = (request) => step(() => run(request))
        const one = serve(at, {}, { wrap, ingest })
        const work = press(one, way, at).then((ask) => allow(one, ask))
        work.catch(() => undefined)
        const over = await Promise.race([
          work.then(() => true),
          (async () => {
            while (!state.dead) await new Promise((resolve) => setTimeout(resolve, 2))
            return false
          })(),
        ])
        at.box.run = run

        locks.clear()
        const next = serve(at)
        await Promise.all([next.asks.ready, next.remote.ready])
        const [ask, ...others] = next.asks.list()
        expect(others).toEqual([])
        if (ask) {
          expect(['expired', 'used']).toContain(ask.state)
          // Nothing arrived without a used answer, and a used one has an end.
          if (ask.state === 'used') expect(ask.result).not.toBeNull()
          else expect(at.arrived()).toBe(before)
          if (way === 'push' && ask.result?.state === 'ok') expect(at.arrived()).toBe(first)
          if (ask.result?.state === 'unknown')
            expect(ask.result.text).toMatch(
              way === 'push' ? /Look at the remote/ : /Look at the folder/,
            )
          await expect(next.asks.answer(ask.id, 'allow', ask.digest)).rejects.toThrow()
        } else expect(at.arrived()).toBe(before)
        expect(pushes).toBeLessThanOrEqual(1)
        const end = over ? 'over' : ask ? `${ask.state} ${ask.result?.state ?? ''}` : 'no ask'
        ends.set(end, (ends.get(end) ?? 0) + 1)
        // Nothing is left on its way, and a new press works.
        expect(fs.existsSync(path.join(at.home, 'code/transfer'))).toBe(false)
        const again = await allow(next, await press(next, way, at))
        expect(again.state).toBe('ok')
        expect(next.errors).toEqual([])
      },
    ),
    { numRuns: 40 },
  )
  console.info('a server that dies', Object.fromEntries(ends))
  // Before a question, after an answer, and not at all; an open question is the next test.
  expect(ends.size).toBeGreaterThan(2)
}, 240_000)

test('a server that dies while the question is open: it is closed, and its answer pushes nothing', async () => {
  const at = world()
  const ask = await press(serve(at), 'push', at)
  const next = serve(at)
  await next.asks.ready
  expect(askNow(next, ask.id)).toMatchObject({ state: 'expired', result: null })
  await expect(allow(next, ask)).rejects.toThrow(/answered or closed already/)
  expect(at.arrived()).toBeNull()
})

test('after 10 minutes, or in another folder by then, "Allow" pushes nothing', async () => {
  const at = world()
  const server = serve(at)
  const late = await press(server, 'push', at)
  await at.clock.pass(CODE_ASK_OPEN_MS + 1)
  await expect(allow(server, late)).rejects.toThrow(/answered or closed already/)
  const moved = await press(server, 'push', at)
  at.at.team.get('builder')!.cwd = at.at.site
  await expect(allow(server, moved)).rejects.toThrow(/another folder now/)
  expect(askNow(server, moved.id).state).toBe('open')
  at.at.team.get('builder')!.cwd = at.at.own
  Object.assign(at.at.docker, { ready: false, reason: 'Docker isn’t running.' })
  await expect(allow(server, moved)).rejects.toThrow('Docker isn’t running.')
  expect(at.arrived()).toBeNull()
})
