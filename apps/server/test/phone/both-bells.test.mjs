import { endedSignIns, waitingPrograms } from '@score/contract'
import fc from 'fast-check'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { expect, test } from 'vitest'
import { insertProgram } from '../../src/connector-programs/store.ts'
import { createJob } from '../../src/domain/exchanges/job-store.ts'
import { moveTask } from '../../src/domain/score-tasks/store.ts'
import { insertRow } from '../db-helpers.ts'
import { addWorker } from '../score/tools-join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import { asksStart } from './start-helpers.ts'
import { needsSections } from '../../../web/src/bold/needs/needs-model.ts'
import { askingRuns } from '../../../web/src/bold/needs/needs-runs.ts'

// The bell of the app and the bell of Score's pages, on the same data (decision 234): the page adds up what it reads over eleven routes
// (`use-needs-everywhere.ts`), the phone asks one. Here the page's own rules count what those routes say, and both must name the same
// waits. Known to differ, and not made here: an approval or a question whose answer is on its way, which the phone leaves out.

const T = '2026-12-25T10:00:00.000Z'
const LATER = '2099-01-01T00:00:00.000Z'
const DEFINITION = JSON.stringify({ name: 'Letter', inputs: [], nodes: [{ id: 'e', kind: 'end', label: 'End' }], edges: [] }) // prettier-ignore
const CARD = JSON.stringify({
  address: 'https://git.example/a.git',
  addressIsNew: false,
  branch: 'main',
})
const CODE = { folder: null, hash: 'a'.repeat(64), files: 1, bytes: 1, start: { with: 'node', file: null }, runtime: null } // prettier-ignore

