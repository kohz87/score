import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { NamedFiles, type AskedName } from './named-files.ts'

const FOLDER = 'f'.repeat(64)

// RT.U1-22: the names on screen are asked about together, and a link is only made of what is there.
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function store() {
  const there = new Set(['a.html'])
  let fails = false
  const asked = vi.fn<(agentId: string, names: string[]) => void>()
  const ask = (agentId: string, names: AskedName[]) => {
    asked(
      agentId,
      names.map(({ name, folder }) => (folder ? `${folder} ${name}` : name)),
    )
    return fails
      ? Promise.reject(new Error('offline'))
      : Promise.resolve(
          names
            .filter(({ name }) => there.has(name))
            .map((one) => ({ ...one, path: one.name, at: one.folder && FOLDER })),
        )
  }
  const names = new NamedFiles(ask)
  const heard = vi.fn()
  names.subscribe(heard)
  return { ask: asked, there, names, heard, fail: (now: boolean) => (fails = now) }
}
const settle = () => vi.advanceTimersByTimeAsync(100)

test('names that come on screen together are one request for each agent, and none is asked twice', async () => {
  const { ask, names, heard } = store()
  names.show('builder', 'a.html')
  names.show('builder', 'a.html')
  names.show('builder', 'missing.md')
  names.show('reviewer', 'a.html')
  expect(names.pathOf('builder', 'a.html')).toBeNull()
  await settle()
  expect(ask.mock.calls).toEqual([
    ['builder', ['a.html', 'missing.md']],
    ['reviewer', ['a.html']],
  ])
  expect([names.pathOf('builder', 'a.html'), names.pathOf('builder', 'missing.md')]).toEqual(['a.html', null]) // prettier-ignore
  expect(heard).toHaveBeenCalled()
  names.show('builder', 'a.html')
  await settle()
  expect(ask).toHaveBeenCalledTimes(2)
})

test('after the agent worked its names are looked at again: a new file becomes a link, one that went stops being one', async () => {
  const { ask, there, names } = store()
  const gone = names.show('builder', 'off-screen.md')
  names.show('builder', 'a.html')
  names.show('builder', 'new.md')
  await settle()
  gone()
  there.delete('a.html')
  there.add('new.md')
  names.refresh('builder')
  // The link stays until the answer is there.
  expect(names.pathOf('builder', 'a.html')).toBe('a.html')
  await settle()
  expect(ask.mock.lastCall).toEqual(['builder', ['a.html', 'new.md']])
  expect([names.pathOf('builder', 'a.html'), names.pathOf('builder', 'new.md')]).toEqual([null, 'new.md']) // prettier-ignore
})

test('without an answer a name is words, and is asked about again later; very many go in several requests', async () => {
  const { ask, names, fail } = store()
  fail(true)
  names.show('builder', 'a.html')
  await settle()
  expect(names.pathOf('builder', 'a.html')).toBeNull()
  fail(false)
  names.refresh('builder')
  await settle()
  expect(names.pathOf('builder', 'a.html')).toBe('a.html')
  ask.mockClear()
  for (let n = 0; n < 450; n += 1) names.show('builder', `${n}.md`)
  await settle()
  expect(ask.mock.calls.map(([, some]) => some.length)).toEqual([200, 200, 50])
})

test('RF-5: the same name in two messages of a coding agent is asked about for each, with the folder it was found in', async () => {
  const { ask, names } = store()
  names.show('coder', 'a.html', 'of:one')
  names.show('coder', 'a.html', 'of:two')
  names.show('coder', 'a.html')
  await settle()
  expect(ask.mock.calls).toEqual([['coder', ['of:one a.html', 'of:two a.html', 'a.html']]])
  expect(names.pathOf('coder', 'a.html', 'of:one')).toBe('a.html')
  expect(names.folderOf('coder', 'a.html', 'of:one')).toBe(FOLDER)
  expect(names.folderOf('coder', 'a.html')).toBeUndefined()
  expect(names.pathOf('coder', 'a.html', 'of:three')).toBeNull()
})
