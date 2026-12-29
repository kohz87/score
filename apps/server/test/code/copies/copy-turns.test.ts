import fs from 'node:fs'
import path from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { folderOfRun } from '../../../src/code/run-folder.ts'
import { copyHold, copyKey, heldCopies, runWorksIn } from '../../../src/domain/copy-holds.ts'
import { turnFolder } from '../../../src/domain/turn-folder.ts'
import { folderKey } from '../../../src/workspace/agent-workspace.ts'
import { insertRow, type Row } from '../../db-helpers.ts'
import { gitIn, refusal } from '../git/helpers.ts'
import { NOW } from '../helpers.ts'
import { CHAT, commitIn, copies, message, type Copies } from './helpers.ts'

// A chat's copy and the turns of its agent (decision 239): none begins while something is done to the copy, and nothing is done
// while one works or waits.

afterEach(() => heldCopies.clear())

/** A turn of the agent, for a message of its own. */
function turn({ at }: Copies, id: string, state: string, change: Row = {}): void {
  message(at, `m-${id}`)
  insertRow(at.at.db.sqlite, 'message_runs', {
    ...{
      message_id: `reply:${id}`,
      turn_id: id,
      parent_message_id: `m-${id}`,
      chain_id: `m-${id}`,
    },
    ...{ room_id: 'room', agent_id: 'builder', state, hop: 0, input: 'x', job_id: 'job' },
    ...{ agents: '[]', created_at: NOW, ...change },
  })
}
function run({ at }: Copies, id: string, change: Row = {}): void {
  insertRow(at.at.db.sqlite, 'runs', {
    ...{ id, profile: 'builder', origin: 'score', status: 'completed', runtime: 'claude-code' },
    ...{ started_at: NOW, updated_at: NOW, ...change },
  })
}
/** Does something at the first start of the box for this act. */
function during({ at }: Copies, act: string, what: () => void): void {
  const real = at.box.run
  at.box.run = (request) => {
    if (String((request.program as { stdin: Buffer }).stdin).includes(`"act":"${act}"`)) {
      at.box.run = real
      what()
    }
    return real(request)
  }
}
const allRefused = async (h: Copies, id: string, why: RegExp) => {
  expect(await refusal(h.start())).toMatch(why)
  expect(await refusal(h.copies.remove(id, { evenWork: true }))).toMatch(why)
  expect(await refusal(h.copies.install(id))).toMatch(why)
}

test('a copy that is set aside stays as it is, and the chat’s next job gets another', async () => {
  const h = copies()
  const { sqlite } = h.at.at.db
  const { copy } = await h.start()
  fs.writeFileSync(path.join(copy.root, 'open.txt'), 'x')
  // Never under a turn or a goal: it would go on in the project itself.
  turn(h, 't', 'active')
  expect(await refusal(h.copies.setAside(copy.root))).toMatch(/still at work/)
  sqlite.exec("UPDATE message_runs SET state = 'completed'")
  const goal = { id: 'g', room_id: 'room', job_id: 'chat', created_at: NOW, updated_at: NOW }
  insertRow(sqlite, 'goals', { ...goal, message_id: 'm-t', state: 'paused', paused_at: NOW, pause_reason: 'you', started_at: NOW }) // prettier-ignore
  insertRow(sqlite, 'goal_work', { goal_id: 'g', job_id: 'job', message_id: 'm-t' })
  expect(await refusal(h.copies.setAside(copy.root))).toMatch(/A goal still works/)
  expect(h.store.at(copy.root)?.set_aside_at).toBeNull()
  sqlite.exec('DELETE FROM goals')
  await h.copies.setAside(copy.root)
  await h.copies.setAside(copy.root)

  const place = { agentId: 'builder', roomId: 'room', messageId: 'm-t' }
  expect(turnFolder(sqlite, place)).toEqual({ path: null })
  expect((await h.copies.look(CHAT)).copy).toBeNull()
  const next = await h.start()
  expect(next.copy.root).not.toBe(copy.root)
  expect(turnFolder(sqlite, place)).toEqual({ path: next.copy.root })
  expect(fs.readFileSync(path.join(copy.root, 'open.txt'), 'utf8')).toBe('x')
  // It goes only as any other: not with work in it.
  expect((await h.copies.list()).map(({ id }) => id).sort()).toEqual([copy.id, next.copy.id].sort())
  expect(await refusal(h.copies.remove(copy.id))).toMatch(/isn’t committed/)
  // What the person was told goes, and nothing that came since.
  const told = await h.copies.lost(copy.id)
  expect(told.lost).toMatch(/1 file that isn’t committed/)
  expect((await h.copies.lost(next.copy.id)).lost).toBeNull()
  fs.writeFileSync(path.join(copy.root, 'more.txt'), 'x')
  expect(await refusal(h.copies.remove(copy.id, { evenWork: told.seen }))).toMatch(
    /2 files that aren’t/,
  )
  expect(fs.existsSync(copy.root)).toBe(true)
  await h.copies.remove(copy.id, { evenWork: (await h.copies.lost(copy.id)).seen })
  expect(fs.existsSync(copy.root)).toBe(false)
  expect(turnFolder(sqlite, place)).toEqual({ path: next.copy.root })
})

