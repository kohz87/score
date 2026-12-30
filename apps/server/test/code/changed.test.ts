import fs from 'node:fs'
import path from 'node:path'
import type { RunSummary, WatchFrame } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { createCodeChanged } from '../../src/code/changed.ts'
import type { DomainEventDraft } from '../../src/hub/ingest.ts'
import { retireIngestKeys } from '../../src/hub/retire.ts'
import { folderKey } from '../../src/workspace/agent-workspace.ts'
import { insertRow } from '../db-helpers.ts'
import { storeRun } from '../engines/engines-helpers.ts'
import { AGENT, code, NOW, place, PROJECT, storeProject, TWIN, type Place } from './helpers.ts'

const refs = (at: Place) => at.told.splice(0).map(({ ref }) => ref)
let n = 0
const submit = (at: Place, draft: DomainEventDraft) =>
  at.ingest.submit({ source: 'test', identity: String(++n), apply: () => [draft] })
const run = (agentId: string, status: RunSummary['status'], id = 'run-1'): DomainEventDraft => ({
  type: 'run.updated',
  data: {
    ...{ id, agentId, origin: 'score', status, startedAt: NOW, endedAt: null, model: null },
    ...{ toolsUsed: [], tokens: null, costUsd: null, refs: [], gaps: [] },
  },
})
const frame = (agentId: string, more: Partial<WatchFrame>): DomainEventDraft => ({
  type: 'watch.frame',
  data: {
    ...{ seq: ++n, at: NOW, agentId, runId: null, surface: 'editor', caption: 'x' },
    ...more,
  } as WatchFrame,
})
const terminal = (status: 'running' | 'ok' | 'error' | 'paused'): Partial<WatchFrame> => ({
  ...{ surface: 'terminal', terminal: { cwd: '/', command: 'ls', output: '', status } },
})
const editor: Partial<WatchFrame> = { editor: { path: 'a', diff: '', language: null } }

test('after a write of Score an event goes to each ref of the folder, by whichever way it was written', async () => {
  const at = place()
  await at.send('GET', '/api/code/folders')
  await at.send('PUT', `${code(TWIN)}/file?path=a.txt`, { content: 'x', etag: null })
  await at.clock.pass(0)
  expect(refs(at).sort()).toEqual([AGENT, TWIN])
  await at.clock.pass(1000)
  // The Workspace page, a chat's file: not through Code.
  await at.send('POST', '/api/agents/builder/workspace/entries', { path: 'b', kind: 'dir' })
  await at.clock.pass(0)
  expect(refs(at).sort()).toEqual([AGENT, TWIN])
  await at.clock.pass(1000)
  await at.send('POST', `${code(PROJECT)}/entries`, { path: 'b', kind: 'dir' })
  await at.clock.pass(0)
  expect(refs(at)).toEqual([PROJECT])
  // Neither a read nor a refused write is a change.
  await at.clock.pass(1000)
  await at.send('GET', `${code(PROJECT)}/tree`)
  await at.send('POST', `${code(PROJECT)}/entries`, { path: 'b', kind: 'dir' })
  await at.clock.pass(5000)
  expect(refs(at)).toEqual([])
  expect(at.errors).toEqual([])
})

test('when an agent’s step or run ended, and not while it goes on; also when the page is older than Score’s start', async () => {
  const at = place()
  const cases: [DomainEventDraft, boolean][] = [
    [frame('builder', editor), true],
    [frame('builder', terminal('ok')), true],
    [frame('builder', terminal('error')), true],
    [frame('builder', terminal('running')), false],
    [frame('builder', terminal('paused')), false],
    [frame('builder', { surface: 'browser', browser: { url: 'x', title: null, imageUrl: null } }), false], // prettier-ignore
    [run('builder', 'running'), false],
    [run('builder', 'waiting_for_approval'), false],
    ...(['completed', 'failed', 'cancelled', 'interrupted'] as const).map(
      (status): [DomainEventDraft, boolean] => [run('builder', status), true],
    ),
  ]
  for (const [event, tells] of cases) {
    await submit(at, event)
    await at.clock.pass(1000)
    expect(refs(at).sort(), JSON.stringify(event)).toEqual(tells ? [AGENT, TWIN] : [])
  }
  expect(at.errors).toEqual([])
})

test('a coding agent’s step belongs to the project of its room whether it is assigned to it or not, else to its own folder', async () => {
  const at = place()
  const own = path.join(at.home, 'codes')
  fs.mkdirSync(own)
  at.team.set('coder', { cwd: own, engine: 'codex', asked: 0 })
  insertRow(at.db.sqlite, 'coding_agents', {
    ...{ id: 'coder', name: 'coder', runtime: 'codex', workspace: own, permission: 'read-only' },
    ...{ color: '#123456', shape: 'triangle', created_at: NOW },
  })
  storeProject(at.db, 'closed', at.outside)
  const chat = (id: string, project: string | null, ranIn?: string) => {
    const row = { created_at: NOW, updated_at: NOW }
    insertRow(at.db.sqlite, 'rooms', { id, name: id, kind: 'room', members: '[]', workspace_id: project, ...row }) // prettier-ignore
    at.db.sqlite.exec('PRAGMA foreign_keys = OFF')
    storeRun(at.db, `run-${id}`, 'coder', 'codex')
    insertRow(at.db.sqlite, 'message_runs', {
      ...{ message_id: `m-${id}`, run_id: `run-${id}`, room_id: id, agent_id: 'coder' },
      ...{ chain_id: 'c', hop: 0, turn_id: `t-${id}`, parent_message_id: 'p', input: '' },
      ...{
        agents: '[]',
        created_at: NOW,
        work_copy: ranIn === undefined ? null : fs.realpathSync(ranIn),
      },
    })
  }
  insertRow(at.db.sqlite, 'workspace_agents', { workspace_id: 'site', agent_id: 'coder' })
  const site = at.db.sqlite.prepare("SELECT path FROM workspaces WHERE id = 'site'").get()!
  chat('with', 'site', String(site['path']))
  chat('not-assigned', 'closed', at.outside)
  // From before the folder was written down: the room's of now is no answer (NEW RF-15).
  chat('unrecorded', 'closed')
  chat('without', null)
  for (const [id, ref] of [
    ['with', PROJECT],
    // The room says it (decision 265).
    ['not-assigned', 'project:closed'],
    ['without', 'agent:coder'],
  ] as const) {
    await submit(at, run('coder', 'completed', `run-${id}`))
    await at.clock.pass(1000)
    expect(refs(at), id).toEqual([ref])
  }
  await submit(at, run('coder', 'completed', 'run-unrecorded'))
  await at.clock.pass(1000)
  expect(refs(at)).toEqual([])
  expect(at.errors).toEqual([])
})

