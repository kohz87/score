import { approvalReasons, placeLine, programFacts, type Approval } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { registerKnownSecret } from '../../src/redact.ts'
import type { Entity } from '../../src/telegram/api.ts'
import { approvalMessage } from '../../src/telegram/approval-text.ts'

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
  fc.string({ unit: 'grapheme', minLength: 1, maxLength: 60 }),
  fc.constantFrom('sudo ls', 'ls; sudo -n ls', 'echo $(su -c x)', '/usr/bin/doas x', `curl -H ${KEY}`, ' ', 'a\tb\nc', 'a\u202eb', 'a\u200bb', 'a\rb'), // prettier-ignore
  fc.integer({ min: 3000, max: 6000 }).map((length) => 'x '.repeat(length / 2)),
)

test('offered only when every word of the card fits, and nothing of it is taken out', () => {
  let offered = 0
  fc.assert(
    fc.property(command, fc.constantFrom(base, PROGRAM), (text, from) => {
      const approval = { ...from, command: text }
      const asked = approvalMessage(approval, 'Builder')
      if (!asked) return
      offered += 1
      expect(asked.text.length).toBeLessThanOrEqual(4096)
      const [{ offset, length }] = asked.entities as [Entity]
      expect(asked.text.slice(offset, offset + length)).toBe(text)
      for (const line of [
        ...approvalReasons(approval),
        ...programFacts(approval),
        placeLine(approval)!,
      ])
        expect(asked.text).toContain(line)
      // By the clock of the world, not of the server.
      expect(asked.text).toContain('Waits until 09:00 UTC')
      expect(text).not.toMatch(/\bsudo\b|\bdoas\b/)
      expect(text).not.toContain(KEY)
      expect(text.replace(/[\n\t]/g, '')).not.toMatch(/\p{C}/u)
    }),
    { numRuns: 2000 },
  )
  expect(offered).toBeGreaterThan(300)
})

test('never offered: hidden parts, no known place, another kind of question, a choice that is missing', () => {
  expect(approvalMessage(base, 'Builder')).not.toBeNull()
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
  ]
  for (const change of never)
    expect(approvalMessage({ ...base, ...change } as Approval, 'Builder'), JSON.stringify(change).slice(0, 80)).toBeNull() // prettier-ignore
})

test('every word that is shown is in the digest', () => {
  const digest = (change: Partial<Approval>, name = 'Builder') =>
    approvalMessage({ ...base, ...change } as Approval, name)!.digest
  const all = [
    digest({}),
    digest({ id: 'a2' }),
    digest({ command: 'rm -rf build ' }),
    digest({ sandbox: { kind: 'docker', network: true, folder: '/work' } }),
    digest({ sandbox: { kind: 'local', network: false, folder: '/work' } }),
    digest({ description: 'Another reason' }),
    digest({}, 'Lead'),
  ]
  expect(new Set(all).size).toBe(all.length)
  expect(digest({})).toBe(all[0])
})
