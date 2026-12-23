import {
  CopyPartSchema,
  HermesCopyPreviewSchema,
  HermesCopyTargetSchema,
  type HermesCopyPreview,
  type HermesCopyTarget,
} from '@score/contract'
import fc from 'fast-check'
import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, expect, test } from 'vitest'
import { pauseCommand } from '../../src/domain/hermes-copy/blockers.ts'
import { lookAtCopy, previewCopy, SHOWN_BYTES } from '../../src/domain/hermes-copy/preview.ts'
import type { HermesJob, HermesSource } from '../../src/domain/hermes-copy/types.ts'
import { HttpError } from '../../src/errors.ts'
import { insertRow } from '../db-helpers.ts'
import { migrated, NOW, storeProfile } from '../engines/engines-helpers.ts'
import { anyValues, jobOf, mappers, NOTHING, skillOf, sourceOf, taskOf } from './copy-helpers.ts'

const LATER = '2026-12-23T00:00:00.000Z'
const around = { ...mappers, hasKey: () => true, codexModels: () => Promise.resolve(['m']) }
let sqlite: DatabaseSync
beforeEach(() => {
  const db = migrated()
  sqlite = db.sqlite
  for (const id of ['lead', 'builder', 'default']) onHermes(id)
})
function onHermes(id: string) {
  insertRow(sqlite, 'agents_proj', { id, detail: JSON.stringify({ name: id }) })
}
/** As R7-4 will leave it: a live row with another engine, and an open move. */
function moved(id: string) {
  storeProfile({ sqlite } as never, id, 'score')
  copyRow(id, null)
}
function copyRow(id: string, returned: string | null, sources = '[]') {
  insertRow(sqlite, 'hermes_copies', {
    ...{ id: `copy-${id}`, agent_id: id, to_engine: 'score', moved_at: NOW, returned_at: returned },
    ...{ sources, taken: '{}' },
  })
}
const left = (id: string) =>
  insertRow(sqlite, 'hermes_left', { agent_id: id, name: id, left_at: NOW })
const look = (
  values: Parameters<typeof sourceOf>[0] = {},
  agentId = 'lead',
  to: HermesCopyTarget = 'score',
) => previewCopy(sourceOf(values), sqlite, agentId, to, around)
const partOf = (preview: HermesCopyPreview, part: string) =>
  preview.parts.find((one) => one.part === part)!
const extras = (gateway: 'on' | 'off' | 'unknown') => ({ ...NOTHING.extras, gateway })

test('an agent with nothing: every part is there, empty and not failed', async () => {
  const preview = await look()
  expect(HermesCopyPreviewSchema.parse(preview)).toEqual(preview)
  expect(preview.parts.map(({ part }) => part)).toEqual(CopyPartSchema.options)
  expect(preview.parts.every(({ items, failed }) => items.length === 0 && failed === null)).toBe(
    true,
  )
  expect(preview).toMatchObject({ blockers: [], first: [], changedInScore: [] })
})

test('each part that can’t be read says so, and blocks where the move needs it', async () => {
  const PARTS: Record<keyof HermesSource, { parts: string[]; blocks: boolean }> = {
    texts: { parts: ['role', 'persona', 'instructions'], blocks: true },
    model: { parts: ['model'], blocks: false },
    notes: { parts: ['notes'], blocks: true },
    skills: { parts: ['skills'], blocks: false },
    jobs: { parts: ['jobs'], blocks: true },
    tasks: { parts: ['tasks'], blocks: true },
    extras: { parts: ['approvals', 'tools', 'channels', 'sessions'], blocks: false },
  }
  for (const [member, { parts, blocks }] of Object.entries(PARTS)) {
    const source = { ...sourceOf({}), [member]: () => Promise.reject(new Error('Too large.')) }
    const preview = await previewCopy(source, sqlite, 'lead', 'score', around)
    const failed = preview.parts.filter((one) => one.failed !== null)
    expect(failed.map(({ part }) => part).sort()).toEqual([...parts].sort())
    expect(failed[0]!.failed).toBe('Too large.')
    expect(preview.blockers.map(({ kind, id }) => [kind, id])).toEqual(
      blocks ? parts.map((part) => ['hermes_part', part]) : [],
    )
  }
  // Also one that throws at once, and what the system says is not shown.
  const source = {
    ...sourceOf({}),
    notes: () => {
      throw Object.assign(new Error("EACCES: '/made/up/path'"), { code: 'EACCES' })
    },
  }
  const { failed } = partOf(await previewCopy(source, sqlite, 'lead', 'score', around), 'notes')
  expect(failed).toBe('Something in Hermes couldn’t be read.')
  const unknown = await look({ extras: { ...NOTHING.extras, outsideSessions: null } })
  expect(partOf(unknown, 'sessions').failed).not.toBeNull()
})

