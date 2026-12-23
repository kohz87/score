import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  addAgent,
  afterEachHarness,
  app,
  backend,
  beforeEachHarness,
  boot,
  coding,
  dir,
  errors,
  finished,
  home,
  makeRoom,
  processLaunches,
  replies,
  request,
  roomId,
  runs,
  say,
  workspace,
  launches,
} from './coding-units-runtime-helpers.ts'
import { HAS_BWRAP, standIn, type StandIn } from './turn-lock-standin.ts'

// RT.CC-4: the same lock through the supervised units: the real supervisor starts bwrap, only systemd is made up.

let made: StandIn
beforeEach(async () => {
  await beforeEachHarness()
  made = standIn(dir, home)
  await again()
})
afterEach(async () => {
  await afterEachHarness()
  await vi.waitFor(() => expect(made.running()).toEqual([]), { timeout: 10_000 })
})
async function again(options: Parameters<typeof boot>[0] = {}) {
  await coding.close()
  await app.close()
  await boot({ person: made.person, locator: made.locator(), ...options })
}
const agy = (over: Record<string, unknown> = {}) =>
  addAgent({
    ...{ id: 'agy1', name: 'Agy', runtime: 'antigravity', permission: 'read-only' },
    ...over,
  })

describe.skipIf(!HAS_BWRAP)('in the real bwrap', () => {
  test.each(['read-only', 'workspace-write'] as const)(
    'a unit at %s starts the program inside the lock',
    async (permission) => {
      const own = join(made.person, '.gemini')
      const paths = {
        workspace: join(workspace, 'new.txt'),
        settings: join(own, 'settings.json'),
        letter: join(made.person, 'letter.txt'),
        kept: join(own, 'antigravity-cli/conversations/one.db'),
      }
      writeFileSync(join(home, 'secret.key'), 'made up')
      made.plan({
        write: [paths.workspace, paths.settings, paths.kept],
        read: [paths.letter, join(home, 'secret.key'), paths.settings],
      })
      expect(backend.status.kind).toBe('unit')
      await agy({ permission })
      await makeRoom()
      await say('@agy1 try it')
      await finished()
      expect(runs()[0], JSON.stringify(errors.map(String))).toMatchObject({ status: 'completed' })
      expect(launches()).toHaveLength(1)
      expect(processLaunches).toBe(0)
      const [report] = made.reports('agy1')
      expect(report!.write).toEqual({
        [paths.workspace]: permission === 'workspace-write' ? 'done' : 'EROFS',
        [paths.settings]: 'EROFS',
        [paths.kept]: 'done',
      })
      expect(report!.read).toEqual({
        [paths.letter]: 'ENOENT',
        [join(home, 'secret.key')]: 'ENOENT',
        [paths.settings]: 'done',
      })
      expect(existsSync(paths.workspace)).toBe(permission === 'workspace-write')
      expect(readFileSync(paths.settings, 'utf8')).toBe('{"made":"up"}')
      expect(existsSync(join(made.kept('agy1'), 'conversations/one.db'))).toBe(true)
      expect(Object.keys(report!.env).sort()).toEqual(['HOME', 'LANG', 'PATH', 'PWD'])
      expect(report!.open.filter((path) => path.startsWith(dir))).toEqual([])
    },
  )

  test('Stop ends everything inside, and the unit is proven empty', async () => {
    made.plan({ hang: true })
    await agy()
    await makeRoom()
    await say('@agy1 stay')
    await vi.waitFor(
      () => {
        expect(made.running().length).toBeGreaterThanOrEqual(3)
        expect(replies()[0]?.parts.length).toBeGreaterThan(0)
      },
      { timeout: 15_000 },
    )
    await request('POST', `/api/rooms/${roomId}/messages/${replies()[0]!.id}/stop`)
    await finished()
    expect(runs()[0]!.status).toBe('cancelled')
    await vi.waitFor(() => expect(made.running()).toEqual([]), { timeout: 5_000 })
    expect(launches()[0]).toMatchObject({ held: 0 })
  })

  test('the time limit ends it too', async () => {
    await again({ maxTurnMs: 3_000 })
    made.plan({ hang: true })
    await agy()
    await makeRoom()
    await say('@agy1 stay')
    await finished()
    expect(runs()[0]).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/^Stopped after/),
    })
    expect(made.reports('agy1')).toHaveLength(1)
    await vi.waitFor(() => expect(made.running()).toEqual([]), { timeout: 5_000 })
  })
})
