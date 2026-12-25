import fc from 'fast-check'
import { expect, test } from 'vitest'
import { briefToday } from '../../src/domain/looking/briefs.ts'
import { lookingOfMain } from '../../src/domain/looking/settings.ts'
import { moveTask } from '../../src/domain/score-tasks/store.ts'
import { engineSuite } from '../score/engine-helpers.ts'
import { withMemory } from '../score/memory-tools-helpers.ts'
import { lookingWorld } from './world.ts'

engineSuite()
withMemory()

const HOUR = 3_600_000

// U5-1af: what waits is counted whole, and what reads the same is one line (RT.U5-1, step C).

test('U5-1af: equal asks are one line; the lines and "more" together count every ask, and only what still waits', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.tuple(fc.nat(80), fc.boolean()), {
        ...{ minLength: 1, maxLength: 90, size: 'max' as const },
      }),
      async (asks) => {
        const w = await lookingWorld(undefined, { at: '2026-12-23T07:00:00.000Z' })
        w.set({ brief: {} })
        const move = (id: string, how: 'block' | 'unblock') =>
          w.db.tx((tx) => moveTask(tx, id, how, w.now(), { text: 'Which?' } as never))
        const all = asks.map(([title, ends]) => {
          const id = w.task(`Ask ${title}`, { assignee: 'builder' })
          move(id, 'block')
          return { id, title, ends }
        })
        w.time += HOUR
        await w.tick()
        const seen = () => briefToday(w.sqlite, lookingOfMain(w.sqlite)!, w.now())!
        const before = seen()
        const kinds = new Set(all.map(({ title }) => title)).size
        expect(before.waits).toHaveLength(Math.min(50, kinds))
        expect(new Set(before.waits.map(({ text }) => text)).size).toBe(before.waits.length)
        const sum = before.waits.reduce((n, { count }) => n + count, before.more.waits)
        expect(sum).toBe(all.length)
        for (const { id, ends } of all) if (ends) move(id, 'unblock')
        for (const { text, over, count } of seen().waits) {
          const same = all.filter(({ title }) => text.startsWith(`“Ask ${title}”`))
          const left = same.filter(({ ends }) => !ends).length
          expect(over).toBe(left === 0)
          expect(count).toBe(left || same.length)
        }
      },
    ),
    { numRuns: 15 },
  )
}, 120_000)

test('S5-3: every line about one task opens it, also in a chat; several with one name open the board until one is left', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.record({ title: fc.nat(3), room: fc.boolean(), ends: fc.boolean() }), {
        ...{ minLength: 1, maxLength: 8 },
      }),
      async (asks) => {
        const w = await lookingWorld(undefined, { at: '2026-12-23T07:00:00.000Z' })
        w.set({ brief: {} })
        const roomId = w.home().roomId
        const move = (id: string, how: 'block' | 'unblock') =>
          w.db.tx((tx) => moveTask(tx, id, how, w.now(), { text: 'Which?' } as never))
        const all = asks.map(({ title, room, ends }) => {
          const id = w.task(`Ask ${title}`, { assignee: 'builder', ...(room ? { roomId } : {}) })
          move(id, 'block')
          return { id, title, ends }
        })
        w.time += HOUR
        await w.tick()
        const seen = () => briefToday(w.sqlite, lookingOfMain(w.sqlite)!, w.now())!.waits
        const right = (left: typeof all) => {
          for (const { text, link, over } of seen()) {
            const same = left.filter(({ title }) => text.startsWith(`“Ask ${title}”`))
            if (!over) expect(link).toBe(same.length === 1 ? `/b/tasks/${same[0]!.id}` : '/b/tasks')
          }
        }
        right(all)
        for (const { id, ends } of all) if (ends) move(id, 'unblock')
        right(all.filter(({ ends }) => !ends))
      },
    ),
    { numRuns: 25 },
  )
}, 120_000)