test('only an agent of the team that is on Hermes has a preview', async () => {
  const refusal = async (id: string) => {
    const error: unknown = await look({}, id).then(
      () => null,
      (caught: unknown) => caught,
    )
    return error instanceof HttpError ? error.status : null
  }
  moved('default')
  left('builder')
  expect(await refusal('nobody')).toBe(404)
  expect(await refusal('default')).toBe(422)
  expect(await refusal('builder')).toBe(422)
  expect(await refusal('lead')).toBeNull()
})

test('what only a Hermes agent has blocks: a takeover, a change of its profile, held tasks', async () => {
  const ids = async () => (await look()).blockers.map(({ id }) => id)
  insertRow(sqlite, 'bot_takeovers', {
    ...{
      id: 'b',
      agent_id: 'lead',
      viewer_id: 'v',
      owner: 'you',
      state: 'active',
      started_at: NOW,
    },
  })
  expect(await ids()).toEqual(['takeover'])
  sqlite.exec("UPDATE bot_takeovers SET state = 'ended'")
  insertRow(sqlite, 'profile_operations', {
    ...{ id: 'o', target_name: 'lead', operation: '{}', request: '{}', state: 'needs_attention' },
  })
  expect(await ids()).toEqual(['profile'])
  sqlite.exec("UPDATE profile_operations SET state = 'completed'")
  sqlite.exec(
    `INSERT INTO agent_paused_tasks (agent_id, task_id, blocked_at) VALUES ('lead', 't', '${NOW}')`,
  )
  expect(await ids()).toEqual(['paused'])
})

test('a run in Score blocks as at every change of engine', async () => {
  insertRow(sqlite, 'runs', {
    ...{ id: 'r', profile: 'lead', origin: 'score', status: 'running', runtime: 'hermes' },
    ...{ started_at: NOW, updated_at: NOW },
  })
  expect((await look()).blockers).toMatchObject([{ kind: 'run' }])
})

test('a job turned on after the preview changes the digest and has its command', async () => {
  const before = await look({ jobs: [jobOf()] })
  const after = await look({ jobs: [jobOf({ enabled: true })] })
  expect(before.first).toEqual([])
  expect(after.digest).not.toBe(before.digest)
  expect(after.blockers).toEqual([{ kind: 'hermes_job', id: 'job-1', label: 'Morning report' }])
  expect(after.first.map(({ command }) => command)).toEqual(['hermes -p lead cron pause job-1'])
})

test('a command holds only checked words, or there is none', async () => {
  fc.assert(
    fc.property(fc.oneof(fc.string(), fc.constantFrom('x; rm', '-x', 'a\nb', 'a b')), (id) => {
      const fine = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$(?!\n)/.test(id)
      for (const command of [pauseCommand('lead', id), pauseCommand(id, 'job')])
        if (command !== null)
          expect(command).toMatch(/^hermes -p [a-z0-9][a-z0-9_-]* cron pause [A-Za-z0-9][\w-]*$/)
      expect(pauseCommand('lead', id) !== null).toBe(fine)
    }),
    { numRuns: 300 },
  )
  const preview = await look({ jobs: [jobOf({ id: 'x; rm', enabled: true })] })
  expect(preview.first).toEqual([])
  expect(preview.blockers[0]!.label).toBe('Morning report: turn it off in Hermes by hand')
})

test('a task that Hermes can start blocks, with the command that holds it and the way back', async () => {
  const tasks = [
    ...[taskOf({ id: 't_1', status: 'ready' }), taskOf({ id: 't_2', status: 'scheduled' })],
    ...[
      taskOf({ id: '-x', status: 'ready' }),
      taskOf({ id: 't_3', status: 'ready', assignee: null }),
    ],
  ]
  const { blockers, first } = await look({ tasks })
  expect(blockers).toEqual([
    { kind: 'hermes_ready', id: '-x', label: 'Release notes: hold it in Hermes by hand' },
    { kind: 'hermes_ready', id: 't_1', label: 'Release notes' },
  ])
  expect(first).toEqual([
    {
      command: 'hermes -p default kanban --board main schedule t_1',
      why: expect.stringContaining('hermes -p default kanban --board main unblock t_1') as string,
    },
  ])
})

