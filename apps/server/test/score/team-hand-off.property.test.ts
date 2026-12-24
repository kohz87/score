import { ExchangeActionSchema, type ExchangeAction } from '@score/contract'
import fc from 'fast-check'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { redactKeys } from '../../src/redact-keys.ts'
import { allow } from '../../src/runtimes/score/tools/allowed.ts'
import {
  createHandOffTools,
  HAND_OFF_NAMES,
  handOffSpecs,
} from '../../src/runtimes/score/tools/hand-off.ts'
import { toolText } from '../../src/runtimes/score/tools/tool-text.ts'
import { AGENTS, exchangeHarness, type Harness, type Running } from '../domain/exchange-harness.ts'
import { storeAgent, storeProfile } from '../engines/engines-helpers.ts'
import { scoreCan } from '../engines/score-can.ts'
import { DOCKER } from './gate-helpers.ts'

// R3-11c: handing work on has the same effect from a Hermes, a Codex and a Score agent.

let back: () => void
beforeAll(() => void (back = scoreCan(true)))
afterAll(() => back())

type Team = Record<string, 'hermes' | 'codex' | 'score'>

function room(team: Team): Harness {
  const h = exchangeHarness()
  for (const [id, engine] of Object.entries(team)) {
    if (engine === 'codex') storeAgent(h.db, id, 'codex')
    if (engine === 'score') storeProfile(h.db, id, 'score')
  }
  return h
}

const call = (h: Harness, turn: Running, action: ExchangeAction, requestId: string) => {
  const { action: kind, ...args } = action
  const tools = createHandOffTools({
    ...{ db: h.db, now: () => Date.parse(h.tick()) },
    toolText: (bytes) => toolText(bytes, redactKeys),
  })
  return tools.run(
    allow({
      ...{ call: { tool: 'own' as const, name: `score_${kind}`, args }, place: DOCKER },
      ...{ digest: 'a'.repeat(64), requestId, runId: turn.runId, agentId: turn.agentId },
    }),
    new AbortController().signal,
  )
}

/** One turn of the agent, acting the way its engine does. Answers whether the action was taken, where the agent is told. */
async function play(h: Harness, team: Team, agentId: string, action: ExchangeAction | null) {
  const turn = h.start(agentId)
  const engine = team[agentId]!
  h.db.sqlite
    .prepare('UPDATE runs SET runtime = ?, score_turn_id = ? WHERE id = ?')
    .run(engine, turn.turnId, turn.runId)
  let taken: boolean | null = null
  let output = 'Done.'
  if (action && engine === 'hermes') taken = h.act(turn, action).status === 'staged'
  if (action && engine === 'codex')
    output += `\n\n\`\`\`score-action\n${JSON.stringify(action)}\n\`\`\``
  if (action && engine === 'score') {
    const first = await call(h, turn, action, `${turn.runId}:1:1`)
    // The same call again is the same action.
    expect(await call(h, turn, action, `${turn.runId}:1:1`)).toEqual(first)
    const stored = h.db.sqlite.prepare('SELECT 1 FROM exchange_actions WHERE turn_id = ?')
    expect(stored.all(turn.turnId)).toHaveLength(1)
    taken = first.state === 'ok'
  }
  h.finish(turn, output)
  return taken
}

/** What the person and the agents see of the work, without the names and times that differ from room to room. */
function stateOf(h: Harness): string {
  const names = new Map<string, string>()
  return JSON.stringify([h.exchanges(), h.pending(), h.jobRow(), h.jobView()])
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'then')
    .replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\b(?:job|xch)_[0-9a-f]+|\brun-\d+\b|\bm\d+\b/g,
      (name) => names.get(name) ?? (names.set(name, `#${names.size + 1}`), `#${names.size}`),
    )
}

const to = fc.constantFrom(...AGENTS, 'stranger')
const text = fc.constantFrom('Please look.', 'It is ready', 'Why so?')
const action: fc.Arbitrary<ExchangeAction> = fc
  .oneof(
    { weight: 4, arbitrary: fc.record({ action: fc.constant('handoff'), to, note: text }) },
    { weight: 3, arbitrary: fc.record({ action: fc.constant('ask'), to, question: text }) },
    { weight: 4, arbitrary: fc.record({ action: fc.constant('review'), to, note: text }) },
    {
      weight: 3,
      arbitrary: fc.record({ action: fc.constantFrom('approve', 'send_back'), note: text }),
    },
    { weight: 2, arbitrary: fc.record({ action: fc.constant('reply'), text }) },
  )
  .map((raw) => ExchangeActionSchema.parse(raw))
const engine = fc.constantFrom('hermes' as const, 'codex' as const, 'score' as const)