test('while a turn works or waits, no job is begun and nothing is removed or installed', async () => {
  const h = copies()
  const { copy } = await h.start()
  await h.copies.setInstall(CHAT, 'true')
  turn(h, 't', 'pending')
  await allRefused(h, copy.id, /still waits for the agent/)
  h.at.at.db.sqlite.exec("UPDATE message_runs SET state = 'active'")
  await allRefused(h, copy.id, /still at work/)
  h.at.at.db.sqlite.exec("UPDATE message_runs SET state = 'completed'")
  expect((await h.copies.install(copy.id)).state).toBe('passed')
  await h.copies.remove(copy.id)
})

test('a program that nobody knows to have ended counts as at work, in whatever chat; one at work elsewhere doesn’t', async () => {
  const h = copies()
  const { sqlite } = h.at.at.db
  const { copy } = await h.start()
  await h.copies.setInstall(CHAT, 'true')
  run(h, 'elsewhere', { status: 'running' })
  await h.start()
  // How it once ended stays on the run for good, and by itself holds nothing up.
  run(h, 'r', { status: 'failed', terminal_source: 'unconfirmed' })
  await h.start()
  const launch = { launch_id: 'l', run_id: 'r', turn_id: 't', agent_id: 'builder', generation: 1 }
  const names = (
    sqlite.prepare("SELECT name FROM pragma_table_info('coding_launches')").all() as {
      name: string
    }[]
  ).map(({ name }) => name)
  const known = Object.fromEntries(Object.entries(launch).filter(([name]) => names.includes(name)))
  insertRow(sqlite, 'coding_launches', {
    ...known,
    phase: 'started',
    journal_n: 1,
    updated_at: NOW,
  })
  await allRefused(h, copy.id, /couldn’t make sure/)
  // Proven gone; only its result isn't stored yet.
  sqlite.exec("UPDATE coding_launches SET phase = 'ended'")
  await h.start()
  sqlite.exec("UPDATE coding_launches SET phase = 'settled'")
  await h.copies.remove(copy.id)
})

test.each(['make', 'next'])('no turn begins while a copy is made or switched: %s', async (what) => {
  const h = copies()
  const { sqlite } = h.at.at.db
  if (what === 'next') await h.start('one')
  let kicked = 0
  const server = h.server({ kick: () => void (kicked += 1) })
  const key = copyKey('job', 'builder')
  let hold: unknown
  during(h, 'job', () => {
    turn(h, 't', 'pending')
    hold = [copyHold(sqlite, 't'), heldCopies.has(key)]
  })
  const { copy } = await server.startJob(CHAT, { seen: await server.look(CHAT), branch: 'two' })
  expect(hold).toEqual([{ wait: true }, true])
  // Free again, and its folder is the copy on the new branch.
  expect([copyHold(sqlite, 't'), heldCopies.size, kicked]).toEqual([null, 0, 1])
  expect(copy.branch).toBe('two')
  expect(turnFolder(sqlite, { ...CHAT, roomId: 'room', messageId: 'm-t' })).toEqual({
    path: copy.root,
  })
  sqlite.exec('DELETE FROM message_runs')
  await refusal(server.startJob(CHAT, { seen: await server.look(CHAT), branch: 'two' }))
  expect(heldCopies.size).toBe(0)
})

