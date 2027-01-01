import { jobGrant, type Approval } from '@score/contract'
import fc from 'fast-check'
import { afterAll, expect, test } from 'vitest'
import { commandOnPhone } from '../../src/app-phone-commands.ts'
import { approvalCard } from '../../src/phone/api/card.ts'
import { callsOnPhone, showsAll } from '../../src/telegram/approval-text.ts'
import { base, cardOf, KEY, leave, sqlite } from './command-cards.ts'

// Decision 281: the phone offers the yes for the rest of the job only where the computer does, and only with all of its words.

afterAll(leave)
const GRANT = 'Exactly this command, in this folder, until the job ends, 12 hours at most'
const offered = (change: Partial<Approval>) => cardOf('npm run check', { grant: GRANT, ...change })

test('it is offered with exactly the words of the computer', () => {
  for (const grant of [
    GRANT,
    'Exactly this command, in this folder, until this long work ends',
    'Every page of docs.example.org, in this job (on this computer, network on, folder /work)',
    'Every command that runs “git” and “npm” and nothing else that asks, in this job (in the sandbox, network off, no folder)',
    'Every click and all typing on example.org, in this job. Score can’t tell a harmless click from one that buys or sends. (in the browser on its own screen)',
  ]) {
    const card = offered({ grant })
    expect([card.forJob, card.onlyInScore], grant).toEqual([grant, null])
    expect(card.digest).toBe(offered({ grant: null }).digest)
  }
  expect(offered({ subagentId: 'r:1' })).toMatchObject({ forJob: GRANT, onlyInScore: null })
})

test('where the computer doesn’t offer it, or its words can’t be shown whole, only the yes for once is left', () => {
  const only: [string, Partial<Approval>][] = [
    ['not offered', { choices: ['once', 'deny'] }],
    ['“always” is no yes for a job', { choices: ['once', 'always', 'deny'] }],
    ['nobody says what it covers', { grant: null }],
    ['nobody says what it covers', { grant: undefined }],
    ['nothing but gaps', { grant: '  ' }],
    ['downloads', { choices: ['once', 'deny'], grant: null, program: { ...base.program!, box: 'downloads' } }], // prettier-ignore
    ['too long', { grant: `Every command that runs ${'“a” and '.repeat(70)}` }],
    ['a hidden sign', { grant: 'Exactly this\u{200b} command' }],
    ['a hidden sign, written out', { grant: 'Exactly this\\u{200b} command' }],
    ['words that run backwards', { grant: 'Exactly \u{202e}this command' }],
    ['a secret', { grant: `Every page of ${KEY}.example.org` }],
    ['something taken out', { grant: 'Every page of [redacted]' }],
    ['a letter that looks like another', { grant: 'Every page of ex\u{430}mple.org' }],
  ]
  for (const [why, change] of only) {
    const card = offered(change)
    expect(card, why).not.toHaveProperty('forJob')
    expect(card.onlyInScore, why).toBeNull()
  }
})

test('without the yes for once there is none for the job', () => {
  for (const change of [
    { command: 'sudo ls' },
    { actionable: false },
    { choices: ['session', 'deny'] as Approval['choices'] },
    { origin: 'gateway' as const },
    { lease: 1 },
  ]) {
    const card = offered(change)
    expect(card.onlyInScore, JSON.stringify(change)).not.toBeNull()
    expect(card).not.toHaveProperty('forJob')
  }
  // A phone without a fingerprint reader.
  const shown = { commandOnPhone, callsOnPhone, showsAll }
  const card = approvalCard(sqlite, { ...base, command: 'ls -la', grant: GRANT }, false, shown)
  expect(card.onlyInScore).toMatch(/no fingerprint reader/)
  expect(card).not.toHaveProperty('forJob')
})

test('a card with calls of a connector keeps its ticks and offers nothing wider', () => {
  const call = { n: 1, names: [], args: [], shown: '{}', said: null, listed: true, ticked: true, state: 'waiting' as const, note: null } // prettier-ignore
  const list = { asks: 'score' as const, server: 'Gmail', tool: 'trash', calls: [call], fields: [], next: null, serverAsksToo: false, remember: null } // prettier-ignore
  const card = offered({ title: 'Use a tool of an outside server', program: undefined, list })
  expect(card.list?.calls).toHaveLength(1)
  expect(card.onlyInScore).toBeNull()
  expect(card).not.toHaveProperty('forJob')
})

test('whatever the words and the choices are: never more than the computer offers, never other words', () => {
  const word = fc.oneof(
    fc.constantFrom('Exactly this command', ' ', '“git”', ' (folder /work)', '\u{200b}', '\u{430}', '\n', '[redacted]', KEY, 'é'), // prettier-ignore
    fc.string({ unit: 'binary', maxLength: 4 }),
  )
  const Grant = fc.option(fc.array(word, { maxLength: 6 }).map((all) => all.join('')))
  const Choices = fc.oneof(
    fc.constant(['once', 'session', 'deny'] as const),
    fc.subarray(['once', 'session', 'always', 'deny'] as const),
  )
  const seen = { offered: 0, not: 0 }
  fc.assert(
    fc.property(Grant, Choices, fc.boolean(), (grant, choices, actionable) => {
      const change = { grant, choices: [...choices], actionable }
      const card = offered(change)
      if (card.forJob === undefined) return void (seen.not += 1)
      seen.offered += 1
      expect(card.forJob).toBe(jobGrant({ ...base, command: 'npm run check', ...change }))
      expect(card.forJob).toBe(grant)
      expect(card.onlyInScore).toBeNull()
      expect(card.forJob).not.toMatch(/[\u{200b}\u{430}]|redacted/u)
      expect(card.forJob).not.toContain(KEY)
    }),
    { numRuns: 2000 },
  )
  expect(seen.offered).toBeGreaterThan(20)
  expect(seen.not).toBeGreaterThan(20)
})
