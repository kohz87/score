import { sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  AppStartCardSchema,
  AppStartRequestSchema,
  OPENING_KINDS,
  openingWords,
  type AppStartCard,
} from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { markStrangers } from '../../src/domain/connector-sign-in/strangers.ts'
import { taskAction } from '../../src/domain/score-tasks/actions.ts'
import { projectedTasks } from '../../src/domain/tasks.ts'
import { openingToRead } from '../../src/domain/score-tasks/waiting.ts'
import { startCard } from '../../src/phone/api/start-card.ts'
import { startBytes, startDigest, startSigned } from '../../src/phone/proofs.ts'
import { showsAll } from '../../src/telegram/approval-text.ts'
import { homeWorld } from '../main-agent/helpers.ts'
import { newKey } from './made-up-phone.ts'

// What a Start on the phone signs (decision 230): all the text that is shown, whose each part is, and which of several are ticked.

type Shown = Omit<AppStartCard, 'digest' | 'onlyInScore'>
const Field = fc.string({ unit: 'binary', maxLength: 8 })
const Few = { maxLength: 3 }
const Part = fc.record({
  ...{ kind: fc.constantFrom(...OPENING_KINDS), from: fc.option(Field), lead: Field },
  ...{ text: Field, quoted: fc.boolean(), outside: fc.boolean() },
})
const Card: fc.Arbitrary<Shown> = fc.record({
  ...{ id: Field, key: Field, title: Field, agentId: Field, agentName: Field },
  ...{ chatName: fc.option(Field), changedAt: Field, why: Field },
  ...{ kind: fc.constantFrom('start' as const, 'late' as const), at: fc.option(Field) },
  ...{ late: fc.option(Field), rule: fc.constantFrom('done' as const, 'ended' as const) },
  ...{ after: fc.array(Field, Few), folders: fc.array(Field, Few), parts: fc.array(Part, Few) },
})

test('two cards with a Start have the same digest only when they show the same', () => {
  fc.assert(
    fc.property(Card, Card, Part, fc.nat(), (card, other, part, n) => {
      const digest = startDigest(card)
      expect(startDigest({ ...card })).toBe(digest)
      const same = (Object.keys(card) as (keyof Shown)[]).every(
        (key) => JSON.stringify(card[key]) === JSON.stringify(other[key]),
      )
      expect(startDigest(other) === digest).toBe(same)
      // Every field alone, which two random cards never show.
      for (const key of Object.keys(card) as (keyof Shown)[])
        if (JSON.stringify(card[key]) !== JSON.stringify(other[key]))
          expect(startDigest({ ...card, [key]: other[key] }), key).not.toBe(digest)
      const at = card.parts.length ? n % card.parts.length : 0
      const old = card.parts[at]
      if (old)
        for (const key of Object.keys(old) as (keyof typeof old)[])
          if (old[key] !== part[key])
            expect(startDigest({ ...card, parts: card.parts.with(at, { ...old, [key]: part[key] }) }), key).not.toBe(digest) // prettier-ignore
      // What stands in one list can't be read as part of the next.
      expect(startDigest({ ...card, after: [...card.after, 'x'] })).not.toBe(startDigest({ ...card, folders: ['x', ...card.folders] })) // prettier-ignore
    }),
    { numRuns: 400 },
  )
})

test('a yes to some tasks is worth nothing for other ones, in another way or from another phone', () => {
  const key = newKey()
  const One = fc.record({ id: Field, digest: Field })
  const Asked = fc.record({ phoneId: Field, now: fc.boolean(), tasks: fc.array(One, Few) })
  fc.assert(
    fc.property(Asked, Asked, (asked, other) => {
      const signature = sign('sha256', startBytes(asked), key.privateKey).toString('base64url')
      expect(startSigned(key.spki, asked, signature)).toBe(true)
      const words = ({ phoneId, now, tasks }: typeof asked) =>
        JSON.stringify([phoneId, now, tasks.map((one) => [one.id, one.digest])])
      expect(startSigned(key.spki, other, signature)).toBe(words(asked) === words(other))
      for (const change of [
        { now: !asked.now },
        { phoneId: `${asked.phoneId}x` },
        { tasks: [...asked.tasks, { id: '', digest: '' }] },
        ...(asked.tasks.length ? [{ tasks: asked.tasks.slice(1) }] : []),
      ])
        expect(startSigned(key.spki, { ...asked, ...change }, signature)).toBe(false)
    }),
    { numRuns: 100 },
  )
})

