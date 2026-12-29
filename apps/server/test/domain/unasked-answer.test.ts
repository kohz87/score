import type { ExchangeAction, Message } from '@score/contract'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { messageFromRow } from '../../src/domain/rooms.ts'
import { exchangeHarness, type Harness, type Running } from './exchange-harness.ts'

// A coding agent that is asked by the person has nobody to answer with an action. What it said must still be readable.

let h: Harness
beforeEach(() => void (h = exchangeHarness()))
afterEach(() => h.close())

const block = (value: unknown) => `\`\`\`score-action\n${JSON.stringify(value)}\n\`\`\``
const START = "UPDATE runs SET runtime = 'codex' WHERE id = ?"
const coder = (agentId = 'builder'): Running => {
  const turn = h.start(agentId)
  h.db.sqlite.prepare(START).run(turn.runId)
  return turn
}
function said(turn: Running): Message['parts'] {
  const row = h.db.sqlite
    .prepare(
      'SELECT m.* FROM messages m JOIN message_runs r ON r.message_id = m.id WHERE r.turn_id = ?',
    )
    .get(turn.turnId)
  return messageFromRow(row).parts
}
const reply = (text: string): ExchangeAction => ({ action: 'reply', text })
function answers(text: string) {
  h.ask('builder', 'What did you do in the goal?')
  const turn = coder()
  h.finish(turn, text)
  return said(turn)
}

test('an answer to nobody is the agent’s words, and nothing is said of an action', () => {
  const parts = answers(block(reply('I tidied the list.')))
  expect(parts).toEqual([{ kind: 'text', text: 'I tidied the list.' }])
  expect(answers(`Hello.\n\n${block(reply('It is tidy.'))}\n\nBye.`)).toEqual([
    { kind: 'text', text: 'Hello.\n\nIt is tidy.\n\nBye.' },
  ])
  // Said already.
  expect(answers(`It is tidy.\n\n${block(reply('It is tidy.'))}`)).toEqual([
    { kind: 'text', text: 'It is tidy.' },
  ])
  expect(h.pending()).toEqual([])
  expect(h.exchanges()).toEqual([])
})

test('the same in a chat that hands work on by names', () => {
  h.db.sqlite.prepare("UPDATE rooms SET routing = 'mentions' WHERE id = 'team'").run()
  expect(answers(block(reply('I tidied the list.')))).toEqual([
    { kind: 'text', text: 'I tidied the list.' },
  ])
})

test('every other action that can’t be done stays as it is and is told', () => {
  for (const action of [
    { action: 'approve', note: 'Fine.' },
    { action: 'review', to: 'reviewer', note: 'Look.' },
    { action: 'handoff', to: 'builder', note: 'Mine.' },
  ]) {
    h.ask('builder', 'Go.')
    h.db.sqlite.prepare("UPDATE jobs SET holder_agent_id = 'designer'").run()
    const turn = coder()
    h.finish(turn, block(action))
    expect(said(turn)).toMatchObject([
      { kind: 'text', text: block(action) },
      { kind: 'notice', code: 'action_ignored' },
    ])
  }
})

test('an answer to an agent that asked still goes to it as an answer', () => {
  h.ask('lead', 'Find out.')
  h.turn('lead', { action: 'ask', to: 'builder', question: 'Which colour?' })
  const turn = coder()
  h.finish(turn, block(reply('Green.')))
  expect(said(turn)).toEqual([{ kind: 'text', text: block(reply('Green.')) }])
  expect(h.pending()).toMatchObject([{ agent_id: 'lead' }])
})
