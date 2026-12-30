import { linkSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { duplexPair, type Duplex } from 'node:stream'
import { expect, vi } from 'vitest'
import { DESKTOP_PROGRAMS } from '../../../src/desks/box/desktop.ts'
import { joinDesks } from '../../../src/desks/desk-join.ts'
import type { DeskKeeper } from '../../../src/desks/desks.ts'
import { DESKTOP_LIMITS } from '../../../src/desks/desktop/types.ts'
import { connectFakeScreen } from '../../../src/desks/fake-screen.ts'
import { createFakeBrowser } from '../../../src/desks/browser/fake-browser.ts'
import { createDeskProxy } from '../../../src/desks/proxy/desk-proxy.ts'
import type { ScreenKind } from '../../../src/desks/types.ts'
import { localPrograms } from '../../../src/runtimes/confine/open-bound.ts'
import { fakeNet } from '../../net/pinned-helpers.ts'
import { copyOf } from '../../score/engine-helpers.ts'
import { openRun } from '../../score/gate-helpers.ts'
import { madeUpWorld, never, refusedLine, type BoxPlan } from '../made-up.ts'
import { get, statusOf } from '../proxy/proxy-helpers.ts'
import { madeUpDriver, type Answers } from './made-up-driver.ts'

// Desktops as the server joins them, with the real keeper, lease, take-over and proxy. Boxes, drivers and the web are made up.

export function joinedDesktops(
  socket: string,
  {
    requestMs = 5000,
    boxes = [] as BoxPlan[],
    answers = () => 'good' as Answers,
    kindOf = (): ScreenKind | null => 'desktop',
  } = {},
) {
  const world = madeUpWorld(socket, boxes)
  const { db } = copyOf()
  const web = fakeNet()
  const doors = new Map<string, (socket: Duplex) => void>()
  const drivers: ReturnType<typeof madeUpDriver>[] = []
  const errors: unknown[] = []
  const boxAt = (path: string) => world.started.findLast(({ box }) => dirname(box) === dirname(dirname(path)))! // prettier-ignore
  let keeper!: DeskKeeper
  const joined = joinDesks({
    ...{ db, clock: world.clock, nameOf: (id) => id, onError: (error) => errors.push(error) },
    desktopLimits: { ...DESKTOP_LIMITS, requestMs },
    keeper: (parts) =>
      (keeper = world.server({
        ...{ ...parts, kindOf },
        desktop: { ...DESKTOP_PROGRAMS, node: localPrograms().node, driver: '/usr/bin/env' },
      }).desks),
    proxy: (parts) =>
      createDeskProxy({
        ...{ ...parts, net: web.net, ownHosts: [] },
        serve(path, onConnection) {
          linkSync(socket, path)
          doors.set(basename(dirname(dirname(path))), onConnection)
          return Promise.resolve({ close: () => Promise.resolve() })
        },
      }),
    connect(path) {
      const box = boxAt(path)
      if (!world.lives(box)) return refusedLine()
      if (basename(box.box) === 'box') return createFakeBrowser().connect()
      const driver = madeUpDriver([answers()])
      drivers.push(driver)
      return driver.socket
    },
    viewer: {
      connect: (path) =>
        world.lives(boxAt(path)) ? connectFakeScreen(createFakeBrowser()) : refusedLine(),
      clock: world.clock.now,
    },
  })
  /** The answer to a program of the box that asks for a page of the web; 0: the line was closed. */
  async function asks(id: string): Promise<number> {
    const door = doors.get(id)
    if (!door) return 0
    const [near, far] = duplexPair()
    let got = ''
    near.on('data', (piece: Buffer) => (got += piece.toString('latin1')))
    near.on('error', () => undefined)
    const closed = new Promise((resolve) => far.once('close', resolve))
    door(far)
    near.write(get('http://any.example/'))
    await closed
    await new Promise((resolve) => setImmediate(resolve))
    return statusOf(got)
  }
  const user = openRun(db, 'r1', 'builder', 's-builder')
  const part = joined.appPart(() => null)
  const until = <T>(work: Promise<T>) => world.clock.until(work)
  return {
    ...{ world, joined, keeper, part, user, drivers, errors, asks, until, web },
    open: () => until(part.open('builder', user, never)),
    /**
     * A person looks at it. Not by `until`: this asks the real disk and no clock, and on a busy computer the made-up time would
     * run on meanwhile, to the 15 minutes after which an unused desktop goes off.
     */
    watch: () => joined.screens.botScreenStatus('builder', 'me'),
    /** The driver of the first desktop has got a request. */
    isAsked: () => vi.waitFor(() => expect(drivers[0]?.asked).toHaveLength(1)),
    look: () => part.operate('builder', user, never, ({ desktop, ...step }) => desktop.look(step)),
  }
}
