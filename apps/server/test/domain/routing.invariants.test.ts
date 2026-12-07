import fc from 'fast-check'
import { expect, test } from 'vitest'
import { HANDOFF_HOP_LIMIT, decideHandoffs } from '../../src/domain/routing.ts'
import { parseMessage } from '../../src/domain/parse.ts'

const agent = fc.constantFrom('lead', 'builder', 'reviewer', 'designer')

// PROPERTY-TESTED: a hand-off chain between agents cannot run away.
test('hand-offs never target the sender, never repeat a target, never bounce straight back, and never exceed the hop or edge limit', () => {
  fc.assert(
    fc.property(
      agent,
      fc.array(agent, { maxLength: 8 }),
      fc.integer({ min: 0, max: 8 }),
      fc.array(fc.record({ from: agent, to: agent }), { maxLength: 6 }),
      (from, mentions, hop, edges) => {
        const { targets, stopped } = decideHandoffs({ from, mentions, hop, edges })
        expect(targets).not.toContain(from)
        expect(new Set(targets).size).toBe(targets.length)
        for (const target of targets)
          expect(edges.some((edge) => edge.from === target && edge.to === from)).toBe(false)
        if (hop >= HANDOFF_HOP_LIMIT) expect(targets).toEqual([])
        if (targets.length > 0)
          expect(edges.length + targets.length).toBeLessThanOrEqual(HANDOFF_HOP_LIMIT)
        expect(targets.every((target) => mentions.some((mention) => mention === target))).toBe(true)
        // A mention that was dropped for a reason other than "it is the sender" says so.
        const dropped = new Set(mentions.filter((m) => m !== from && !targets.includes(m)))
        if (dropped.size > 0) expect(stopped).toBe(true)
      },
    ),
    { numRuns: 300 },
  )
})

test('parseMessage never throws; mentions are known agents, listed once; the rest are reported as unknown', () => {
  const known = ['lead', 'builder', 'reviewer', 'designer']
  const word = fc.oneof(
    fc.constantFrom(
      '@lead',
      '@builder',
      '@ghost',
      '@Lead',
      '/assign',
      '/routine',
      '/remember',
      '/model',
      '/skill',
      'hello',
      '@',
      '@@x',
    ),
    fc.string({ maxLength: 12 }),
  )
  fc.assert(
    fc.property(fc.array(word, { maxLength: 10 }), (words) => {
      const parsed = parseMessage(words.join(' '), known)
      expect(new Set(parsed.mentions).size).toBe(parsed.mentions.length)
      for (const mention of parsed.mentions) expect(known).toContain(mention)
      for (const unknown of parsed.unknownMentions) expect(known).not.toContain(unknown)
    }),
    { numRuns: 300 },
  )
})
