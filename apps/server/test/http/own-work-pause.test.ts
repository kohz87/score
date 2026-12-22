import fc from 'fast-check'
import { MessageSchema, RoomSchema } from '@score/contract'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { linkTask } from '../../src/domain/briefs.ts'
import { createBriefControl } from '../../src/http/brief-control.ts'
import { createTaskHolds } from '../../src/http/task-holds.ts'
import { ownWorkApp, type OwnWorkApp } from './own-work-helpers.ts'

// Pause and Resume of an agent, a run and the team over a board with tasks of both keepers, with crashes in between.

let w: OwnWorkApp
beforeEach(async () => void (w = await ownWorkApp()))
afterEach(async () => {
  vi.restoreAllMocks()
  await w.close()
})

const HOLDS = ['brief_paused_tasks', 'agent_paused_tasks', 'team_paused_tasks']
const held = () => HOLDS.flatMap((table) => w.rows(`SELECT task_id, state FROM ${table}`))

/** Hermes lets a parked task go as `ready` whatever it was, so of its tasks only that they aren't parked is compared. */
async function stateOf(id: string) {
  const { hermesStatus } = await w.port.getTask(id)
  return id.startsWith('st_') || hermesStatus === 'scheduled' ? hermesStatus : 'let go'
}

/** A run with three tasks and three outside it, of both keepers. */
async function board() {
  const room = await w.post('/api/rooms', { name: 'work', leadAgentId: 'lead' })
  const roomId = RoomSchema.parse(room.json()).id
  const sent = await w.post(`/api/rooms/${roomId}/messages`, { text: 'Ship it' })
  const briefId = MessageSchema.parse(sent.json().message).id
  const tasks: { id: string; assignee: string; inBrief: boolean; before: string }[] = []
  for (const inBrief of [true, false])
    for (const [assignee, theirs] of [
      ['builder', true],
      ['builder', false],
      ['reviewer', false],
    ] as const) {
      const title = `${assignee} ${theirs} ${inBrief}`
      const { id } = theirs
        ? await w.hermes.createTask({ title, assignee }, title)
        : (await w.post('/api/tasks', { title, assignee, start: 'now' })).json()
      if (inBrief)
        await w.ingest.submit({
          ...{ source: 'test', identity: `link-${id}` },
          apply: ({ sqlite, now }) => {
            linkTask(sqlite, briefId, id, 'assign', now)
            return []
          },
        })
      tasks.push({ id, assignee, inBrief, before: '' })
    }
  await w.ingest.flushListeners()
  for (const task of tasks) task.before = await stateOf(task.id)
  return { briefId, tasks }
}

type Kind = 'agent' | 'brief' | 'team'
/** What a person presses; a run is paused only through its control, which no route of its own reaches any more. */
async function press(kind: Kind, briefId: string, what: 'pause' | 'resume') {
  if (kind !== 'brief')
    return (await w.post(kind === 'team' ? `/api/team/${what}` : `/api/agents/builder/${what}`))
      .statusCode
  const { port, db, ingest } = w
  const holds = createTaskHolds({ port, db, ingest })
  const control = createBriefControl({ port, db, ingest, holds, dispatch: () => undefined })
  return control[what](briefId).then(
    () => 200,
    () => 500,
  )
}

/** The server stops at its n-th write from here: that one and all later ones are lost. */
function crashAt(n: number) {
  const submit = w.ingest.submit.bind(w.ingest)
  let left = n
  return vi
    .spyOn(w.ingest, 'submit')
    .mockImplementation((observation) =>
      left-- > 0 ? submit(observation) : Promise.reject(new Error('stopped')),
    )
}

test('tasks of both keepers are parked and let go together, whatever crashes in between', async () => {
  const { briefId, tasks } = await board()
  const step = fc.record({
    kind: fc.constantFrom<Kind>('agent', 'brief', 'team'),
    what: fc.constantFrom<'pause' | 'resume'>('pause', 'resume'),
    crash: fc.option(fc.nat(12), { nil: null }),
  })
  let parked = 0
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 5 }), async (steps) => {
      for (const { kind, what, crash } of steps) {
        const stop = crash === null ? null : crashAt(crash)
        await press(kind, briefId, what)
        stop?.mockRestore()
        expect(await w.app.recoverTaskHolds!()).toBe(0)
        await w.ingest.flushListeners()
        const paused = {
          agent: w.rows("SELECT 1 FROM agent_pauses WHERE agent_id = 'builder'").length > 0,
          brief:
            w.rows('SELECT 1 FROM briefs WHERE id = ? AND paused_at IS NOT NULL', briefId).length >
            0,
          team: w.rows('SELECT 1 FROM team_state WHERE paused_at IS NOT NULL').length > 0,
        }
        for (const { id, assignee, inBrief, before } of tasks) {
          const stays =
            paused.team || (paused.agent && assignee === 'builder') || (paused.brief && inBrief)
          expect([id, await stateOf(id)]).toEqual([id, stays ? 'scheduled' : before])
          if (stays) parked += 1
        }
      }
      for (const kind of ['team', 'agent', 'brief'] as const)
        expect(await press(kind, briefId, 'resume')).toBe(200)
      expect(held()).toEqual([])
      for (const { id, before } of tasks) expect(await stateOf(id)).toBe(before)
    }),
    { numRuns: 15 },
  )
  expect(parked).toBeGreaterThan(20)
}, 30_000)

test('Hermes away: Score’s own are parked all the same, and the rest is tried again', async () => {
  const { tasks } = await board()
  const own = tasks.filter(({ id }) => id.startsWith('st_'))
  const away = vi.spyOn(w.hermes, 'getTask').mockRejectedValue(new Error('down'))
  expect((await w.post('/api/team/pause')).statusCode).toBe(502)
  for (const { id } of own) expect((await w.port.getTask(id)).hermesStatus).toBe('scheduled')
  away.mockRestore()
  expect(await w.app.recoverTaskHolds!()).toBe(0)
  for (const { id } of tasks) expect((await w.port.getTask(id)).hermesStatus).toBe('scheduled')
})
