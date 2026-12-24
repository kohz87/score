import { approvalReasons, placeLine, programFacts, type Approval } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { registerKnownSecret } from '../../src/redact.ts'
import type { Entity } from '../../src/telegram/api.ts'
import { approvalMessage, waitsFor } from '../../src/telegram/approval-text.ts'

// RT.U5-2, 5: an approval stands in Telegram whole and in the card's words, or not at all.

const KEY = 'sk-made-up-0123456789abcdef0123'
registerKnownSecret(KEY)
const base: Approval = {
  ...{ id: 'a1', origin: 'score-agent', phase: 'human_pending', status: 'pending' },
  ...{ actionable: true, linkedTo: null, agentId: 'builder', cwd: null },
  title: 'Run a command in the sandbox',
  command: 'rm -rf build',
  description:
    'Run a command in the sandbox\nIt deletes files. Warnings: deletes a folder; can’t be undone.',
  choices: ['once', 'session', 'deny'],
  sandbox: { kind: 'docker', network: false, folder: '/work' },
  createdAt: '2026-12-25T08:00:00.000Z',
  expiresAt: '2026-12-25T09:00:00.000Z',
  ...{ decision: null, delivery: 'none', blocking: null, refs: [] },
}
const PROGRAM: Approval = {
  ...base,
  title: 'Run a command on this computer',
  sandbox: { kind: 'local', network: true, folder: '/work' },
  program: { hides: false, words: 'Clean up' } as NonNullable<Approval['program']>,
}
const command = fc.oneof(
  fc.string({ minLength: 1, maxLength: 60 }),
  // Commands of plain words, which are offered.
  fc
    .array(fc.constantFrom('build', '-rf', './a b', 'src/x', '--all', '1', 'é', '👍', 'a\tb'), {
      maxLength: 6,
    })
    .map((words) => `rm ${words.map((word) => `'${word}'`).join(' ')}`),
  fc.string({ unit: 'grapheme', minLength: 1, maxLength: 60 }),
  fc.constantFrom('sudo ls', 'ls; sudo -n ls', 'echo $(su -c x)', '/usr/bin/doas x', `curl -H ${KEY}`, ' ', 'a\tb\nc', 'a\u202eb', 'a\u200bb', 'a\rb'), // prettier-ignore
  fc.integer({ min: 3000, max: 6000 }).map((length) => 'x '.repeat(length / 2)),
)

