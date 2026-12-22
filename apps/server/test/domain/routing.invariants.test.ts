import fc from 'fast-check'
import { expect, test } from 'vitest'
import { handoffTargets } from '../../src/domain/routing.ts'
import { parseMessage } from '../../src/domain/parse.ts'

const agent = fc.constantFrom('lead', 'builder', 'reviewer', 'designer')

test('hand-offs go to every agent that is mentioned, once each, and never to the sender', () => {
  fc.assert(
    fc.property(agent, fc.array(agent, { maxLength: 8 }), (from, mentions) => {
      const targets = handoffTargets(from, mentions)
      expect(targets).not.toContain(from)
      expect(new Set(targets).size).toBe(targets.length)
      expect(new Set(targets)).toEqual(new Set(mentions.filter((each) => each !== from)))
    }),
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