test('a message that comes while a removal looks for work stops the removal', async () => {
  const h = copies()
  const { copy } = await h.start()
  during(h, 'unmerged', () => turn(h, 't', 'pending'))
  expect(await refusal(h.copies.remove(copy.id))).toMatch(/still waits for the agent/)
  expect(fs.existsSync(copy.root)).toBe(true)
})

test('two presses at once begin one job', async () => {
  const h = copies()
  const press = async () => {
    const seen = await h.copies.look(CHAT)
    const both = await Promise.allSettled([1, 2].map(() => h.copies.startJob(CHAT, { seen })))
    return both.map((one) =>
      one.status === 'fulfilled' ? one.value.copy.jobs : String(one.reason),
    )
  }
  const second = expect.stringMatching(/already begun here since you looked/)
  expect(await press()).toEqual([1, second])
  expect(await press()).toEqual([2, second])
})

test('a turn works in the folder the settings say now, and not in the copy of another one', async () => {
  const h = copies()
  const { at } = h
  message(at, 'm')
  const works = () => turnFolder(at.at.db.sqlite, { ...CHAT, roomId: 'room', messageId: 'm' }).path
  const { copy } = await h.start()
  gitIn(at.at.home, ['clone', '-q', at.at.own, at.at.site])
  const move = (to: string) => {
    at.at.team.get('builder')!.cwd = to
    at.at.db.sqlite.prepare('UPDATE coding_agents SET workspace = ?').run(to)
  }
  move(at.at.site)
  expect(works()).toBeNull()
  expect(await refusal(h.start())).toMatch(/made from another folder/)
  move(at.at.own)
  expect(works()).toBe(copy.root)
  // Written another way it is the same folder: the next job says so.
  move(path.join(at.at.own, '.'))
  move(`${at.at.own}/`)
  await h.start()
  expect(works()).toBe(copy.root)
})

test('a project whose main branch has another name now isn’t what the copy was made from', async () => {
  const h = copies()
  await h.start()
  h.at.run('branch', '-m', 'main', 'master')
  expect(await refusal(h.start())).toMatch(/made from another folder/)
})

test('a run keeps the folder it worked in when its chat gets a copy, and when it loses it', async () => {
  const h = copies()
  const { sqlite } = h.at.at.db
  const of = (id: string) => folderOfRun(sqlite, 'builder', id)
  run(h, 'before')
  turn(h, 'b', 'completed', { run_id: 'before' })
  runWorksIn(sqlite, 'b', h.at.at.own)
  const { copy } = await h.start()
  run(h, 'in')
  turn(h, 'i', 'completed', { run_id: 'in' })
  runWorksIn(sqlite, 'i', copy.root)
  const both = ['agent:builder', folderKey(copy.root)]
  expect(['before', 'in'].map(of)).toEqual(both)
  await h.copies.remove(copy.id)
  expect(['before', 'in'].map(of)).toEqual(both)
})

test('two agents in one chat have a copy each', async () => {
  const h = copies()
  const { sqlite } = h.at.at.db
  insertRow(sqlite, 'coding_agents', {
    ...{ id: 'reviewer', name: 'Reviewer', runtime: 'codex', workspace: h.at.at.own },
    ...{ permission: 'workspace-write', color: '#000000', shape: 'ball', created_at: NOW },
  })
  h.at.at.team.set('reviewer', { ...h.at.at.team.get('builder')!, engine: 'codex' })
  const chats = [CHAT, { ...CHAT, agentId: 'reviewer' }]
  const seen = await Promise.all(chats.map((chat) => h.copies.look(chat)))
  const made = await Promise.all(
    chats.map((chat, n) => h.copies.startJob(chat, { seen: seen[n]!, branch: 'part' })),
  )
  const roots = made.map(({ copy }) => copy.root)
  expect(new Set(roots).size).toBe(2)
  message(h.at, 'm')
  const works = () =>
    chats.map((chat) => turnFolder(sqlite, { ...chat, roomId: 'room', messageId: 'm' }).path)
  expect(works()).toEqual(roots)
  // One at work doesn't keep the other's copy from anything.
  turn(h, 't', 'active')
  commitIn(roots[1]!, 'work.txt', 'x')
  await h.copies.remove(made[1]!.copy.id, { evenWork: true })
  expect(works()).toEqual([roots[0], null])
})
