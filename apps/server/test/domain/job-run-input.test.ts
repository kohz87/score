import fc from 'fast-check'
import { expect, test } from 'vitest'
import { jobRunInput } from '../../src/domain/exchanges/context.ts'
import { MessageRunSchema, type MessageRun } from '../../src/domain/message-runs.ts'
import {
  act,
  ask,
  db,
  finish,
  installExchangesHarness,
  replyOf,
  start,
} from './exchanges-helpers.ts'

// RT.R2-9: what a turn is told about routing the work. The snapshots were taken before `actions` existed: Hermes and Codex
// agents must keep their text byte for byte. The lines on who is in the room came later, for every agent, on purpose.

installExchangesHarness()

const next = (agentId: string) =>
  MessageRunSchema.parse(
    db.sqlite
      .prepare("SELECT * FROM message_runs WHERE state = 'pending' AND agent_id = ?")
      .get(agentId),
  )
/** The person's own turn, then one in a review: the two shapes of the preamble. */
function turns(limit: number | null = 8) {
  db.sqlite.prepare('UPDATE jobs SET exchange_turns_max = ?').run(limit)
  ask('builder', 'Build the feed.')
  const direct = next('builder')
  db.sqlite.prepare("UPDATE jobs SET holder_agent_id = 'builder'").run()
  const b = start('builder')
  act(b, { action: 'review', to: 'reviewer', note: 'Ready for a look.' })
  finish(b, 'Built the read layer.')
  expect(replyOf(b).parts).toHaveLength(1)
  return { direct, review: next('reviewer') }
}

test.each([
  ['Hermes', false],
  ['Codex', true],
])('a %s agent is told how to act in the words it always was', (_, coding) => {
  const { direct, review } = turns()
  expect(jobRunInput(db.sqlite, direct, { coding })).toMatchSnapshot('asked by the person')
  expect(jobRunInput(db.sqlite, review, { coding })).toMatchSnapshot('asked for a review')
})

test('an agent that can only answer is told nothing about routing work or subagents, and keeps the rest', () => {
  const { direct, review } = turns()
  fc.assert(
    fc.property(
      fc.constantFrom(direct, review),
      fc.boolean(),
      fc.string(),
      (turn, coding, text) => {
        // The instruction itself is the person's or another agent's text: it passes as it is.
        const asked = { ...turn, input: `Please: ${text}` }
        const input = jobRunInput(db.sqlite, asked, { coding, actions: false })
        const told = input.slice(0, input.length - asked.input.length)
        expect(told).not.toMatch(/score_|score-action|SCORE_EXCHANGE|capability|subagent/i)
        expect(input.endsWith(`\n\n${asked.input}`)).toBe(true)
        expect(told).toMatch(
          /^\[Score\] You are (?:builder|reviewer), working on the job "#team" in #team\.\n/,
        )
        expect(told).toContain('builder: Built the read layer.')
        // Nothing else goes: what is left are lines of the full text, in order.
        const full = jobRunInput(db.sqlite, asked, { coding }).split('\n')
        expect(input.split('\n').filter((line) => !full.includes(line))).toEqual([])
      },
    ),
    { numRuns: 60 },
  )
})

test('without a turn limit an agent is told of none, and nothing else changes (decision 197)', () => {
  const { review } = turns(null)
  const told = jobRunInput(db.sqlite, review, { coding: false })
  expect(told).not.toMatch(/\d+ turns/)
  db.sqlite.prepare('UPDATE exchanges SET turns_max = 8').run()
  const limited = jobRunInput(db.sqlite, review, { coding: false })
  expect(limited.replace('This exchange has used 0 of 8 turns.\n', '')).toBe(told)
})

/** A turn that answers another agent's question. */
function asked() {
  ask('builder', 'Build the feed.')
  const b = start('builder')
  act(b, { action: 'ask', to: 'designer', question: 'Which blue?' })
  finish(b, 'I asked.')
  return next('designer')
}

test('a Score agent is told of the tools it has, in the words of a Hermes agent, and of no capability or subagent', () => {
  const { direct, review } = turns()
  const question = asked()
  for (const turn of [direct, review, question]) {
    const told = jobRunInput(db.sqlite, turn, { coding: false, inProcess: true })
    expect(told).not.toMatch(/capability|SCORE_EXCHANGE|subagent|score-action/i)
    expect(told).toContain('score_handoff')
    // The reply tool is there only in a turn with a question to answer, and so are the words about it.
    expect(/score_reply|reply \{text\}/.test(told)).toBe(turn === question)
    // Two lines fewer, and nothing else.
    const hermes = jobRunInput(db.sqlite, turn, { coding: false })
    expect(hermes).toContain('score_send_back or score_reply')
    const words =
      turn === question
        ? hermes
        : hermes
            .replace(
              'score_approve, score_send_back or score_reply',
              'score_approve or score_send_back',
            )
            .replace(', reply {text} (marks your answer)', '')
    const gone = words.split('\n').filter((line) => !told.split('\n').includes(line))
    expect(gone).toHaveLength(2)
    expect(gone[0]).toMatch(/^Pass this capability exactly: /)
    expect(gone[1]).toMatch(/subagents/)
  }
})

/** What nobody is told where there is nobody to hand work to. */
const ROUTING = /score_|score-action|route the work|hand anything off|@name|handoff|routing/i
const ENGINES = [{ coding: false }, { coding: true }, { coding: false, inProcess: true }] as const
const toldOf = (turn: MessageRun, text: string, engine: (typeof ENGINES)[number]) => {
  const input = `Please: ${text}`
  const told = jobRunInput(db.sqlite, { ...turn, input }, engine)
  expect(told.endsWith(`\n\n${input}`)).toBe(true)
  return told.slice(0, told.length - input.length)
}

test('with nobody to hand work to, no agent is told of routing it (RT.U3-16)', () => {
  const { direct, review } = turns()
  for (const engine of ENGINES) expect(toldOf(direct, '', engine)).toMatch(ROUTING)
  const alone = [
    // The only one of its room.
    () => db.sqlite.exec(`UPDATE rooms SET members = '["builder"]', lead_agent_id = 'builder'`),
    // Everybody else is leaving, or gone.
    () =>
      db.sqlite.exec("UPDATE agent_lifecycle SET state = 'deleting' WHERE agent_id != 'builder'"),
    // A one-to-one chat, whoever else its row names.
    () => db.sqlite.exec("UPDATE rooms SET kind = 'direct'"),
  ]
  fc.assert(
    fc.property(
      fc.constantFrom(...alone),
      fc.constantFrom(...ENGINES),
      fc.string(),
      (make, engine, text) => {
        db.sqlite.exec('SAVEPOINT one')
        try {
          make()
          expect(toldOf(direct, text, engine)).not.toMatch(ROUTING)
        } finally {
          db.sqlite.exec('ROLLBACK TO one; RELEASE one')
        }
      },
    ),
    { numRuns: 60 },
  )
  // One that was handed the work still answers there, when all the others left meanwhile.
  alone[1]!()
  db.sqlite.exec("UPDATE agent_lifecycle SET state = 'ready' WHERE agent_id = 'reviewer'")
  db.sqlite.exec("UPDATE agent_lifecycle SET state = 'deleting' WHERE agent_id = 'builder'")
  for (const engine of ENGINES) expect(toldOf(review, '', engine)).toMatch(ROUTING)
})
