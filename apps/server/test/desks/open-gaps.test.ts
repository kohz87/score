import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { ProfileNameSchema } from '@score/contract'
import { expect, test } from 'vitest'
import { deskPlace, prepareDesk } from '../../src/desks/desk-folder.ts'
import { SHARED_DESK } from '../../src/desks/types.ts'
import { assertMovable } from '../../src/domain/hermes-copy/blockers.ts'
import { insertScoreAgent } from '../../src/domain/score-agents/store.ts'
import { isIdTaken, isReservedId } from '../../src/engines/engine-of.ts'
import { insertCodingAgent } from '../../src/runtimes/coding/store.ts'
import { deskFolders, noteDeskBase, setWorkspaceBase } from '../../src/workspace/base.ts'
import { checkRoot } from '../../src/workspace/policy.ts'
import { rootPolicyFor } from '../../src/workspace/root-policy.ts'
import { AT, copyOf, engineSuite } from '../score/engine-helpers.ts'
import { shortFolder } from './made-up.ts'

// Two gaps the desks left open, closed where they are joined (RT.R6-6).

engineSuite()

test('R6-3f: no agent can be called as the shared browser is, however it is made', () => {
  // As a name it is fine: what makes agents has to refuse it.
  expect(ProfileNameSchema.safeParse(SHARED_DESK).success).toBe(true)
  const { sqlite } = copyOf().db
  expect(isReservedId(SHARED_DESK)).toBe(true)
  // What every page and tool that makes an agent asks.
  expect(isIdTaken(sqlite, SHARED_DESK)).toBe(true)
  expect(isIdTaken(sqlite, 'shared-2')).toBe(false)
  const model = { providerId: 'p', model: 'm' }
  const agent = { id: SHARED_DESK, name: 'Shared', role: '', model, effort: null, fallbacks: [] }
  expect(() => insertScoreAgent(sqlite, agent, AT)).toThrow('Score’s own')
  const coding = {
    ...{ id: SHARED_DESK, name: 'Shared', role: null, runtime: 'codex', model: null },
    ...{
      workspace: '/w',
      permission: 'ask',
      style: { color: '#112233', shape: 'circle' },
      createdAt: AT,
    },
  }
  expect(() =>
    insertCodingAgent(sqlite, coding as unknown as Parameters<typeof insertCodingAgent>[1]),
  ).toThrow('Score’s own')
  // A profile of Hermes with this name can't be moved to Score's engine.
  sqlite
    .prepare('INSERT INTO agents_proj (id, detail) VALUES (?, ?)')
    .run(SHARED_DESK, JSON.stringify({ id: SHARED_DESK, name: 'Shared', engine: 'hermes' }))
  expect(() => assertMovable(sqlite, SHARED_DESK)).toThrow('Rename the profile in Hermes first')
})

test('R6-3g: the folder of a desk, sign-ins included, is no agent’s workspace, nor is one around it', async () => {
  const base = shortFolder()
  const place = deskPlace(base, SHARED_DESK, [])
  prepareDesk(base, place)
  mkdirSync(join(base, 'builder'))
  const config = { home: '/made/up', hermesHome: '/made/hermes', workspaces: base }
  const { db } = copyOf()
  for (const folder of [base, join(base, 'desks'), place.profile])
    expect(await checkRoot(folder, rootPolicyFor(config, db))).toMatchObject({ ok: false })
  // An agent's own folder beside the desks is fine, and the desks' own rules stay without theirs.
  expect(await checkRoot(join(base, 'builder'), rootPolicyFor(config, db))).toMatchObject({
    ok: true,
  })
  expect(await checkRoot(place.profile, rootPolicyFor(config))).toMatchObject({ ok: true })
  // It says what to do.
  expect(await checkRoot(base, rootPolicyFor(config, db))).toMatchObject({
    reason: expect.stringContaining('Choose or make a folder inside it.') as string,
  })
  expect(await checkRoot(place.profile, rootPolicyFor(config, db))).toMatchObject({
    reason: expect.stringContaining('belongs to the agents’ screens') as string,
  })
})

test('R6-8d: the desks beside a base that was replaced stay forbidden, however often it is replaced', async () => {
  const { db } = copyOf()
  const bases = [shortFolder(), shortFolder(), shortFolder()]
  const config = { mode: 'live' as const, home: '/made/up', hermesHome: '/made/hermes' }
  const policy = rootPolicyFor(config, db)
  for (const base of bases) await setWorkspaceBase({ mode: 'live', workspaces: undefined }, db, policy, base) // prettier-ignore
  // One that came from the environment, where a desk was started.
  const fromEnvironment = shortFolder()
  noteDeskBase(db, fromEnvironment)
  for (const base of [...bases, fromEnvironment]) {
    const place = deskPlace(base, 'builder', [])
    prepareDesk(base, place)
    mkdirSync(join(base, 'writer'))
    for (const folder of [base, join(base, 'desks'), place.profile])
      expect(await checkRoot(folder, policy), folder).toMatchObject({ ok: false })
    expect(await checkRoot(join(base, 'writer'), policy)).toMatchObject({ ok: true })
  }
  // An earlier base can be chosen again, and named once.
  const again = await setWorkspaceBase({ mode: 'live', workspaces: undefined }, db, policy, bases[0]!) // prettier-ignore
  expect(again.base).toBe(bases[0])
  const folders = deskFolders({ mode: 'live', workspaces: undefined }, db)
  expect(new Set(folders).size).toBe(folders.length)
})