/** What a round may do. `n` is new in each. */
const DEEDS = {
  pause: ({ put, job }, n) => put('exchanges', { id: `x${n}`, job_id: job(n), kind: 'ask', from_agent_id: 'lead', to_agent_id: 'builder', state: n % 2 ? 'waiting_on_you' : 'paused_budget', budget: 8, pause_reason: 'exchange_budget', opened_by_turn_id: 't', created_at: T, updated_at: T }), // prettier-ignore
  code: ({ put }, n) => put('code_asks', { id: `c${n}`, folder: 'a'.repeat(64), ref: 'agent:builder', kind: 'pull', card: CARD, digest: 'b'.repeat(64), state: 'open', created_at: T, expires_at: LATER }), // prettier-ignore
  question: ({ put }, n) => put('agent_questions', { id: `q${n}`, profile: 'lead', run_id: `r${n}`, prompt_id: 'p', question: 'Which?', status: 'pending', delivery: 'none', created_at: T, updated_at: T }), // prettier-ignore
  step: (world, n) => {
    run(world, n, 'lead', 'running')
    gate(world, n, 'orc_gates', { step_id: 's', requested_by: 'lead' })
  },
  node: (world, n) => {
    run(world, n, 'workflow', n % 2 ? 'running' : 'paused')
    for (const id of ['a', 'b']) gate(world, n, 'wf_gates', { node_id: id }, id)
  },
  ended: (world, n) => {
    // It ended with its gate still open: whatever the page makes of that, the phone does too.
    run(world, n, n % 2 ? 'lead' : 'workflow', 'stopped')
    if (n % 2) gate(world, n, 'orc_gates', { step_id: 's', requested_by: 'lead' })
    else gate(world, n, 'wf_gates', { node_id: 'a' })
  },
  asks: (world, n) => {
    run(world, n, 'lead', 'running')
    world.put('orc_inquiries', { orchestration_id: `run${n}`, id: 'i', attempt_id: 'a', question: 'Go on?', status: 'open', created_at: T }) // prettier-ignore
  },
  paused: (world, n) => run(world, n, n % 2 ? 'lead' : 'workflow', 'paused', ['budget', 'deadline', 'person'][n % 3]), // prettier-ignore
  report: ({ sqlite, put, job }, n) => {
    const triggerId = `trg_${String(n).padStart(24, '0')}`
    const mode = n % 3 ? 'lead_decides' : 'fixed'
    put('triggers', { id: triggerId, name: 'Ask', app: 'Portal', secret_sealed: 'x', mapping: '{}', template: 'Answer', report_back: JSON.stringify({ mode, tool: 'add_comment', args: '{}' }), created_at: T, updated_at: T }) // prettier-ignore
    const source = JSON.stringify({ app: 'Portal', ref: 'q', title: null, link: null, triggerId, missing: [] }) // prettier-ignore
    sqlite.prepare('UPDATE jobs SET source = ? WHERE id = ?').run(source, job(n))
  },
  signIn: ({ put }, n) => {
    const known = { issuer: 'https://i.example', token_endpoint: 'https://i.example/t', client_id: 'c', updated_at: T } // prettier-ignore
    const state = n % 2 ? { state: 'again', again_at: T } : { state: 'signed_in', trouble: n % 4 ? 'client' : 'renewal' } // prettier-ignore
    put('connector_sign_ins', { ...known, id: `s${n}`, kind: 'service', ...state })
    // Some share one.
    for (const id of [`s${n}`, ...(n % 3 ? [] : [`t${n}`])]) {
      put('mcp_servers', { id, label: id, url: `https://${id}.example/`, origin: `https://${id}.example`, auth: 'none', created_at: T, updated_at: T }) // prettier-ignore
      put('connector_sign_in_servers', { server_id: id, sign_in_id: `s${n}`, granted: 1 })
    }
  },
  program: ({ sqlite }, n) => insertProgram(sqlite, { id: `p${n}`, label: `p${n}`, base: `p${n}` }, { command: 'node', args: ['x.js'], env: [], network: 'none', folders: [], source: null }, n % 4 ? CODE : null, T), // prettier-ignore
  fence: ({ sqlite }) => sqlite.prepare('UPDATE orc_global SET fenced = 1 - fenced, since = ?').run(T), // prettier-ignore
  start: ({ sqlite, score, agentId }, n) => {
    const id = asksStart(score, { assignee: agentId, asksStart: ['outside', 'rule', 'chain', 'origin'][n % 4] }) // prettier-ignore
    if (n % 2) sqlite.prepare("INSERT INTO outside_words (kind, id, source, at) VALUES ('task', ?, 'web', ?)").run(id, T) // prettier-ignore
  },
  stuck: ({ score, agentId }, n) => {
    const own = n % 2 ? { origin: 'person', createdBy: 'you', depth: 0 } : {}
    const id = asksStart(score, { assignee: agentId, asksStart: undefined, wanted: true, when: { at: new Date(Date.now() + 86_400_000).toISOString() }, ...own }) // prettier-ignore
    score.server.db.tx((tx) => moveTask(tx, id, n % 3 ? 'block' : 'request_review', new Date().toISOString(), { text: 'Look' })) // prettier-ignore
  },
  /** The person's own, for later: it waits for nobody until something is done with it. */
  own: ({ score, agentId }) => void asksStart(score, { assignee: agentId, asksStart: undefined, wanted: false, origin: 'person', createdBy: 'you', depth: 0 }), // prettier-ignore
  /** What the phone offers for a task, of any task it shows: each move there is, in turn. */
  moved: async ({ phone, moves }, n) => {
    const { items } = await phone.good('GET', '/tasks')
    if (items.length === 0) return
    // What needs the finger isn't pressed here, and what is put away waits for nobody.
    const mayOf = ({ moves }) => moves.filter(({ action, asks }) => (asks === null || asks === 'words') && action !== 'archive') // prettier-ignore
    const pressed = ({ action }) => moves.get(action) ?? 0
    const least = (task) => mayOf(task).sort((a, b) => pressed(a) - pressed(b))[0]
    // The first task from there on that offers something never pressed; without one, the task itself.
    const from = (n * 7) % items.length
    let task = await phone.good('GET', `/tasks/${items[from].id}`)
    for (const { id } of [...items.slice(from + 1), ...items.slice(0, from)]) {
      const now = least(task)
      if (now && pressed(now) === 0) break
      const other = await phone.good('GET', `/tasks/${id}`)
      const its = least(other)
      if (its && pressed(its) === 0) task = other
    }
    const move = least(task)
    if (!move) return
    moves.set(move.action, (moves.get(move.action) ?? 0) + 1)
    const text = move.asks === 'words' ? { text: 'Go on' } : {}
    const { status, json } = await phone.ask('POST', `/tasks/${task.id}/act`, { key: randomUUID(), action: move.action, seen: task.changedAt, ...text }) // prettier-ignore
    // It may have gone on meanwhile.
    if (status !== 200) expect(json.error.code, move.action).toBe('changed')
  },
  closed: ({ sqlite }) => sqlite.prepare("UPDATE jobs SET state = 'closed', closed_at = ?1 WHERE id = (SELECT x.job_id FROM exchanges x JOIN jobs j ON j.id = x.job_id WHERE x.id NOT LIKE 'xch%' AND j.state != 'closed' LIMIT 1)").run(T), // prettier-ignore
  answered: ({ sqlite }) => sqlite.prepare("UPDATE code_asks SET state = 'refused', decided_at = ?1, decided_by = 'person' WHERE id = (SELECT id FROM code_asks WHERE state = 'open' LIMIT 1)").run(T), // prettier-ignore
}
function run({ put }, n, planner, status, reason = 'budget') {
  const lead = planner === 'lead' ? { lead_agent_id: 'lead', lead_incarnation: 'i' } : {}
  put('orchestrations', { id: `run${n}`, planner, ...lead, title: 'Run', goal: 'g', allowed_agents: '[]', room_id: `room${n}`, brief_id: `brief${n}`, gate_policy: 'none', max_steps: 3, max_lead_turns: 3, max_concurrent_steps: 1, lead_turn_estimate_usd: 0, step_estimate_usd: 0, acknowledgement: '{}', preflight: '{}', reserve_bytes: 0, status, ...(status === 'paused' ? { pause_reason: reason } : {}), created_at: T, updated_at: T }) // prettier-ignore
  if (planner === 'workflow') put('wf_runs', { orchestration_id: `run${n}`, workflow_id: 'w', version: 1, workflow_name: 'Letter', definition: DEFINITION, definition_hash: 'h', inputs: '{}', gate_policy: 'gates-only', unknown_spend: 'pause', created_at: T }) // prettier-ignore
}
const gate = ({ put }, n, table, more, id = 'g') =>
  put(table, { orchestration_id: `run${n}`, id, ...more, payload: '{}', payload_hash: 'h', status: 'open', created_at: T }) // prettier-ignore