test('R3-11c: whichever engine hands the work on, the state after it is the same', async () => {
  let handed = 0
  await fc.assert(
    fc.asyncProperty(
      fc.record({ lead: engine, builder: engine, reviewer: engine, designer: engine }),
      fc.array(fc.option(action, { freq: 8 }), { minLength: 1, maxLength: 8 }),
      async (mixed, actions) => {
        const all = (name: Team[string]): Team => Object.fromEntries(AGENTS.map((id) => [id, name]))
        const teams: Team[] = [all('hermes'), all('score'), mixed]
        const rooms = teams.map(room)
        try {
          for (const h of rooms) h.ask('builder', 'Build the feed.')
          for (const next of actions) {
            // The same agent is next in each room: its state was the same.
            const agentId = rooms[0]!.pending()[0]?.agent_id
            if (agentId === undefined) break
            const taken: (boolean | null)[] = []
            for (const [i, h] of rooms.entries())
              taken.push(await play(h, teams[i]!, agentId, next))
            expect(new Set(taken.filter((one) => one !== null)).size).toBeLessThanOrEqual(1)
            if (taken[1] === true) handed += 1
            const [hermes, ...others] = rooms.map(stateOf)
            for (const other of others) expect(other).toBe(hermes)
          }
        } finally {
          for (const h of rooms) h.close()
        }
      },
    ),
    { numRuns: 40 },
  )
  // It isn't a test of refusals alone.
  expect(handed).toBeGreaterThan(20)
})

test('the tools are there only for a turn that can hand work on, and refuse one that is over', async () => {
  const h = room({ builder: 'score' })
  try {
    const names = (turn: Running) =>
      h.db.read((sqlite) => handOffSpecs(sqlite, turn)).map(({ name }) => name)
    const set = (sql: string) => h.db.sqlite.exec(sql)
    const ALL = JSON.stringify(AGENTS)
    h.ask('builder', 'Build the feed.')
    const turn = h.start('builder')
    expect(names(turn)).toEqual([])
    set(`UPDATE runs SET runtime = 'score', score_turn_id = '${turn.turnId}'`)
    // Nobody asked it anything: no tool to mark an answer with.
    expect(names(turn)).toEqual(HAND_OFF_NAMES.filter((name) => name !== 'score_reply'))
    for (const [without, again] of [
      ['UPDATE message_runs SET plan_first = 1', 'UPDATE message_runs SET plan_first = 0'],
      ["UPDATE rooms SET routing = 'mentions'", "UPDATE rooms SET routing = 'exchanges'"],
      // A one-to-one chat: there is nobody to hand anything to.
      ["UPDATE rooms SET kind = 'direct'", "UPDATE rooms SET kind = 'room'"],
      // RT.U3-16: nor in a room where it is alone.
      [
        `UPDATE rooms SET members = '["builder"]', lead_agent_id = 'builder'`,
        `UPDATE rooms SET members = '${ALL}', lead_agent_id = 'lead'`,
      ],
    ] as const) {
      set(without)
      expect(names(turn), without).toEqual([])
      set(again)
    }
    const off = scoreCan({ rooms: false })
    expect(names(turn)).toEqual([])
    off()
    h.finish(turn, 'Done.')
    const late = await call(h, turn, { action: 'handoff', to: 'lead', note: 'Late' }, 'late:1:1')
    expect(late.state).toBe('error')
    expect(h.db.sqlite.prepare('SELECT 1 FROM exchange_actions').all()).toEqual([])
  } finally {
    h.close()
  }
})

test('score_reply is offered exactly in the turns where it is taken, and no word of it elsewhere', async () => {
  const seen = { offered: 0, not: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.option(action, { freq: 8 }), { minLength: 1, maxLength: 6 }),
      async (actions) => {
        const team: Team = Object.fromEntries(AGENTS.map((id) => [id, 'score']))
        const h = room(team)
        try {
          h.ask('builder', 'Build the feed.')
          for (const next of actions) {
            const agentId = h.pending()[0]?.agent_id
            if (agentId === undefined) break
            const turn = h.start(agentId)
            h.db.sqlite
              .prepare("UPDATE runs SET runtime = 'score', score_turn_id = ? WHERE id = ?")
              .run(turn.turnId, turn.runId)
            const specs = h.db.read((sqlite) => handOffSpecs(sqlite, turn))
            const offered = specs.some(({ name }) => name === 'score_reply')
            expect(JSON.stringify(specs).includes('score_reply')).toBe(offered)
            const taken = await call(h, turn, { action: 'reply', text: 'Blue' }, `${turn.runId}:r`)
            expect(taken.state).toBe(offered ? 'ok' : 'error')
            seen[offered ? 'offered' : 'not'] += 1
            if (next && next.action !== 'reply') await call(h, turn, next, `${turn.runId}:n`)
            h.finish(turn, 'Done.')
          }
        } finally {
          h.close()
        }
      },
    ),
    { numRuns: 60 },
  )
  expect(seen.offered).toBeGreaterThan(5)
  expect(seen.not).toBeGreaterThan(20)
})
