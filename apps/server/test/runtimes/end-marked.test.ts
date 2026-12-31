import { expect, test } from 'vitest'
import { endMarked } from '../../src/runtimes/coding/long-work/end-marked.ts'

// What a check started in a session of its own went on after the try, a few times in a thousand on a busy computer: it was
// just becoming another program, and then it has no surroundings to read.

/** Each process with what is read of it, look by look; the last goes on. */
function machine(all: Record<string, string[]>) {
  const [looks, ended] = [new Map<string, number>(), [] as string[]]
  return {
    ...{ looks, ended },
    processes: () => Object.keys(all).filter((id) => !ended.includes(id)),
    surroundings: (id: string) => {
      const look = looks.get(id) ?? 0
      looks.set(id, look + 1)
      const said = all[id]!
      return said[Math.min(look, said.length - 1)]!
    },
    end: (id: string) => void ended.push(id),
  }
}
const MINE = 'A=1\0MARK=mine\0'

test('one that is just becoming another program is looked at again and ended', async () => {
  const world = machine({ 7: ['', '', MINE], 8: ['MARK=other\0'], 9: [MINE] })
  await endMarked('MARK=mine', new Set(['8']), world)
  expect(world.ended).toEqual(['9', '7'])
})

test('one from before the check that never has any is no reason to wait, and a new one only for a moment', async () => {
  const old = machine({ 7: [''] })
  await endMarked('MARK=mine', new Set(['7']), old)
  expect(old.looks.get('7')).toBe(1)
  const fresh = machine({ 7: [''] })
  await endMarked('MARK=mine', new Set(), fresh)
  expect([fresh.ended, fresh.looks.get('7')]).toEqual([[], 20])
})