/** What the page would count, each wait by a name that both can be brought to. */
async function onThePage({ api }) {
  const get = (path) => api('GET', `/api/${path}`)
  const [rooms, team] = [await get('rooms'), (await get('team-rooms')).items]
  const all = [...rooms.rooms, ...rooms.directs, ...team]
  const jobsByRoom = {}
  for (const { id } of all) jobsByRoom[id] = (await get(`rooms/${id}/jobs?closed=include`)).items
  const waiting = Object.values(jobsByRoom).flat().filter(({ state, needsYou }) => state !== 'closed' && needsYou === true) // prettier-ignore
  const exchanges = []
  for (const id of new Set(waiting.map((job) => job.id))) exchanges.push(...(await get(`jobs/${id}/exchanges`)).items) // prettier-ignore
  const servers = (await get('mcp-servers')).items
  const [signIns, programs] = [endedSignIns(servers), waitingPrograms(servers)]
  const { fenced } = await get('orchestrations/fence')
  const { sections, asks, total } = needsSections({
    teamId: team[0]?.id ?? null,
    roomIds: all.map(({ id }) => id),
    approvals: (await get('approvals?status=all')).items,
    questions: (await get('questions?status=all')).items,
    tasks: Object.values((await get('tasks?needsYou=true')).columns).flat(),
    ...{ jobsByRoom, exchanges, fenced },
    runs: askingRuns((await get('orchestrations')).items, (await get('workflow-runs')).items),
    asks: (await get('code/asks')).asks,
  })
  const names = [
    ...sections
      .flatMap(({ keys }) => keys)
      .map((key) => {
        const [, id, what] = /^(?:run|workflow):([^:]+):(.+)$/.exec(key) ?? []
        if (!id) return key
        if (what.startsWith('gate-')) return `gate:${id}:${what.slice(5)}`
        return /^(?:paused|budget)-/.test(what) ? `stopped:${id}:${what.replace(/^[a-z]+-/, '')}` : `run:${id}:${what}` // prettier-ignore
      }),
    ...asks.map(({ id }) => `code:${id}`),
    ...signIns.map(({ group }) => `sign-in:${group}`),
    ...programs.map(({ id }) => `program:${id}`),
    ...(fenced ? ['fence'] : []),
  ]
  return { names: names.sort(), total: total + signIns.length + programs.length }
}
async function onThePhone(phone) {
  const { items } = await phone.good('GET', '/waiting')
  const names = items.map(({ kind, id, taskId }) => {
    if (kind !== 'other') return `${kind}:${id}`
    if (taskId) return `task:${taskId}`
    const [what, of] = id.split(':')
    if (what === 'pause') return `exchange:${of}`
    if (what === 'report') return `report-back:${of}`
    if (what === 'gate') return `gate:${of}:${id.split(':').slice(3).join(':')}`
    if (what === 'fence') return 'fence'
    return what === 'sign-in' || what === 'program' ? `${what}:${of}` : id
  })
  const home = await phone.good('GET', '/home')
  return { names: names.sort(), total: home.waiting }
}

