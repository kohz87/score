import fc from 'fast-check'
import { expect, test } from 'vitest'
import { migrate } from '../../src/db/migrate.ts'
import { answerCommand } from '../../src/telegram/commands.ts'
import { botOf } from '../../src/telegram/store.ts'
import { migrationDir, open } from '../db-helpers.ts'
import { ROOM, World } from './world.ts'

// `/to` has 40 buttons at most. By name a new chat with a late letter was left out for good: which ones are there goes by use.

const MOST = 40
const ME = { id: 4711, name: 'Sam' }
const day = (n: number) => new Date(Date.UTC(2010, 0, 1) + n * 86_400_000).toISOString()

test('/to offers every chat while they fit, else those used last, by name, and says how many are left', async () => {
  const db = open()
  migrate(db, migrationDir)
  const world = new World(db)
  await world.link(ME)
  const { sqlite } = db
  // Rooms with their day, and for some the day of their newest message.
  const chats = fc.uniqueArray(fc.record({ made: fc.nat(2000), said: fc.option(fc.nat(2000)) }), {
    minLength: 1,
    maxLength: 70,
    size: 'max',
    selector: ({ made }) => made,
  })
  fc.assert(
    fc.property(chats, (all) => {
      sqlite.exec("SAVEPOINT one; DELETE FROM messages WHERE room_id <> 'none'")
      try {
        const add = sqlite.prepare(
          `INSERT INTO rooms (id, name, kind, members, created_at, updated_at) VALUES (?, ?, 'room', '[]', ?, ?)`,
        )
        const say = sqlite.prepare(
          `INSERT INTO messages (id, room_id, author_kind, "to", parts, refs, streaming, created_at, updated_at)
           VALUES (?, ?, 'you', '[]', '[]', '[]', 0, ?, ?)`,
        )
        const name = (n: number) => `Chat ${String(n).padStart(3, '0')}`
        all.forEach(({ made, said }, n) => {
          add.run(`c${n}`, name(n), day(made), day(made))
          if (said !== null) say.run(`m${n}`, `c${n}`, day(made + said), day(made + said))
        })
        const { text, buttons } = answerCommand(sqlite, botOf(sqlite)!, 'to', world.now)
        const offered = buttons!.flat().map((button) => button.text.replace('Room: ', ''))
        // The room the made-up world has is younger than all of these.
        const [own] = sqlite.prepare('SELECT name FROM rooms WHERE id = ?').all(ROOM)
        const used = all.map(({ made, said }, n) => ({ name: name(n), at: made + (said ?? 0) }))
        const mine = used.filter((chat) => offered.includes(chat.name))
        const left = used.filter((chat) => !offered.includes(chat.name))
        expect(offered).toContain(String(own!['name']))
        expect(offered).toHaveLength(Math.min(MOST, all.length + 1))
        expect(offered).toEqual([...offered].sort())
        if (left.length === 0) expect(text).not.toContain('more can be picked')
        else {
          expect(text).toContain(`${left.length} more can be picked in Score.`)
          expect(Math.min(...mine.map(({ at }) => at))).toBeGreaterThanOrEqual(
            Math.max(...left.map(({ at }) => at)),
          )
        }
      } finally {
        sqlite.exec('ROLLBACK TO one; RELEASE one')
      }
    }),
    { numRuns: 60, interruptAfterTimeLimit: 20_000, markInterruptAsFailure: true },
  )
  await world.service.stop()
})