test('the gateway of `default` stops only with the last agent, with its warning', async () => {
  const stops = async (id: string, gateway: 'on' | 'off' | 'unknown' = 'on') =>
    (await look({ extras: extras(gateway) }, id)).first
  const commands = async (id: string) => (await stops(id)).map(({ command }) => command)
  const stop = (id: string) => `hermes -p ${id} gateway stop`
  const WARNING = /This can stop the gateway of all your Hermes agents\.$/
  // First: the others are still there.
  expect(await commands('default')).toEqual([])
  expect(await commands('lead')).toEqual([stop('lead')])
  // In the middle, with one left in Hermes: it moved, so its command comes with the last one.
  moved('default')
  expect(await commands('lead')).toEqual([stop('lead')])
  left('builder')
  const last = await stops('lead')
  expect(last.map(({ command }) => command)).toEqual([stop('lead'), stop('default')])
  expect(last.map(({ why }) => WARNING.test(why))).toEqual([false, true])
  expect(await stops('lead', 'off')).toEqual([])
  expect((await stops('lead', 'unknown'))[0]!.why).toMatch(/if it is on/)
})

test('`default` as the last one stops its own gateway; left in Hermes it never does', async () => {
  moved('lead')
  left('builder')
  const mine = await look({ extras: extras('on') }, 'default')
  expect(mine.first).toMatchObject([{ command: 'hermes -p default gateway stop' }])
  expect(mine.first[0]!.why).toMatch(/all your Hermes agents/)
  onHermes('designer')
  left('default')
  const { first } = await look({ extras: extras('on') }, 'designer')
  expect(first.map(({ command }) => command)).toEqual(['hermes -p designer gateway stop'])
})

test('the digest follows every part, the target and the plan, and no order of reading', async () => {
  const values = {
    texts: { role: 'Leads', soul: 'Kind', agents: 'Rules' },
    model: { provider: 'anthropic', model: 'm', fallbacks: [], signIn: 'key' as const },
    notes: [{ about: 'work' as const, text: 'One' }],
    skills: [skillOf('a'), skillOf('b')],
    jobs: [jobOf({ id: 'a', left: ['x', 'y'] }), jobOf({ id: 'b' })],
    tasks: [taskOf({ id: 'a' }), taskOf({ id: 'b' })],
    extras: { ...NOTHING.extras, tools: ['web', 'files'], channels: ['x', 'y'] },
  }
  const digest = async (over: object = {}, to: HermesCopyTarget = 'score') =>
    (await look({ ...values, ...over }, 'lead', to)).digest
  const first = await digest()
  expect(
    await digest({
      skills: [...values.skills].reverse(),
      jobs: [jobOf({ id: 'b' }), jobOf({ id: 'a', left: ['y', 'x'] })],
      tasks: [...values.tasks].reverse(),
      extras: { ...values.extras, tools: ['files', 'web'], channels: ['y', 'x'] },
    }),
  ).toBe(first)
  const others = [
    { texts: { ...values.texts, role: 'Lead' } },
    { texts: { ...values.texts, soul: null } },
    { texts: { ...values.texts, soul: 'KindR', agents: 'ules' } },
    { model: { ...values.model, signIn: 'other' } },
    { model: null },
    { notes: [{ about: 'person', text: 'One' }] },
    { skills: [skillOf('a'), skillOf('b', 'Other')] },
    ...(['name', 'prompt', 'timezone'] as const).map((field) => ({
      jobs: [jobOf({ id: 'a', left: ['x', 'y'] }), jobOf({ id: 'b', [field]: 'Else' })],
    })),
    { jobs: [values.jobs[0]!, jobOf({ id: 'b', schedule: { text: '0 8 * * *', at: null } })] },
    { tasks: [values.tasks[0]!, taskOf({ id: 'b', status: 'blocked' })] },
    ...[{ tools: [] }, { approvals: ['a'] }, { channels: ['x'] }, { outsideSessions: 1 }].map(
      (over) => ({ extras: { ...values.extras, ...over } }),
    ),
    { extras: { ...values.extras, gateway: 'on' } },
  ]
  const digests = [first, await digest({}, 'codex')]
  for (const over of others) digests.push(await digest(over))
  expect(new Set(digests).size).toBe(digests.length)
  // The next times of a job pass by themselves: nothing changed in Hermes.
  const timed = { ...around, mapJob: (job: HermesJob) => ({ ...around.mapJob(job), text: 'Soon' }) }
  const later = await previewCopy(sourceOf(values), sqlite, 'lead', 'score', timed)
  expect(later.digest).toBe(first)
  // Something new in Score that changes the plan.
  insertRow(sqlite, 'score_skills', {
    ...{ name: 'a', description: 'Another', digest: 'a'.repeat(64) },
    ...{ created_at: NOW, updated_at: NOW },
  })
  expect(await digest()).not.toBe(first)
})

