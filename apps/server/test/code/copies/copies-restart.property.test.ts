import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import type { ScoreDb } from '../../../src/db/index.ts'
import { dir } from '../../db-helpers.ts'
import { place } from '../helpers.ts'
import { world } from '../remote/helpers.ts'
import { CHAT, commitIn, copies, everything, inCopy } from './helpers.ts'

// The server dies at any step, and another one starts on what is left (decision 239): each copy that is listed is whole, each
// folder has its row, and the project has nothing of Score's in it.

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

test('wherever the server dies, nothing is half made, half begun or half removed after the next start', async () => {
  const ends = new Map<string, number>()
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom('make' as const, 'next' as const, 'instead' as const, 'remove' as const),
      fc.integer({ min: 1, max: 9 }),
      fc.boolean(),
      async (what, diesAt, done) => {
        fs.rmSync(dir, { recursive: true, force: true })
        fs.mkdirSync(dir)
        const h = copies({}, world(place()))
        const { at } = h
        if (what !== 'make') {
          commitIn((await h.start('one')).copy.root, 'agent.txt', 'x')
          at.commit('later.txt', 'later')
        }
        // Its next job can't go on in the copy, and gets another one.
        if (what === 'instead') at.run('branch', '-m', 'main', 'master')
        const before = everything(at.at.own)
        const seen = await h.copies.look(CHAT)
        const [old] = await h.copies.list()

        // Every start of the box and every write to the database is a step. The dead one never goes on.
        let steps = 0
        let dead = false
        const never = new Promise<never>(() => undefined)
        const { db } = at.at
        class Dead extends Error {}
        const mortalDb = {
          read: (work: never) => db.read(work),
          tx(work: never) {
            if (dead) throw new Dead()
            steps += 1
            if (steps === diesAt && !done) dead = true
            if (dead) throw new Dead()
            const result: unknown = db.tx(work)
            if (steps === diesAt) {
              dead = true
              throw new Dead()
            }
            return result
          },
        } as unknown as ScoreDb
        const run = at.box.run
        at.box.run = async (request) => {
          if (dead) return never
          steps += 1
          if (steps === diesAt && !done) dead = true
          if (dead) return never
          const end = await run(request)
          if (steps === diesAt) dead = true
          return dead ? never : end
        }
        const mortal = h.server({ db: mortalDb })
        const work: Promise<unknown> =
          what === 'remove'
            ? mortal.remove(old!.id, { evenWork: true })
            : mortal.startJob(CHAT, { seen, branch: 'two', aside: what === 'instead' })
        const over = await Promise.race([
          work.then(
            () => !dead,
            () => !dead,
          ),
          (async () => {
            while (!dead) await new Promise((resolve) => setTimeout(resolve, 2))
            // What it had begun on the disk comes to its end.
            await new Promise((resolve) => setTimeout(resolve, 20))
            return false
          })(),
        ])
        at.box.run = run

        locks.clear()
        const errors: unknown[] = []
        const next = h.server({ onError: (error) => void errors.push(error) })
        await next.ready
        expect(errors).toEqual([])
        expect(everything(at.at.own)).toEqual(before)
        expect(fs.existsSync(path.join(at.home, 'code/to-copies'))).toBe(false)
        const rows = await next.list()
        const works = h.store.ofChat(CHAT)
        if (what === 'instead') {
          // The chat has one whole copy at every moment, and the old one is aside only beside a new one.
          expect(works?.id === old!.id).toBe(rows.length === 1)
          expect(h.store.get(old!.id)?.set_aside_at === null).toBe(rows.length === 1)
        }
        expect(fs.existsSync(h.place) ? fs.readdirSync(h.place) : []).toEqual(
          rows.map(({ id }) => id).sort(),
        )
        // What was removed is kept, wherever it was cut off.
        if (what === 'remove' && rows.length === 0)
          expect(inCopy(path.join(at.home, 'removed-copies', old!.id, 'copy'), 'show', 'one:agent.txt')).toBe('x') // prettier-ignore
        for (const { state, root, branch, base } of rows) {
          expect(state).toBe('ready')
          expect(inCopy(root, 'branch', '--show-current').trim()).toBe(branch)
          expect(inCopy(root, 'status', '--porcelain')).toBe('')
          if (branch === 'two') expect(inCopy(root, 'rev-parse', 'HEAD').trim()).toBe(base)
          if (what !== 'make' && (what !== 'instead' || root === old!.root))
            expect(inCopy(root, 'show', 'one:agent.txt')).toBe('x')
        }
        if (what === 'next') expect(rows).toHaveLength(1)
        const now = works?.branch ?? 'none'
        ends.set(
          `${what} ${over ? 'over' : 'died'} ${now}`,
          (ends.get(`${what} ${over ? 'over' : 'died'} ${now}`) ?? 0) + 1,
        )
        // And it goes on from there.
        const again = await next.startJob(CHAT, { seen: await next.look(CHAT), branch: 'three', aside: true }) // prettier-ignore
        expect(again.copy).toMatchObject({ branch: 'three', base: seen.head })
      },
    ),
    {
      numRuns: 45,
      // Every step of these two, and one of each other kind, so all the ends below are met.
      examples: [
        ...(['next', 'instead'] as const).flatMap((what) =>
          Array.from(
            { length: 9 },
            (_, n) => [what, n + 1, true] as [typeof what, number, boolean],
          ),
        ),
        ['make', 1, true],
        ['remove', 1, true],
      ],
    },
  )
  // Died with the job begun and not begun, with the copy still there and gone.
  for (const end of [
    'make died none',
    'next died one',
    'next died two',
    'instead died one',
    'instead died two',
    'remove died none',
  ])
    expect(ends.get(end), JSON.stringify([...ends])).toBeGreaterThan(0)
}, 300_000)