test('the bell of the app has the count and the entries of the bell of Score’s pages', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  const { sqlite } = score.server.db
  sqlite.exec('PRAGMA foreign_keys = OFF')
  const roomId = (await score.api('GET', '/api/team-rooms')).items[0].id
  const { id: agentId } = await addWorker(score)
  const world = {
    ...{ sqlite, score, phone, agentId, moves: new Map() },
    put: (table, row) => insertRow(sqlite, table, row),
    job: (n) => createJob(sqlite, roomId, `Job ${n}`, T, {}, { allowBusy: true }).job.id,
  }
  const seen = new Set()
  // Each deed at least once, and then in any order.
  const deeds = Object.keys(DEEDS)
  const rounds = [...deeds.flatMap((deed) => [[deed], [deed, deed, deed]]), ...fc.sample(fc.array(fc.constantFrom(...deeds), { minLength: 1, maxLength: 6 }), { numRuns: 25, seed: 20261225 })] // prettier-ignore
  let n = 0
  for (const round of rounds) {
    for (const deed of round) await DEEDS[deed](world, n++)
    // The made-up team works meanwhile: something may begin to wait between the two reads. A real difference stays.
    let [page, app] = [await onThePage(score), await onThePhone(phone)]
    for (let more = 20; more > 0 && !isDeepStrictEqual(page, app); more--)
      [page, app] = [await onThePage(score), await onThePhone(phone)]
    expect(app, round.join()).toEqual(page)
    expect(app.names).toHaveLength(app.total)
    for (const name of app.names) seen.add(name.replace(/:.*/, ''))
  }
  for (const kind of [
    'approval',
    'question',
    'task',
    'exchange',
    'code',
    'gate',
    'stopped',
    'run',
    'report-back',
    'sign-in',
    'program',
    'fence',
  ])
    // prettier-ignore
    expect(seen, kind).toContain(kind)
  // All that starts, leaves, ends and opens again without the finger was pressed.
  for (const action of ['leave', 'complete', 'reopen', 'start'])
    expect([...world.moves.keys()]).toContain(action)
  phone.leave()
}, 120_000)