test('Hermes is asked for an agent’s folder once, not at every step', async () => {
  const at = place()
  at.team.set('old', { cwd: at.site, engine: 'hermes', asked: 0 })
  at.team.set('homeless', { cwd: null, engine: 'hermes', asked: 0 })
  for (let step = 0; step < 5; step += 1) {
    await submit(at, frame('old', editor))
    await submit(at, frame('homeless', editor))
    await at.clock.pass(1000)
    expect(refs(at).sort()).toEqual(['agent:old', PROJECT])
  }
  expect(at.team.get('old')!.asked).toBe(1)
  expect(at.team.get('homeless')!.asked).toBe(1)
})

test('an agent made, or given another folder, since the first look is found; and Hermes not answering stops nothing', async () => {
  const at = place()
  at.off.hermes = true
  await at.folders.openFiles(PROJECT)
  await submit(at, frame('builder', editor))
  await at.clock.pass(1000)
  expect(refs(at)).toEqual([AGENT])
  at.off.hermes = false
  at.team.get('builder')!.cwd = at.site
  at.team.set('designer', { cwd: at.own, engine: 'score', asked: 0 })
  await submit(at, frame('builder', editor))
  await at.clock.pass(1000)
  expect(refs(at).sort()).toEqual([AGENT, PROJECT])
  at.team.set('reviewer', { cwd: at.own, engine: 'score', asked: 0 })
  await submit(at, frame('reviewer', editor))
  await at.clock.pass(1000)
  expect(refs(at).sort()).toEqual(['agent:designer', 'agent:reviewer', TWIN])
  expect(at.errors).toEqual([])
})

test('U4-2d: of any changes at any times each folder is told at most once a second, and always once after the last', async () => {
  const at = place()
  await at.folders.list()
  const [own, site] = [folderKey(at.own), folderKey(at.site)]
  const change = fc.record({ after: fc.constantFrom(0, 1, 300, 999, 1000, 1700), own: fc.boolean() }) // prettier-ignore
  await fc.assert(
    fc.asyncProperty(fc.array(change, { minLength: 1, maxLength: 25 }), async (changes) => {
      await at.clock.pass(5000)
      at.told.length = 0
      const lastChange = new Map<string, number>()
      for (const one of changes) {
        await at.clock.pass(one.after)
        at.changed.tell(one.own ? own : site)
        for (const ref of one.own ? [AGENT, TWIN] : [PROJECT]) lastChange.set(ref, at.clock.now)
      }
      await at.clock.pass(1000)
      for (const ref of [AGENT, TWIN, PROJECT]) {
        const times = at.told.filter((one) => one.ref === ref).map((one) => one.at)
        times.slice(1).forEach((time, index) => expect(time - times[index]!).toBeGreaterThanOrEqual(1000)) // prettier-ignore
        const last = lastChange.get(ref)
        if (last === undefined) expect(times).toEqual([])
        else expect(times.at(-1)).toBeGreaterThanOrEqual(last)
      }
    }),
    { numRuns: 60 },
  )
  expect(at.errors).toEqual([])
}, 60_000)

test('nothing is told after closing, and a day later no key of an event is left', async () => {
  const at = place()
  await at.folders.list()
  at.changed.tell(folderKey(at.site))
  await at.clock.pass(0)
  const keys = () =>
    at.db.sqlite.prepare("SELECT count(*) AS n FROM ingest_keys WHERE source = 'code'").get()!['n']
  expect(keys()).toBe(1)
  retireIngestKeys(at.db, { now: Date.now() + 25 * 60 * 60 * 1000 })
  expect(keys()).toBe(0)
  at.changed.tell(folderKey(at.site))
  await at.changed.close()
  await submit(at, frame('builder', editor))
  await at.clock.pass(5000)
  expect(refs(at)).toEqual([PROJECT])
})

test('a change while the event of the one before is being sent isn’t lost', async () => {
  const at = place()
  const gate = Promise.withResolvers<void>()
  const works: (() => void)[] = []
  let sent = 0
  const changed = createCodeChanged({
    ...{ db: at.db, ingest: at.ingest, agents: at.agents, clock: () => at.clock.now },
    folders: { sameFolder: () => gate.promise.then(() => ((sent += 1), [PROJECT])) },
    onError: (error) => void at.errors.push(error),
    later: (work) => {
      works.push(work)
      return () => undefined
    },
  })
  changed.tell('one')
  works.shift()!()
  changed.tell('one')
  expect(works).toHaveLength(0)
  gate.resolve()
  await expect.poll(() => works.length).toBe(1)
  works.shift()!()
  await changed.close()
  expect(sent).toBe(2)
  expect(refs(at)).toEqual([PROJECT, PROJECT])
  expect(at.errors).toEqual([])
})
