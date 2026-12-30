import { existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import type { DeskKeeper } from '../../src/desks/desks.ts'
import { DeskError, type DeskId } from '../../src/desks/types.ts'
import { turnSharedBrowser } from '../../src/domain/shared-browser.ts'
import { buildDesks, type DeskKind, type ServerDesks } from '../../src/start-server-desks.ts'
import { noteDeskBase } from '../../src/workspace/base.ts'
import { dir } from '../db-helpers.ts'
import { migrated, NOW, storeProfile } from '../engines/engines-helpers.ts'

// What a desk kept is deleted with its agent, wherever it lay, and never while one may still run (R6-8c). No process starts.

const started = vi.hoisted(() => ({ list: [] as string[] }))
vi.mock('node:child_process', async (original) => {
  const real = await original<Record<string, unknown>>()
  const guard = (...args: unknown[]) => {
    started.list.push(String(args[0]))
    throw new Error('A process was started')
  }
  const names = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork', 'exec', 'execSync']
  return { ...real, ...Object.fromEntries(names.map((name) => [name, guard])) }
})

const made: ServerDesks[] = []
afterEach(async () => {
  for (const desks of made.splice(0)) await desks.close()
})

function world({ installationId = 'none' as string | null, kind = true } = {}) {
  const home = mkdtempSync(join(dir, 'desks-'))
  const config = { ...loadConfig({ SCORE_MODE: 'fake', SCORE_HOME: home }), mode: 'live' as const }
  const db = migrated()
  const bases = ['first', 'second'].map((name) => join(home, name))
  for (const base of bases) noteDeskBase(db, base)
  for (const id of ['writer', 'editor']) storeProfile(db, id, 'score')
  const folders = (id: DeskId) => bases.map((base) => join(base, 'desks', id, 'profile'))
  for (const id of ['writer', 'editor', 'shared'])
    for (const folder of folders(id)) mkdirSync(folder, { recursive: true })

  const said = { stop: 'gone' as 'gone' | 'unconfirmed', stopped: [] as string[] }
  const keeper = (): DeskKeeper => ({
    state: () => ({ state: 'off', reason: null }),
    open: () => Promise.reject(new DeskError('Not here.')),
    ...{ pathsOf: () => null, used: () => undefined, tryAgain: () => undefined },
    ...{ running: () => [], whyNot: () => null, endedBecause: () => Promise.resolve(null) },
    lost: () => Promise.resolve(),
    stop: (id) => (said.stopped.push(id), Promise.resolve(said.stop)),
    ...{ close: () => Promise.resolve(), cleanUp: () => Promise.resolve() },
    forget: () => Promise.resolve(),
  })
  const madeUp: DeskKind = {
    keeper,
    proxy: () => ({ listen: () => Promise.resolve(), close: () => Promise.resolve() }),
    ...{ unready: () => null, begin: (cleanUp) => cleanUp(), look: () => Promise.resolve() },
  }
  const errors: unknown[] = []
  const desks = buildDesks({
    ...{ config, db, installationId, madeUp: false, ...(kind ? { kind: madeUp } : {}) },
    onError: (error) => errors.push(error),
    onNote: () => undefined,
  })
  made.push(desks)
  const there = (id: DeskId) => folders(id).filter((folder) => existsSync(folder)).length
  const remove = (id: string) =>
    db.sqlite.prepare('UPDATE agent_profiles SET removed_at = ? WHERE id = ?').run(NOW, id)
  const part = () => desks.make({ mayLeave: () => Promise.resolve(false), allowPort: () => false })
  const copies = (id: DeskId) => bases.map((base) => join(base, 'desks', id, 'program'))
  return { db, desks, said, errors, there, remove, part, copies }
}

test('an agent that is removed leaves no sign-in beside any folder that was ever the base', async () => {
  const { desks, there, remove, errors } = world()
  remove('writer')
  desks.removed('writer')
  await expect.poll(() => there('writer')).toBe(0)
  expect([there('editor'), there('shared')]).toEqual([2, 2])
  // An old agent with the id of the shared browser never takes that one along (R6-3f).
  desks.removed('shared')
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(there('shared')).toBe(2)
  expect(errors).toEqual([])
})

test('while nobody knows that its screen ended nothing is deleted; the next start does it', async () => {
  const { desks, said, there, remove, part } = world()
  said.stop = 'unconfirmed'
  remove('writer')
  desks.removed('writer')
  await expect.poll(() => said.stopped).toEqual(['writer'])
  await part().cleanUp!()
  expect(there('writer')).toBe(2)
  said.stop = 'gone'
  await part().cleanUp!()
  expect([there('writer'), there('editor'), there('shared')]).toEqual([0, 2, 2])
})

test('“Forget this browser” deletes its folders, and only when it has surely ended', async () => {
  const { desks, said, there } = world()
  said.stop = 'unconfirmed'
  expect(await desks.forgetShared()).toBe(false)
  expect(there('shared')).toBe(2)
  said.stop = 'gone'
  expect(await desks.forgetShared()).toBe(true)
  expect([there('shared'), there('writer')]).toEqual([0, 2])
})

test('the shared browser is off for the tools until the person turned it on', () => {
  const { db, part } = world()
  expect(part().unready('shared')).toMatch(/A person has to turn it on/)
  expect(part().unready('own')).toBeNull()
  turnSharedBrowser(db.sqlite, true, NOW)
  expect(part().unready('shared')).toBeNull()
})

test('without an installation of its own no screen starts, no program is looked for and nothing is deleted', async () => {
  const { desks, there, remove, part } = world({ installationId: null, kind: false })
  const desk = part()
  expect(desk.unready('own')).toMatch(/which installation this is/)
  const user = { agentId: 'writer', sessionId: 's', runId: 'r' }
  await expect(desk.open('writer', user, new AbortController().signal)).rejects.toThrow(DeskError)
  remove('writer')
  desks.removed('writer')
  await desk.cleanUp!()
  await desk.look!()
  expect(there('writer')).toBe(2)
  expect(started.list).toEqual([])
})

test('LD-21: stopped desktops leave no copy of what operates them, and the sign-ins of the browsers stay', async () => {
  const { desks, said, there, errors, copies } = world()
  for (const id of ['writer', 'editor']) copies(id).forEach((folder) => mkdirSync(folder))
  await desks.stopDesktops(['writer'])
  expect(said.stopped).toEqual(['writer'])
  // Also that of an agent whose desktop was turned off long ago.
  for (const id of ['writer', 'editor']) expect(copies(id).filter(existsSync)).toEqual([])
  expect([there('writer'), there('editor')]).toEqual([2, 2])
  expect(errors).toEqual([])
})
