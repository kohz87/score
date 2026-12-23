import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { boardImageSize } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { KEPT_AFTER_DELETE_MS, tidyBoards } from '../../../src/domain/boards/tidy.ts'
import { MediaStore } from '../../../src/media/store.ts'
import { png } from '../../media-fixtures.ts'
import { act, card, desk, onServer, START, YOU } from './helpers.ts'

// U2-8b: the file of an image is there as long as its board could show it, now or after an undo, however old it is and
// however full the store. The real clean-up of files and of boards, in any order with the work on two boards.

const DAY = 24 * 60 * 60 * 1000
const SIZE = 100
const steps = fc.array(
  fc.record({
    does: fc.oneof(
      { weight: 3, arbitrary: fc.constantFrom('upload' as const, 'add' as const) },
      { weight: 2, arbitrary: fc.constantFrom('delete' as const, 'undo' as const) },
      { weight: 2, arbitrary: fc.constantFrom('wait' as const, 'sweep' as const) },
      { weight: 1, arbitrary: fc.constant('remove board' as const) },
    ),
    a: fc.nat({ max: 999 }),
    b: fc.nat({ max: 999 }),
  }),
  { minLength: 10, maxLength: 60 },
)

test('no clean-up and no full store takes a file that a board can still show; every other one goes (U2-8b)', async () => {
  const server = desk()
  const { boards, db, clock } = server
  let [undone, evicted, swept] = [0, 0, 0]
  await fc.assert(
    fc.asyncProperty(steps, async (list) => {
      clock.now = START
      for (const { id } of boards.list()) await boards.remove(id)
      tidyBoards(db, { now: Date.parse('2100-01-01T00:00:00.000Z') })
      db.sqlite.exec('DELETE FROM media')
      const dir = mkdtempSync(join(tmpdir(), 'score-board-media-'))
      const media = new MediaStore(db, dir, { quotaBytes: 6 * SIZE, clock: () => clock.now })
      const open = [(await boards.make('One')).id, (await boards.make('Two')).id]
      const deleted = new Map<string, number>()
      const files = new Set<string>()
      /** Which board has shown the file, now or once. */
      const shown = new Map<string, Set<string>>()
      const changes: { board: string; seq: number }[] = []
      const needed = (id: string) =>
        [...(shown.get(id) ?? [])].some(
          (board) => clock.now - (deleted.get(board) ?? clock.now) < KEPT_AFTER_DELETE_MS,
        )
      const allThere = () => {
        for (const id of files)
          if (needed(id)) expect(media.read(id), 'a file that is needed').not.toBeNull()
      }
      const pick = <T>(from: readonly T[], n: number) => from[n % (from.length || 1)]
      let made = 0
      try {
        for (const { does, a, b } of list) {
          const board = pick(open, a)
          if (does === 'upload') {
            const all = [...files].filter((id) => media.has(id)).length
            try {
              const { mediaId } = media.store(png(SIZE - 8, (made += 1)))
              files.add(mediaId)
              if ([...files].filter((id) => media.has(id)).length <= all) evicted += 1
            } catch (error) {
              // Full of files that are needed: then it says so and takes nothing.
              expect(error).toMatchObject({ status: 507 })
              expect([...files].filter(needed).length).toBeGreaterThanOrEqual(6)
            }
          } else if (does === 'add' && board) {
            const mediaId = pick([...files], b)
            if (!mediaId) continue
            const image = { mediaId, w: 1_600, h: 900 }
            const item = card({ kind: 'image', image, ...boardImageSize(image, 480) })
            const result = await act(server, board, YOU, { type: 'add', item })
            expect(result.status === 'applied').toBe(media.has(mediaId))
            if (result.status !== 'applied') continue
            shown.set(mediaId, (shown.get(mediaId) ?? new Set()).add(board))
            changes.push({ board, seq: result.seq })
          } else if (does === 'delete' && board) {
            const id = pick(onServer(server, board).items, b)?.id
            const result = id && (await act(server, board, YOU, { type: 'delete', id }))
            if (result && result.status === 'applied') changes.push({ board, seq: result.seq })
          } else if (does === 'undo') {
            const last = pick(changes, b)
            if (!last || !open.includes(last.board)) continue
            const answer = await boards.undo(last.board, randomUUID(), last.seq, YOU)
            undone += answer.undone.length
          } else if (does === 'remove board' && board && b % 3 === 0) {
            await boards.remove(board)
            // The board is stamped by the real clock of its table; this test has one of its own.
            db.sqlite
              .prepare('UPDATE boards SET deleted_at = ? WHERE id = ?')
              .run(new Date(clock.now).toISOString(), board)
            deleted.set(board, clock.now)
            open.splice(open.indexOf(board), 1)
          } else if (does === 'wait') clock.now += (1 + (a % 40)) * DAY
          else if (does === 'sweep') {
            tidyBoards(db, { now: clock.now })
            swept += media.sweep().removed
          }
          for (const id of open)
            for (const { image } of onServer(server, id).items)
              expect(media.info(image!.mediaId)).not.toBeNull()
          allThere()
        }
        // In the end nothing is kept for longer than it is needed.
        clock.now += 31 * DAY
        tidyBoards(db, { now: clock.now })
        media.sweep()
        const left = [...files].filter((id) => media.has(id))
        expect(left.sort()).toEqual([...files].filter(needed).sort())
        allThere()
        expect(db.sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([])
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }),
    { numRuns: 60 },
  )
  // It came to all of it.
  for (const often of [undone, evicted, swept]) expect(often).toBeGreaterThan(5)
}, 120_000)
