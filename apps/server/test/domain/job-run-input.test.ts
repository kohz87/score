import fc from 'fast-check'
import { expect, test } from 'vitest'
import { jobRunInput } from '../../src/domain/exchanges/context.ts'
import { MessageRunSchema } from '../../src/domain/message-runs.ts'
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

test('in a one-to-one chat a Score agent is told nothing about handing work on; the others keep their words', () => {
  const { direct } = turns()
  const all = (coding: boolean) => jobRunInput(db.sqlite, direct, { coding })
  const inRoom = [all(false), all(true)]
  db.sqlite.prepare("UPDATE rooms SET kind = 'direct'").run()
  // Who else is in the room is not said there either; how to act is the rest.
  for (const [i, coding] of [false, true].entries())
    expect(all(coding)).toContain(
      inRoom[i]!.split('\n').find((line) => line.startsWith('To route the work'))!,
    )
  fc.assert(
    fc.property(fc.string(), (text) => {
      const input = `Please: ${text}`
      const told = jobRunInput(db.sqlite, { ...direct, input }, { coding: false, inProcess: true })
      expect(told.endsWith(`\n\n${input}`)).toBe(true)
      expect(told.slice(0, told.length - input.length)).not.toMatch(
        /score_|route the work|hand anything off|@name|handoff|exchange/i,
      )
    }),
    { numRuns: 40 },
  )
})