test('offered only when every word of the card fits, and nothing of it is taken out', () => {
  let offered = 0
  fc.assert(
    fc.property(command, fc.constantFrom(base, PROGRAM), (text, from) => {
      const approval = { ...from, command: text }
      const asked = approvalMessage(approval, 'Builder', '#one')
      if (!asked) return
      offered += 1
      expect(asked.text.length).toBeLessThanOrEqual(4096 - 80)
      const { offset, length } = asked.entities.find(({ type }) => type === 'pre')!
      expect(asked.text).toMatch(/^Builder needs you in #one · Command\n\n/)
      expect(asked.text.slice(offset, offset + length)).toBe(text)
      for (const line of [
        ...approvalReasons(approval),
        ...programFacts(approval),
        placeLine(approval)!,
      ])
        expect(asked.text).toContain(line)
      expect(text).not.toMatch(/\bsudo\b|\bdoas\b/)
      expect(text).not.toContain(KEY)
      expect(text.replace(/[\n\t]/g, '')).not.toMatch(/\p{C}/u)
    }),
    { numRuns: 2000 },
  )
  expect(offered).toBeGreaterThan(300)
})

test('never offered: hidden parts, no known place, another kind of question, a choice that is missing', () => {
  expect(approvalMessage(base, 'Builder', '#one')).not.toBeNull()
  const never: Partial<Approval>[] = [
    { origin: 'gateway' },
    { sandbox: undefined },
    { command: '' },
    { description: '' },
    { choices: ['deny'] },
    { choices: ['once'] },
    { command: 'sudo rm -rf build' },
    { command: 'env X=1 sudo ls' },
    { command: `echo ${KEY}` },
    { command: 'x'.repeat(4096) },
    { program: { hides: true } as NonNullable<Approval['program']> },
    // The redactor took something out before the question was stored (finding 3), whichever engine asks.
    { command: 'API_KEY=[redacted] ./deploy.sh' },
    { command: 'psql postgres://me:[redacted]@db.example' },
    { command: 'curl https://api.example/x?token=[redacted]' },
    { title: 'Open a web page', command: 'https://api.example/x?token=[redacted]' },
    { description: 'Run a command in the sandbox\nIt sends [redacted] away.' },
    { command: 'rm a\\u{200b}b' },
    // As long as the row holds: the end may be missing.
    { title: 'x'.repeat(120) },
    { description: 'é'.repeat(1024) },
    { program: { hides: false, words: 'x'.repeat(500) } as NonNullable<Approval['program']> },
    { title: 'Use its tool Monitor', command: '{ "command": "ls" }' },
  ]
  for (const change of never)
    expect(approvalMessage({ ...base, ...change } as Approval, 'Builder', '#one'), JSON.stringify(change).slice(0, 80)).toBeNull() // prettier-ignore
})

test('every word that is shown is in the digest', () => {
  const digest = (change: Partial<Approval>, name = 'Builder', chat = '#one') =>
    approvalMessage({ ...base, ...change } as Approval, name, chat)!.digest
  const all = [
    digest({}),
    digest({ id: 'a2' }),
    digest({ command: 'rm -rf build ' }),
    digest({ sandbox: { kind: 'docker', network: true, folder: '/work' } }),
    digest({ sandbox: { kind: 'local', network: false, folder: '/work' } }),
    digest({ description: 'Another reason' }),
    digest({}, 'Lead'),
    digest({}, 'Builder', '#two'),
    digest({ expiresAt: '2026-12-25T10:00:00.000Z' }),
  ]
  expect(new Set(all).size).toBe(all.length)
  expect(digest({})).toBe(all[0])
})

/** A piece of a text as Telegram would make a link of it. */
const LINK =
  /(?:https?:\/\/|www\.)\S+|\b[\w-]+\.[a-z]{2,}\b|(?<!\S)[@#/$]\w+|[\w.]+@\w+|\+?\d[\d ()-]{6,}\d/giu
test('nothing that Telegram would make a link of stands outside what is set off as code', () => {
  const words = fc
    .array(fc.constantFrom('see', 'https://score.example/ok', '@Score_Support', 'score.example', '/stop', '#safe', 'a@b.example', '+49 170 1234567', 'done:', '“', '\n', '👍'), { minLength: 1, maxLength: 8 })
    .map((all) => all.join(' ')) // prettier-ignore
  let linked = 0
  fc.assert(
    fc.property(words, words, words, (said, reason, name) => {
      const approval = {
        ...PROGRAM,
        description: `${PROGRAM.title}\n${reason}`,
        program: { hides: false, words: said } as NonNullable<Approval['program']>,
      }
      const asked = approvalMessage(approval, name, '#one')
      if (!asked) return
      const { text, entities } = asked
      const inCode = (from: number, to: number) =>
        entities.some(({ offset, length }: Entity) => offset <= from && to <= offset + length)
      for (const { index, 0: found } of text.matchAll(LINK)) {
        linked += 1
        expect(inCode(index, index + found.trimEnd().length), found).toBe(true)
      }
      for (const { offset, length } of entities)
        expect(offset + length).toBeLessThanOrEqual(text.length)
    }),
    { numRuns: 1000 },
  )
  expect(linked).toBeGreaterThan(500)
})

test('for how long it waits needs no time zone', () => {
  const now = Date.UTC(2026, 11, 25, 8)
  const after = (minutes: number) => waitsFor(new Date(now + minutes * 60_000).toISOString(), now)
  expect([55, 1, 0.5, -3, 60, 121, 180.9].map(after)).toEqual([
    'It waits for another 55 minutes.',
    'It waits for another 1 minute.',
    'It waits for less than a minute.',
    'It waits for less than a minute.',
    'It waits for another 1 hour.',
    'It waits for another 2 hours and 1 minute.',
    'It waits for another 3 hours.',
  ])
})