test('a random find gives a valid preview, the same one twice, and nothing is written', async () => {
  const changes = () => sqlite.prepare('SELECT total_changes() AS n').get()!['n']
  const before = changes()
  await fc.assert(
    fc.asyncProperty(
      anyValues,
      fc.constantFrom(...HermesCopyTargetSchema.options),
      async (values, to) => {
        const { preview, plan, sources } = await lookAtCopy(
          ...([sourceOf(values), sqlite, 'lead', to, around] as const),
        )
        expect(await look(values, 'lead', to)).toEqual(preview)
        expect(preview.parts.map(({ items }) => items.length)).toEqual(
          CopyPartSchema.options.map((part) => plan.parts[part].items.length),
        )
        expect(sources.map(({ part }) => part).sort()).toEqual([...CopyPartSchema.options].sort())
      },
    ),
    { numRuns: 40 },
  )
  expect(changes()).toBe(before)
})

test('a second move offers the texts that were changed in Score since', async () => {
  const texts = { role: 'Leads', soul: 'Kind', agents: 'Rules' }
  const { sources } = await lookAtCopy(sourceOf({ texts }), sqlite, 'lead', 'score', around)
  storeProfile({ sqlite } as never, 'lead', 'hermes')
  copyRow('lead', LATER, JSON.stringify(sources))
  sqlite.exec("UPDATE agent_profiles SET role = 'Leads' WHERE id = 'lead'")
  const store = (section: string, text: string, at: string) =>
    insertRow(sqlite, 'agent_profile_texts', {
      ...{ agent_id: 'lead', section, revision: 1, text, updated_at: at },
    })
  store('persona', 'Kind', NOW)
  store('instructions', 'My rules', LATER)
  const changed = async (now: Partial<typeof texts> = {}) =>
    (await look({ texts: { ...texts, ...now } })).changedInScore
  expect(await changed()).toEqual([{ part: 'instructions', text: 'My rules' }])
  // Changed in Hermes only: there is nothing of the person's in Score to keep.
  expect(await changed({ role: 'Plans', soul: 'Calm', agents: 'My rules' })).toEqual([])
  sqlite.exec("UPDATE agent_profiles SET role = 'Mine' WHERE id = 'lead'")
  expect((await changed()).map(({ part }) => part)).toEqual(['role', 'instructions'])
})

test('at most 1 MB goes out at once; the rest is there by its size and by “Show all”', async () => {
  const skills = Array.from({ length: 6 }, (_, n) => skillOf(`skill-${n}`, 'x'.repeat(250_000)))
  const values = { skills, texts: { role: 'Leads', soul: 's'.repeat(200_000), agents: null } }
  const preview = await look(values)
  const shown = preview.parts.flatMap(({ items }) => items.map(({ text }) => text ?? ''))
  expect(Buffer.byteLength(shown.join(''))).toBeLessThanOrEqual(SHOWN_BYTES)
  expect(partOf(preview, 'persona').items[0]!.text).toHaveLength(200_000)
  const cut = partOf(preview, 'skills').items.filter(({ text }) => text === null)
  expect(cut).toHaveLength(3)
  expect(cut.every(({ bytes }) => bytes > 250_000)).toBe(true)
  const all = await previewCopy(sourceOf(values), sqlite, 'lead', 'score', around, 'skills')
  expect(partOf(all, 'skills').items.every(({ text }) => text !== null)).toBe(true)
  expect(all.digest).toBe(preview.digest)
})
