import { join } from 'node:path'
import { expect, test } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import type { CodingScreens } from '../../src/runtimes/coding/screen/types.ts'
import { buildWorkScreens, type WorkScreenDeps } from '../../src/start-server-work-screens.ts'
import { fakeWorkApps } from '../../src/work-apps/fake-apps.ts'
import { dir } from '../db-helpers.ts'
import { copyOf, engineSuite } from '../score/engine-helpers.ts'

// Decision 252: when Score looks which databases of goals can go. Which those are is in turn-screens.test.ts and real-database.test.ts.

engineSuite()

test('the databases of goals that are over go at the start of Score and with each change of a goal', async () => {
  const { db } = copyOf()
  const listeners = new Set<(events: { type: string }[]) => unknown>()
  const ingest = {
    onCommitted: (listener: (events: { type: string }[]) => unknown) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  } as unknown as WorkScreenDeps['ingest']
  const kept: boolean[] = []
  const apps = {
    ...fakeWorkApps(),
    tidy: (keeps: (goalId: string) => boolean) => (kept.push(keeps('gone')), Promise.resolve()),
  }
  const built = await buildWorkScreens({
    ...{ db, ingest, apps, installationId: null, madeUp: true },
    config: loadConfig({ SCORE_MODE: 'fake', SCORE_HOME: join(dir, 'home') }),
    coding: { screens: null as CodingScreens | null },
    onError(error) {
      throw error
    },
    ...({} as Pick<WorkScreenDeps, 'media' | 'desks'>),
    desks: { apps: {} } as WorkScreenDeps['desks'],
  })
  expect(kept).toEqual([false])
  const change = (type: string) => {
    for (const listener of listeners) void listener([{ type }])
  }
  change('message.created')
  expect(kept).toHaveLength(1)
  change('goal.changed')
  expect(kept).toHaveLength(2)
  await built.close()
  change('goal.changed')
  expect(kept).toHaveLength(2)
})
