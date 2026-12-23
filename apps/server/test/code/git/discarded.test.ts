import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { createUndoStore, UNDO_MS } from '../../../src/code/git/undo-store.ts'
import { dir } from '../../db-helpers.ts'
import { refusal, seen, work } from './helpers.ts'

// U4-11f: what was discarded can be had back for 7 days from any browser, so the server lists it.

test('U4-11f: the list has each discard, the newest first, until it is used or its 7 days are over', async () => {
  const at = work(dir)
  const list = () => at.git.discarded(at.folder)
  expect(await list()).toEqual([])
  const discard = async (...names: string[]) => {
    for (const name of names) at.put(name, 'mine\n')
    at.clock.now += 1000
    return (await at.git.discard(at.folder, seen(await at.state(), ...names))).undo
  }
  const one = await discard('a.txt')
  const two = await discard('b.txt', 'new/größe.txt')
  expect(await list()).toEqual([
    { ...two, path: 'b.txt', count: 2 },
    { ...one, path: 'a.txt', count: 1 },
  ])
  // Another start of the server, and a folder that isn't this one.
  const again = createUndoStore(at.home, () => at.clock.now)
  expect(await again.list(at.folder.key)).toEqual(await list())
  expect(await again.list('0'.repeat(64))).toEqual([])

  await at.git.undo(at.folder, two.id)
  expect((await list()).map(({ id }) => id)).toEqual([one.id])
  // Asked for once more, as after an answer that was lost.
  expect(await refusal(at.git.undo(at.folder, two.id))).toBe('done')
  at.clock.now = Date.parse(one.until) - 1
  await again.tidy()
  expect(await list()).toHaveLength(1)
  at.clock.now += UNDO_MS
  expect(await list()).toEqual([])
  await again.tidy()
  expect(fs.readdirSync(path.join(at.home, 'code/undo', at.folder.key))).toEqual([])
})

test('U4-11f: one that couldn’t be brought back stays in the list; one that took nothing away isn’t in it', async () => {
  const at = work(dir)
  at.put('a.txt', 'mine\n')
  const files = seen(await at.state(), 'a.txt')
  await at.git.discard(at.folder, files)
  at.put('a.txt', 'an agent wrote this\n')
  const { discarded } = at.git
  const [first] = await discarded(at.folder)
  expect(await refusal(at.git.undo(at.folder, first!.id))).toMatch(/^409/)
  expect(await discarded(at.folder)).toEqual([first])
  // Changed between the copy and the act, so nothing was discarded.
  const now = seen(await at.state(), 'a.txt')
  const { run } = at.box
  at.box.run = async (request) => {
    const end = await run(request)
    at.put('a.txt', 'and this\n')
    return end
  }
  expect(await refusal(at.git.discard(at.folder, now))).toMatch(/^409/)
  expect(await discarded(at.folder)).toEqual([first])
})

test('U4-11f: a copy from before there was a list, and a note that is half written, say what they hold', async () => {
  const at = work(dir)
  at.put('größe.txt', 'mine\n')
  await at.git.discard(at.folder, seen(await at.state(), 'größe.txt'))
  const [one] = await at.git.discarded(at.folder)
  const note = path.join(at.home, 'code/undo', at.folder.key, `${one!.id}.names`)
  for (const break_ of [() => fs.rmSync(note), () => fs.writeFileSync(note, '{"pa')]) {
    break_()
    expect(await at.git.discarded(at.folder)).toEqual([one])
  }
})