const word = fc.stringMatching(/^[a-z]{3,8}$/)
const Change = fc.oneof(
  fc.record({ what: fc.constantFrom('title' as const, 'body' as const, 'note' as const), text: word }), // prettier-ignore
  fc.record({ what: fc.constant('comment' as const), text: word, by: fc.constantFrom('you', 'reviewer', 'designer') }), // prettier-ignore
  fc.constant({ what: 'outside' as const, text: '' }),
)
const met = { title: 0, body: 0, note: 0, comment: 0, outside: 0 }

test('the card holds exactly what the agent will be told, and any change of a task, a note or a comment gives another one', async () => {
  await fc.assert(
    fc.asyncProperty(word, fc.array(Change, { minLength: 1, maxLength: 5 }), async (body, all) => {
      const w = homeWorld()
      w.engine('score')
      try {
        const before = w.create({ wanted: false })
        w.act(before.id, 'complete', 'First note')
        const { id } = w.create({ body, origin: 'agent', createdBy: 'lead', wanted: false, asksStart: 'outside', dependsOn: [before.id], depth: 1 }) // prettier-ignore
        const { sqlite } = w.db
        // The names of this world are no whole agents; without one an agent goes by its id.
        sqlite.exec('DELETE FROM agents_proj')
        const card = () =>
          startCard(sqlite, projectedTasks(sqlite, Date.parse(w.tick()), [id])[0]!, true, {
            openingFor: (tx, taskId) => ({ opening: openingToRead(tx, w.task(taskId), true) }),
            showsAll,
          })!
        const seen = new Set([card().digest])
        let marked = false
        for (const change of all) {
          const old = JSON.stringify(card().parts)
          if (change.what === 'outside') {
            w.db.tx((tx) => markStrangers(tx, { kind: 'task', id }))
          } else if (change.what === 'note') {
            w.act(before.id, 'restart')
            w.act(before.id, 'complete', `Note ${change.text}`)
          } else if (change.what === 'comment')
            w.db.tx((tx) => taskAction(tx, { taskId: id, action: 'comment', text: change.text, author: change.by }, w.tick())) // prettier-ignore
          else w.patch(id, { [change.what]: change.text })
          const now = card()
          expect(startDigest(now)).toBe(now.digest)
          // The same words written again are the only change that leaves the card as it was.
          if (JSON.stringify(now.parts) !== old) {
            expect(seen.has(now.digest), change.what).toBe(false)
            met[change.what] += 1
          } else if (change.what === 'outside') expect(marked).toBe(true)
          marked ||= change.what === 'outside'
          seen.add(now.digest)
        }
        const words = openingWords(openingToRead(sqlite, w.task(id), true))
        for (const { lead, text } of card().parts)
          for (const line of `${lead}${text}`.split('\n')) expect(words).toContain(line)
      } finally {
        await w.close()
      }
    }),
    { numRuns: 60 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(5)
}, 120_000)

test('the worked example of a Start in docs/APP-API.md comes out as it is written there', () => {
  const path = join(import.meta.dirname, '../fixtures/phone/start.json')
  const at = JSON.parse(readFileSync(path, 'utf8')) as Record<string, string> & { card: Shown }
  expect(startDigest(at.card)).toBe(at['digest'])
  AppStartCardSchema.parse({ ...at.card, digest: at['digest'], onlyInScore: null })
  const { tasks, now } = AppStartRequestSchema.parse({ tasks: at['tasks'], now: at['now'], signature: at['signature'] }) // prettier-ignore
  const asked = { phoneId: at['phoneId']!, tasks, now }
  expect(startBytes(asked).toString('hex')).toBe(at['startBytes'])
  expect(startSigned(Buffer.from(at['approvalKey']!, 'base64url'), asked, at['signature']!)).toBe(true) // prettier-ignore
})
