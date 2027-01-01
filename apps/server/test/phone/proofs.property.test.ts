import { existsSync, readFileSync } from 'node:fs'
import { sign } from 'node:crypto'
import { join } from 'node:path'
import { AppApprovalSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { z } from 'zod'
import {
  approvalBytes,
  approvalKeyProved,
  approvalSigned,
  canonical,
  cardDigest,
  linkNumber,
  phoneProof,
  scoreProof,
  type Linking,
} from '../../src/phone/proofs.ts'
import { newKey } from './made-up-phone.ts'

const Field = fc.string({ unit: 'binary', maxLength: 12 })
const Fields = fc.array(Field, { maxLength: 5 })

test('two lists of words never give the same bytes', () => {
  fc.assert(
    fc.property(Field, Fields, Field, Fields, (purpose, fields, other, others) => {
      const isSame = JSON.stringify([purpose, ...fields]) === JSON.stringify([other, ...others])
      expect(canonical(purpose, fields).equals(canonical(other, others))).toBe(isSame)
    }),
    { numRuns: 500 },
  )
  // Moved over a border, which random words hardly ever do.
  fc.assert(
    fc.property(Fields, fc.string({ minLength: 2 }), fc.nat(), (fields, word, cut) => {
      const at = 1 + (cut % (word.length - 1 || 1))
      const split = [...fields, word.slice(0, at), word.slice(at)]
      expect(canonical('p', [...fields, word]).equals(canonical('p', split))).toBe(false)
      expect(canonical('p', [...fields, word, '']).equals(canonical('p', ['', ...fields, word]))).toBe(fields.every((one) => one === '') && word === '') // prettier-ignore
    }),
  )
})

const bytes = (n: number) => fc.uint8Array({ minLength: n, maxLength: n })
const LinkingOf: fc.Arbitrary<Linking> = fc.record({
  ...{ score: bytes(91), phone: bytes(91), name: Field, approval: fc.oneof(bytes(0), bytes(91)) },
})
test('a proof holds for this secret and these two keys only, and no proof is worth anything as another', () => {
  fc.assert(
    fc.property(bytes(32), bytes(32), LinkingOf, bytes(32), (secret, other, linking, nonce) => {
      const proof = phoneProof(secret, linking)
      if (!Buffer.from(secret).equals(Buffer.from(other)))
        expect(phoneProof(other, linking).equals(proof)).toBe(false)
      // Somebody in the middle has a key of their own at each side.
      for (const side of ['score', 'phone', 'approval'] as const) {
        const changed = { ...linking, [side]: Buffer.alloc(91, 1) }
        expect(phoneProof(secret, changed).equals(proof)).toBe(false)
        expect(scoreProof(secret, changed, nonce).equals(scoreProof(secret, linking, nonce))).toBe(false) // prettier-ignore
      }
      expect(phoneProof(secret, { ...linking, name: `${linking.name}x` }).equals(proof)).toBe(false)
      expect(scoreProof(secret, linking, nonce).equals(proof)).toBe(false)
      expect(linkNumber(secret, linking, nonce)).toMatch(/^\d{3} \d{3}$/)
    }),
  )
})
test('the number is spread over all of its digits', () => {
  const linking = { score: Buffer.alloc(91), phone: Buffer.alloc(91), name: '', approval: Buffer.alloc(0) } // prettier-ignore
  const seen = new Set<string>()
  for (let n = 0; n < 2000; n++) {
    const nonce = Buffer.alloc(32)
    nonce.writeUInt32BE(n)
    seen.add(linkNumber(Buffer.alloc(32, 9), linking, nonce))
  }
  expect(seen.size).toBeGreaterThan(1990)
  expect(new Set([...seen].map((number) => number[0])).size).toBe(10)
})

const Card = fc.record({
  ...{ id: Field, at: Field, until: fc.option(Field), chatId: fc.option(Field) },
  ...{ agentId: Field, agentName: Field, title: Field, command: Field, lines: Fields },
})
test('whatever is changed of a card, a signature over the old one is worth nothing', () => {
  const key = newKey()
  const said = { phoneId: 'p', approvalId: 'a' }
  fc.assert(
    fc.property(Card, Card, (card, other) => {
      const digest = cardDigest(card)
      const signature = sign('sha256', approvalBytes({ ...said, digest }), key.privateKey).toString('base64url') // prettier-ignore
      expect(approvalSigned(key.spki, { ...said, digest }, signature)).toBe(true)
      const norm = (one: typeof card) =>
        JSON.stringify([one.id, one.at, one.until ?? '', one.chatId ?? '', one.agentId, one.agentName, one.title, one.command, ...one.lines]) // prettier-ignore
      if (norm(card) !== norm(other)) expect(cardDigest(other)).not.toBe(digest)
      expect(approvalSigned(key.spki, { ...said, digest: cardDigest({ ...card, command: `${card.command} ` }) }, signature)).toBe(false) // prettier-ignore
      expect(approvalSigned(key.spki, { ...said, phoneId: 'q', digest }, signature)).toBe(false)
      expect(approvalSigned(key.spki, { ...said, approvalId: 'b', digest }, signature)).toBe(false)
    }),
    { numRuns: 60 },
  )
  expect(approvalSigned(newKey().spki, { ...said, digest: 'd' }, 'AAAA')).toBe(false)
  expect(approvalSigned(Buffer.alloc(91), { ...said, digest: 'd' }, 'AAAA')).toBe(false)
})

const Few = { maxLength: 3 }
const Call = fc.record({
  ...{ n: fc.nat(64), open: fc.boolean(), shown: Field, said: fc.option(Field) },
  names: fc.array(fc.record({ what: Field, who: fc.option(Field), when: fc.option(Field) }), Few),
  args: fc.array(fc.record({ name: Field, value: Field }), Few),
})
const List = fc.record({
  ...{ asks: fc.constantFrom('score' as const, 'server' as const), server: Field, tool: Field },
  calls: fc.array(Call, Few),
  yes: fc.option(fc.record({ question: Field, answer: Field, sends: Field })),
})
test('two cards with calls have the same digest only when they show the same', () => {
  // The same words sorted by field, so that only what stands on the card is compared.
  const words = (one: unknown) =>
    JSON.stringify(one, (_, value: unknown) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
        : value,
    )
  fc.assert(
    fc.property(Card, List, List, (card, list, other) => {
      const digest = cardDigest({ ...card, list })
      expect(cardDigest({ ...card, list: other }) === digest).toBe(words(list) === words(other))
      // A card with calls is never one without, whatever stands in its lines.
      expect(cardDigest(card)).not.toBe(digest)
      // A line above can't become a part of the list.
      expect(cardDigest({ ...card, lines: [...card.lines, list.asks], list })).not.toBe(digest)
    }),
    { numRuns: 300 },
  )
  // Every field alone, which two random lists hardly ever show.
  const call = { n: 1, open: true, shown: 's', said: '', names: [{ what: 'w', who: '', when: null }], args: [{ name: 'a', value: 'v' }] } // prettier-ignore
  const list = { asks: 'server' as const, server: 's', tool: 't', calls: [call], yes: null }
  const card = { id: 'i', at: '1', until: null, chatId: null, agentId: 'a', agentName: 'A', title: 'T', command: '', lines: ['l'] } // prettier-ignore
  const calls: object[] = [
    ...[{ n: 2 }, { open: false }, { shown: '' }, { said: null }, { names: [] }, { args: [] }],
    ...[{ what: 'x' }, { who: null }, { when: '' }].map((one) => ({ names: [{ ...call.names[0], ...one }] })), // prettier-ignore
    ...[{ name: 'b' }, { value: '' }].map((one) => ({ args: [{ ...call.args[0], ...one }] })),
  ]
  const lists: object[] = [
    ...[{ asks: 'score' }, { server: '' }, { tool: '' }, { calls: [] }, { calls: [call, call] }],
    ...[{ yes: { question: '', answer: '', sends: '' } }],
    ...calls.map((one) => ({ calls: [{ ...call, ...one }] })),
  ]
  const all = [{}, ...lists].map((one) => cardDigest({ ...card, list: { ...list, ...one } }))
  expect(new Set(all).size).toBe(lists.length + 1)
})
test('a signature over some ticks is worth nothing for others, nor for the card without ticks', () => {
  const key = newKey()
  const Ticks = fc.uniqueArray(fc.integer({ min: 1, max: 64 }), { maxLength: 9 }).map((all) => all.sort((a, b) => a - b)) // prettier-ignore
  fc.assert(
    fc.property(Ticks, Ticks, (ticked, others) => {
      const said = { phoneId: 'p', approvalId: 'a', digest: 'd' }
      const signature = sign('sha256', approvalBytes({ ...said, ticked }), key.privateKey).toString('base64url') // prettier-ignore
      expect(approvalSigned(key.spki, { ...said, ticked }, signature)).toBe(true)
      expect(approvalSigned(key.spki, said, signature)).toBe(false)
      expect(approvalSigned(key.spki, { ...said, ticked: others }, signature)).toBe(ticked.join() === others.join()) // prettier-ignore
    }),
    { numRuns: 60 },
  )
})

test('the yes for once, for the ticks and for the job never count as each other, whatever is in the words', () => {
  const key = newKey()
  const Ticks = fc.uniqueArray(fc.integer({ min: 1, max: 9 }), { maxLength: 3 })
  const Said = fc.record({ phoneId: Field, approvalId: Field, digest: Field })
  const Yes = fc.oneof(
    Said,
    fc.tuple(Said, Ticks).map(([said, ticked]) => ({ ...said, ticked })),
    fc.tuple(Said, Field).map(([said, covers]) => ({ ...said, covers })),
    // Words that are themselves what another yes signs, or a part of it.
    fc.tuple(Said, Said).map(([said, other]) => ({ ...said, covers: approvalBytes(other).toString('latin1') })), // prettier-ignore
    fc.tuple(Said, fc.nat(9)).map(([said, n]) => ({ ...said, covers: String(n) })),
  )
  const words = (yes: object) => JSON.stringify(Object.entries(yes).sort())
  fc.assert(
    fc.property(Yes, Yes, (yes, other) => {
      expect(approvalBytes(yes).equals(approvalBytes(other))).toBe(words(yes) === words(other))
    }),
    { numRuns: 2000 },
  )
  fc.assert(
    fc.property(Said, Field, Field, Ticks, (said, covers, others, ticked) => {
      const sig = (yes: Parameters<typeof approvalBytes>[0]) =>
        sign('sha256', approvalBytes(yes), key.privateKey).toString('base64url')
      const all = [said, { ...said, ticked }, { ...said, covers }]
      for (const one of all)
        for (const as of all) expect(approvalSigned(key.spki, as, sig(one))).toBe(one === as)
      // Words that read like the ticks: only the purpose tells them apart.
      const [n] = [...ticked, 1]
      expect(approvalSigned(key.spki, { ...said, covers: String(n) }, sig({ ...said, ticked: [n!] }))).toBe(false) // prettier-ignore
      expect(approvalSigned(key.spki, { ...said, covers: others }, sig({ ...said, covers }))).toBe(covers === others) // prettier-ignore
    }),
    { numRuns: 60 },
  )
})
test('an app that doesn’t know the words for the job makes the same digest as Score', () => {
  fc.assert(
    fc.property(Card, Field, (card, forJob) => {
      const sent = { ...card, forJob }
      expect(cardDigest(sent)).toBe(cardDigest(card))
    }),
  )
})

// The worked examples of docs/APP-API.md: the Android app has the same file, so both sides make the same bytes.
const VectorsSchema = z
  .object({
    secret: z.string(),
    nonce: z.string(),
    scoreKey: z.string(),
    phoneKey: z.string(),
    approvalKey: z.string(),
    name: z.string(),
    canonical: z.string(),
    phoneProof: z.string(),
    scoreProof: z.string(),
    number: z.string(),
    card: AppApprovalSchema.omit({ digest: true, onlyInScore: true, kind: true }),
    digest: z.string(),
    listCard: AppApprovalSchema.omit({ digest: true, onlyInScore: true, kind: true }),
    listDigest: z.string(),
    ticked: z.array(z.number()),
    callsBytes: z.string(),
    phoneId: z.string(),
    approvalBytes: z.string(),
    covers: z.string(),
    jobBytes: z.string(),
    approvalSignature: z.string(),
    approvalKeySignature: z.string(),
  })
  .strict()
const PATH = join(import.meta.dirname, '../fixtures/phone/proofs.json')
test('the examples of docs/APP-API.md come out as they are written there', () => {
  expect(existsSync(PATH)).toBe(true)
  const at = VectorsSchema.parse(JSON.parse(readFileSync(PATH, 'utf8')))
  const raw = (text: string) => Buffer.from(text, 'base64url')
  const linking: Linking = {
    ...{ score: raw(at.scoreKey), phone: raw(at.phoneKey), name: at.name },
    approval: raw(at.approvalKey),
  }
  expect(canonical('score', ['é', '']).toString('hex')).toBe(at.canonical)
  expect(phoneProof(raw(at.secret), linking).toString('base64url')).toBe(at.phoneProof)
  expect(scoreProof(raw(at.secret), linking, raw(at.nonce)).toString('base64url')).toBe(at.scoreProof) // prettier-ignore
  expect(linkNumber(raw(at.secret), linking, raw(at.nonce))).toBe(at.number)
  expect(cardDigest(at.card)).toBe(at.digest)
  const said = { phoneId: at.phoneId, approvalId: at.card.id, digest: at.digest }
  expect(approvalBytes(said).toString('hex')).toBe(at.approvalBytes)
  expect(approvalBytes({ ...said, covers: at.covers }).toString('hex')).toBe(at.jobBytes)
  expect(cardDigest(at.listCard)).toBe(at.listDigest)
  const ticked = { phoneId: at.phoneId, approvalId: at.listCard.id, digest: at.listDigest, ticked: at.ticked } // prettier-ignore
  expect(approvalBytes(ticked).toString('hex')).toBe(at.callsBytes)
  expect(approvalSigned(linking.approval, said, at.approvalSignature)).toBe(true)
  expect(approvalKeyProved(linking, at.approvalKeySignature)).toBe(true)
  // A signature is another one each time, so the file has one of a key that nobody kept; Score takes one of any other key too.
  const own = newKey()
  const made = sign('sha256', approvalBytes(said), own.privateKey)
  expect(approvalSigned(own.spki, said, made.toString('base64url'))).toBe(true)
  expect(approvalSigned(linking.approval, said, made.toString('base64url'))).toBe(false)
  expect(readFileSync(PATH, 'utf8')).not.toMatch(/private/i)
})
