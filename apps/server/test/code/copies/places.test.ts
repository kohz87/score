import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import {
  copyRoot,
  makeCopyFolder,
  removeCopy,
  removeTree,
} from '../../../src/code/copies/copy-place.ts'
import { refusal } from '../git/helpers.ts'
import { CHAT, commitIn, copies, everything } from './helpers.ts'

// Score's own place for copies (decision 239).

const ID = '00000000-0000-4000-8000-000000000001'

test('a place that is a link is refused before anything is made', async () => {
  const h = copies()
  const outside = h.at.at.outside
  fs.symlinkSync(outside, h.place)
  expect(await refusal(h.start())).toMatch(/is a link to another place/)
  expect([fs.readdirSync(outside), await h.copies.list()]).toEqual([[], []])
})

test('a place that became a link later: nothing behind it is removed', async () => {
  const h = copies()
  const { copy } = await h.start()
  const moved = path.join(h.at.at.outside, 'moved')
  fs.renameSync(h.place, moved)
  fs.symlinkSync(moved, h.place)
  const before = everything(moved)
  expect(await refusal(h.copies.remove(copy.id, { evenWork: true }))).toMatch(/couldn’t remove/)
  expect(everything(moved)).toEqual(before)
  // It is still listed, and goes once the place is itself again.
  expect(await h.copies.list()).toHaveLength(1)
  fs.unlinkSync(h.place)
  fs.renameSync(moved, h.place)
  await h.copies.remove(copy.id)
  expect(await h.copies.list()).toEqual([])
  expect((await h.copies.look(CHAT)).copy).toBeNull()
})

test('only a folder with a copy’s name, right below the place, can be removed', async () => {
  const h = copies()
  for (const [root, id] of [
    [h.at.at.own, ID],
    [h.at.at.own, path.basename(h.at.at.own)],
    [path.join(h.base, ID), ID],
    [path.join(h.place, ID, ID), ID],
    [path.join(h.place, '..'), '..'],
    [h.place, '_copies'],
  ] as const)
    await expect(removeCopy(root, id), root).rejects.toThrow('This isn’t a copy')
  // One that isn't there is gone already, but not when the whole place is away.
  await expect(removeCopy(path.join(h.place, ID), ID)).rejects.toThrow('isn’t there')
  fs.mkdirSync(h.place)
  await removeCopy(path.join(h.place, ID), ID)
})

test('a copy with folders of its own above it goes with them, and nothing beside it does', async () => {
  const h = copies()
  const other = ID.replace(/1$/, '2')
  fs.mkdirSync(h.place)
  for (const levels of [0, 1, 3]) {
    const [root, beside] = [copyRoot(h.place, ID, levels), copyRoot(h.place, other, levels)]
    for (const one of [root, beside]) {
      await makeCopyFolder(one)
      fs.writeFileSync(path.join(one, 'work.txt'), 'x')
    }
    expect(path.relative(h.place, root).split('/')).toHaveLength(levels + 1)
    await removeCopy(root, ID)
    expect(fs.readdirSync(h.place)).toEqual([levels ? `${other}.above` : other])
    await removeCopy(beside, other)
  }
  for (const wrong of [
    path.join(h.place, `${other}.above`, ID),
    path.join(h.place, 'up', ID),
    path.join(h.base, `${ID}.above`, ID),
  ])
    await expect(removeCopy(wrong, ID), wrong).rejects.toThrow('This isn’t a copy')
})

test('names that aren’t UTF-8 and folders without any rights are removed too', async () => {
  const h = copies()
  const odd = (folder: string) => Buffer.concat([Buffer.from(`${folder}/caf`), Buffer.from([0xe9])])
  fs.writeFileSync(odd(h.at.at.own), 'x')
  h.at.run('add', '-A')
  h.at.run('commit', '-qm', 'Odd')
  const { copy } = await h.start()
  const shut = path.join(copy.root, 'node_modules')
  fs.mkdirSync(path.join(shut, 'in'), { recursive: true })
  fs.mkdirSync(odd(shut))
  fs.writeFileSync(Buffer.concat([odd(shut), Buffer.from('/x')]), 'x')
  fs.chmodSync(odd(shut), 0)
  fs.chmodSync(shut, 0)
  // Nothing beside it says how to make these packages again, so the person is told of them first.
  const { kept, seen } = await h.copies.lost(copy.id)
  expect(kept).toEqual([{ name: 'node_modules', count: 1 }])
  await h.copies.remove(copy.id, { evenWork: seen })
  expect([fs.readdirSync(h.place), h.errors]).toEqual([[], []])
  const aside = path.join(h.at.home, 'removed-copies', copy.id, 'copy/node_modules')
  fs.chmodSync(aside, 0o700)
  fs.chmodSync(odd(aside), 0o700)
  expect(fs.existsSync(Buffer.concat([odd(aside), Buffer.from('/x')]))).toBe(true)
})

test('another disk inside a copy stays as it is', async () => {
  const h = copies()
  const { copy } = await h.start()
  const before = everything(copy.root)
  const { dev } = fs.statSync(copy.root)
  // No test can mount one, so the copy is said to be on another disk than its place.
  await expect(removeTree(h.place, Buffer.from(copy.id), dev + 1)).rejects.toThrow('Another disk')
  expect(everything(copy.root)).toEqual(before)
})

test('while the place is away a copy stays in the list, and goes from it only with the person’s yes', async () => {
  const h = copies()
  const { copy } = await h.start()
  commitIn(copy.root, 'work.txt', 'work')
  fs.renameSync(h.place, `${h.place}-away`)
  expect(await refusal(h.copies.remove(copy.id))).toMatch(/isn’t there right now/)
  expect(await h.copies.list()).toHaveLength(1)
  fs.renameSync(`${h.place}-away`, h.place)
  expect(await refusal(h.copies.remove(copy.id))).toMatch(/isn’t merged/)
  fs.renameSync(h.place, `${h.place}-away`)
  await h.copies.remove(copy.id, { evenWork: true })
  expect(await h.copies.list()).toEqual([])
})

test('while the place is away, no job begins, also when a removal was cut off', async () => {
  const h = copies()
  await h.start()
  fs.renameSync(h.place, `${h.place}-away`)
  expect(await refusal(h.start())).toMatch(/409.*isn’t there right now/)
  h.at.at.db.sqlite.exec("UPDATE work_copies SET state = 'removing'")
  expect(await refusal(h.start())).toMatch(/409.*isn’t there right now/)
  expect(await h.copies.list()).toHaveLength(1)
})
