import { mkdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { readAgent } from '../../src/domain/agents.ts'
import { moveFromHermes } from '../../src/domain/hermes-copy/apply.ts'
import { openMove, writeMovedProfile } from '../../src/domain/hermes-copy/moved-rows.ts'
import { jobsOf } from '../../src/domain/repeating/store.ts'
import { rowsOf } from '../../src/domain/score-agents/memory-rows.ts'
import {
  getScoreAgent,
  profileTexts,
  saveProfileText,
} from '../../src/domain/score-agents/store.ts'
import { getSkill, putSkill, skillNamesOf } from '../../src/domain/skills/store.ts'
import { parseSkill } from '../../src/domain/skills/parse.ts'
import { engineOf } from '../../src/engines/engine-of.ts'
import { getCodingAgent, updateCodingAgent } from '../../src/runtimes/coding/store.ts'
import '../db-helpers.ts'
import { insertRow } from '../db-helpers.ts'
import { MODEL } from '../engines/engine-change-helpers.ts'
import { migrated, NOW, storeAgent, storeProfile } from '../engines/engines-helpers.ts'
import { jobOf, skillOf, taskOf } from './copy-helpers.ts'
import { everything, scoreHasWork, withMoveWorld, type Values } from './move-helpers.ts'

// RT.R7-4: single moves and returns. The chains are in move.property.test.ts.

scoreHasWork()

const FULL: Partial<Values> = {
  texts: { role: 'Leads the work', soul: 'You are calm.', agents: 'Write short notes.' },
  notes: [
    { about: 'work', text: 'Releases are on Monday.' },
    { about: 'person', text: 'Likes short answers.' },
  ],
  skills: [skillOf('research'), skillOf('review')],
  jobs: [jobOf()],
  tasks: [taskOf()],
}
const later = () => new Date(Date.now() + 5).toISOString()

test('a move makes what was ticked, with the strictest rights, and nobody else gets any of it', async () => {
  await withMoveWorld(['lead', 'builder'], async (world) => {
    const { db, hermes, move, look, folders } = world
    const { sqlite } = db
    hermes.set('lead', FULL)
    insertRow(sqlite, 'mcp_access', { agent_id: 'lead', enabled: 1, writes_enabled: 1 })
    const request = await look('lead')
    const { changed } = await move('lead', { skills: request.skills.slice(0, 1) })
    expect(changed).toEqual({ engine: 'score', reset: ['mcp_servers'], taken: [] })
    expect(engineOf(sqlite, 'lead')).toBe('score')
    expect(getScoreAgent(sqlite, 'lead')).toMatchObject({
      ...{ name: 'lead', role: 'Leads the work', model: MODEL, fallbacks: [] },
      ...{ sandbox: 'docker', network: false, workspace: folders.get('lead') },
    })
    const { persona, instructions } = profileTexts(sqlite, 'lead')
    expect([persona.text, instructions.text]).toEqual(['You are calm.', 'Write short notes.'])
    expect(rowsOf(sqlite, 'lead').map(({ id, text }) => [id[0], text])).toEqual([
      ['m', 'Releases are on Monday.'],
      ['u', 'Likes short answers.'],
    ])
    expect(getSkill(sqlite, 'research')!.agents).toEqual(['lead'])
    expect(getSkill(sqlite, 'review')).toBeNull()
    expect(jobsOf(sqlite, 'lead')).toMatchObject([{ title: 'Morning report', enabled: false }])
    expect(sqlite.prepare('SELECT status, wanted, assignee FROM score_tasks').all()).toEqual([
      { status: 'todo', wanted: 0, assignee: 'lead' },
    ])
    const { taken } = openMove(sqlite, 'lead')!
    expect(taken).toMatchObject({ skills: ['research'], notes: [{}, {}], jobs: [{}], tasks: [{}] })
    expect(readAgent(sqlite, 'lead')).toMatchObject({ engine: 'score', runtime: 'score' })
    // The texts of Hermes are in the profile alone.
    const stored = JSON.stringify(sqlite.prepare('SELECT * FROM hermes_copies').all())
    expect(stored).not.toContain('calm')
    // Hermes still has both profiles; its list names only the agent that is there.
    const listed = await world.port.engines.listAgentDetails()
    expect(listed.filter(({ engine }) => engine === 'hermes').map(({ id }) => id)).toEqual([
      'builder',
    ])
  })
})

test('to Codex: the password, one text, read-only, a folder of its own, and the model Codex has', async () => {
  await withMoveWorld(['lead'], async ({ db, hermes, folders, move, passwords, root }) => {
    folders.set('lead', null)
    const model = { provider: 'openai-codex', model: 'example-codex', fallbacks: [] }
    hermes.set('lead', { ...FULL, model: { ...model, signIn: 'chatgpt' } })
    const before = everything(db.sqlite)
    await expect(move('lead', { to: 'codex', password: 'wrong' })).rejects.toThrow('Wrong password')
    expect(everything(db.sqlite)).toEqual(before)
    const { changed } = await move('lead', { to: 'codex' })
    const folder = join(root, 'agents', 'lead')
    expect(passwords).toEqual(['wrong', 'right'])
    expect(changed).toEqual({
      ...{ engine: 'codex', reset: ['access'], taken: [], newFolder: folder },
    })
    expect(statSync(folder).mode & 0o777).toBe(0o700)
    expect(getCodingAgent(db.sqlite, 'lead')).toMatchObject({
      ...{ permission: 'read-only', workspace: folder, role: 'Leads the work' },
      ...{ instructions: 'You are calm.\n\nWrite short notes.', model: 'example-codex' },
    })
    for (const table of ['score_memory', 'score_skills', 'score_repeating', 'score_tasks'])
      expect(db.sqlite.prepare(`SELECT 1 FROM ${table}`).all(), table).toEqual([])
  })
})

test('Hermes or Score changed since the person looked: nothing is made', async () => {
  const CHANGES: [string, Partial<Values>][] = [
    ['a text', { texts: { ...FULL.texts!, soul: 'You are loud.' } }],
    ['a job turned on', { jobs: [jobOf({ enabled: true })] }],
    ['a note', { notes: [...FULL.notes!, { about: 'work', text: 'One more.' }] }],
  ]
  await withMoveWorld(['lead'], async ({ db, deps, hermes, look, root }) => {
    for (const [what, change] of CHANGES) {
      hermes.set('lead', FULL)
      const request = await look('lead')
      hermes.set('lead', { ...FULL, ...change })
      const before = everything(db.sqlite)
      await expect(moveFromHermes(deps, 'lead', request), what).rejects.toMatchObject({
        ...{ status: 409, code: 'copy_changed' },
      })
      expect(everything(db.sqlite), what).toEqual(before)
    }
    // The last moment: after Hermes was read, before the transaction.
    hermes.set('lead', FULL)
    const request = await look('lead')
    const other = parseSkill(skillOf('research', 'Another one.').files)
    if (!other.ok) throw new Error(other.text)
    const late = {
      ...deps,
      folderOf: (id: string) => {
        db.tx((sqlite) => putSkill(sqlite, other, undefined, NOW))
        return deps.folderOf(id)
      },
    }
    await expect(moveFromHermes(late, 'lead', request)).rejects.toMatchObject({
      code: 'copy_changed',
    })
    expect(engineOf(db.sqlite, 'lead')).toBe('hermes')
    expect(getSkill(db.sqlite, 'research')!.digest).toBe(other.digest)
    expect(() => statSync(join(root, 'agents'))).toThrow()
  })
})

test('a tick that wasn’t offered, a missing model and work in Hermes that is on are refused', async () => {
  await withMoveWorld(['lead'], async ({ db, hermes, move }) => {
    hermes.set('lead', FULL)
    const before = everything(db.sqlite)
    const refused = async (over: Parameters<typeof move>[1], code: string) => {
      await expect(move('lead', over)).rejects.toMatchObject({ code })
      expect(everything(db.sqlite)).toEqual(before)
    }
    await refused({ notes: ['note-x'] }, 'bad_request')
    await refused({ to: 'codex', jobs: ['job-1'] }, 'bad_request')
    await refused({ keep: ['persona'] }, 'bad_request')
    await refused({ model: null }, 'model_missing')
    await refused({ model: { ...MODEL, providerId: 'gone' } }, 'provider_missing')
    hermes.set('lead', { jobs: [jobOf({ enabled: true })] })
    await refused({}, 'engine_change_blocked')
    hermes.set('lead', { tasks: [taskOf({ status: 'running' })] })
    await refused({}, 'engine_change_blocked')
    hermes.set('lead', { skills: Array.from({ length: 41 }, (_, n) => skillOf(`skill-${n}`)) })
    await refused({}, 'bad_request')
  })
})

test('two tabs, or one request twice: one move, and the second is told', async () => {
  await withMoveWorld(['lead'], async ({ db, deps, hermes, look }) => {
    hermes.set('lead', FULL)
    const request = await look('lead')
    const answers = await Promise.allSettled([
      moveFromHermes(deps, 'lead', request),
      moveFromHermes(deps, 'lead', request),
    ])
    expect(answers.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
    const told = answers.find(({ status }) => status === 'rejected')
    expect((told as PromiseRejectedResult).reason).toMatchObject({
      message: 'This agent doesn’t run on Hermes.',
    })
    const count = (table: string) => db.sqlite.prepare(`SELECT 1 FROM ${table}`).all().length
    expect(['hermes_copies', 'score_memory', 'score_repeating', 'score_tasks'].map(count)).toEqual([
      ...[1, 2, 1, 1],
    ])
  })
})

test('a folder Score doesn’t work in: a new private one, the same after a refused move and at a second one', async () => {
  await withMoveWorld(['lead', 'other'], async ({ back, folders, move, deps, look, root, db }) => {
    const theirs = join(root, '.hermes', 'lead')
    mkdirSync(theirs, { recursive: true })
    folders.set('lead', theirs)
    const mine = join(root, 'agents', 'lead')
    const failing = {
      ...deps,
      work: {
        ...deps.work,
        copy: () => {
          throw new Error('The disk is full')
        },
      },
    }
    await expect(moveFromHermes(failing, 'lead', await look('lead'))).rejects.toThrow('disk')
    expect((await move('lead')).changed.newFolder).toBe(mine)
    expect(getScoreAgent(db.sqlite, 'lead')!.workspace).toBe(mine)
    mkdirSync(join(mine, 'work-of-the-agent'))
    back('lead')
    expect((await move('lead')).changed.newFolder).toBe(mine)
    // Somebody else's work is never taken for the agent's.
    mkdirSync(join(root, 'agents', 'other', 'x'), { recursive: true })
    folders.set('other', theirs)
    await expect(move('other')).rejects.toMatchObject({ code: 'workspace_unavailable' })
    expect(engineOf(db.sqlite, 'other')).toBe('hermes')
  })
})

test('the way back says what Hermes doesn’t know, and a second move offers it', async () => {
  await withMoveWorld(['lead'], async (world) => {
    const { db, hermes, move, back, look } = world
    const { sqlite } = db
    hermes.set('lead', FULL)
    world.room('chat', ['lead'], 'direct')
    await world.ask('chat', 'lead')
    await world.dispatcher.dispatch()
    await world.finish(world.started[0]!.runId)
    await move('lead')
    await world.ask('chat', 'lead')
    await world.dispatcher.dispatch()
    await world.finish(world.started[1]!.runId)
    expect(world.started.map(({ engine }) => engine)).toEqual(['hermes', 'score'])
    saveProfileText(sqlite, 'lead', 'persona', 'You are kind.', 1, later())
    const { changed } = back('lead')
    expect(changed).toMatchObject({ engine: 'hermes', back: { turns: 1, texts: ['persona'] } })
    expect(changed.back!.jobsOff).toEqual([])
    expect(changed.back!.commands.map(({ command }) => command)).toEqual([
      'hermes -p lead cron resume job-1',
      'hermes -p lead gateway start',
    ])
    expect(engineOf(sqlite, 'lead')).toBe('hermes')
    expect(readAgent(sqlite, 'lead')!.runtime).toBeUndefined()
    expect(() => back('lead')).toThrow('can’t go back')

    // Kept once, it is offered again at the move after that. Taken from Hermes, it is not.
    const request = await look('lead')
    expect((await move('lead', { ...request, keep: ['persona'] })).changed.taken).toEqual([
      { field: 'instructions', from: 'score' },
    ])
    expect(profileTexts(sqlite, 'lead').persona).toEqual({ text: 'You are kind.', revision: 2 })
    expect(back('lead').changed.back!.texts).toEqual(['persona'])
    await move('lead')
    expect(profileTexts(sqlite, 'lead').persona).toEqual({ text: 'You are calm.', revision: 3 })
    expect(back('lead').changed.back!.texts).toEqual([])
    expect(rowsOf(sqlite, 'lead')).toHaveLength(2)
    expect(skillNamesOf(sqlite, 'lead')).toEqual(['research', 'review'])
    expect(jobsOf(sqlite, 'lead')).toHaveLength(1)
  })
})

test('a text changed while the agent was on Codex isn’t lost by the way back', async () => {
  await withMoveWorld(['lead'], async ({ db, hermes, move, back }) => {
    hermes.set('lead', { texts: FULL.texts! })
    await move('lead', { to: 'codex' })
    updateCodingAgent(db.sqlite, 'lead', { instructions: 'All new.', permission: 'full' })
    expect(back('lead').changed.back!.texts).toEqual(['persona', 'instructions'])
    expect(profileTexts(db.sqlite, 'lead')).toMatchObject({
      ...{ persona: { text: '' }, instructions: { text: 'All new.' } },
    })
    // The next stay on Codex has the level a person set for it, and the kept text.
    await move('lead', { to: 'codex', keep: ['persona', 'instructions'] })
    expect(getCodingAgent(db.sqlite, 'lead')).toMatchObject({
      ...{ instructions: 'All new.', permission: 'full' },
    })
  })
})

test('a job that was turned on in Score is off after the way back', async () => {
  await withMoveWorld(['lead'], async ({ db, hermes, move, back }) => {
    hermes.set('lead', FULL)
    await move('lead')
    db.sqlite.exec(
      "UPDATE score_repeating SET enabled = 1, next_run_at = '2027-01-01T00:00:00.000Z'",
    )
    expect(back('lead').changed.back!.jobsOff).toEqual(['Morning report'])
    expect(jobsOf(db.sqlite, 'lead')).toMatchObject([{ enabled: false }])
  })
})

test('the profile `default`, an agent that leads a room, and the id of a removed Codex agent', async () => {
  await withMoveWorld(['default', 'lead', 'reviewer'], async ({ db, move, room, back }) => {
    room('notes', ['lead', 'reviewer'], 'room', 'lead')
    await expect(move('lead', { to: 'codex' })).rejects.toMatchObject({
      ...{ code: 'engine_change_blocked', details: { blockers: [{ kind: 'lead', id: 'notes' }] } },
    })
    await move('lead')
    await move('default')
    expect([engineOf(db.sqlite, 'default'), engineOf(db.sqlite, 'lead')]).toEqual([
      ...['score', 'score'],
    ])
    storeAgent(db, 'reviewer', 'codex', true)
    expect(engineOf(db.sqlite, 'reviewer')).toBe('hermes')
    await expect(move('reviewer', { to: 'codex' })).rejects.toMatchObject({ code: 'conflict' })
    expect(engineOf(db.sqlite, 'reviewer')).toBe('hermes')
    await move('reviewer')
    expect(engineOf(db.sqlite, 'reviewer')).toBe('score')
    back('reviewer')
    expect(engineOf(db.sqlite, 'reviewer')).toBe('hermes')
  })
})

test('60 notes, 20 skills and 20 jobs move in one go', async () => {
  await withMoveWorld(['lead'], async ({ db, deps, hermes, look }) => {
    const many = <T>(n: number, make: (at: number) => T) =>
      Array.from({ length: n }, (_, i) => make(i))
    hermes.set('lead', {
      texts: FULL.texts!,
      notes: many(60, (n) => ({ about: 'work', text: `Note number ${n}` })),
      skills: many(20, (n) => skillOf(`skill-${n}`)),
      jobs: many(20, (n) => jobOf({ id: `job-${n}`, name: `Job ${n}` })),
    })
    const request = await look('lead')
    const start = performance.now()
    await moveFromHermes(deps, 'lead', request)
    console.info(`move: ${Math.round(performance.now() - start)} ms`)
    expect(rowsOf(db.sqlite, 'lead')).toHaveLength(60)
    expect(skillNamesOf(db.sqlite, 'lead')).toHaveLength(20)
    expect(jobsOf(db.sqlite, 'lead')).toHaveLength(20)
  })
})

test.each(['screen', 'desktop'])(
  'NEW DT-20: who comes back from Hermes has no %s, whatever it had before',
  (kind) => {
    const { sqlite } = migrated()
    storeProfile({ sqlite } as never, 'lead', 'score')
    sqlite.exec(`UPDATE agent_profiles SET ${kind} = 1`)
    const next = { id: 'lead', engine: 'score', name: 'Lead', role: '', workspace: null, model: { choice: MODEL, fallbacks: [] } } as const // prettier-ignore
    writeMovedProfile(sqlite, { ...next, copyId: 'copy-1' }, NOW)
    expect(sqlite.prepare('SELECT screen, desktop FROM agent_profiles').get()).toEqual({ screen: 0, desktop: 0 }) // prettier-ignore
  },
)
