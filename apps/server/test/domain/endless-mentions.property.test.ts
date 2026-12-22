import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { onMentions } from '../helpers/on-mentions.ts'
import { AGENTS, exchangeHarness, type Harness, type Running } from './exchange-harness.ts'

// Decision 197 in rooms that still route by @mention: every agent always hands over, so nothing ends the talk by itself.

let h: Harness
const again = () => {
  h.close()
  h = exchangeHarness()
  onMentions(h.db, 'team')
}
beforeEach(() => {
  h = exchangeHarness()
})
afterEach(() => h.close())

/** One or two others; a hand-off straight back is one of them. */
const words = (me: string, pick: number) => {
  const others = AGENTS.filter((id) => id !== me)
  const [one, two] = [others[pick % 3]!, others[(pick >> 2) % 3]!]
  return pick % 5 === 0 ? `@${one} and @${two}, go on` : `@${one} go on`
}
const oneTurn = (pick: number) => {
  const turn = h.start(h.pending()[0]!.agent_id)
  h.finish(turn, words(turn.agentId, pick))
}
const lastWords = () =>
  (
    h.db.sqlite
      .prepare("SELECT parts FROM messages WHERE author_kind = 'agent' ORDER BY rowid DESC LIMIT 1")
      .get() as { parts: string }
  ).parts
const picks = (min: number, max: number) =>
  fc.array(fc.nat(1000), { minLength: min, maxLength: max })

test('NT-13: no number of hand-overs ends the talk, nor does one straight back', () => {
  fc.assert(
    fc.property(picks(40, 80), (run) => {
      again()
      h.ask('lead', 'Talk it over.')
      for (const pick of run) {
        oneTurn(pick)
        expect(h.pending().length).toBeGreaterThan(0)
        expect(lastWords()).not.toMatch(/limit|Not handed on/i)
      }
    }),
    { numRuns: 10 },
  )
})

test('NT-13: after Stop nothing is queued, and no turn that still ends hands over', () => {
  fc.assert(
    fc.property(picks(1, 25), fc.nat(4), fc.nat(1000), (run, inFlight, late) => {
      again()
      h.ask('lead', 'Talk it over.')
      run.forEach(oneTurn)
      const running: Running[] = []
      for (const id of [...new Set(h.pending().map((turn) => turn.agent_id))].slice(0, inFlight))
        running.push(h.start(id))
      h.stopJob()
      expect(h.pending()).toEqual([])
      for (const turn of running) {
        h.finish(turn, words(turn.agentId, late))
        expect(h.pending()).toEqual([])
      }
    }),
    { numRuns: 40 },
  )
})

test('NT-13: a turn limit or a cap the person set ends it exactly there, and the reply says so', () => {
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 12 }), fc.constantFrom('turns', 'cap'), (limit, what) => {
      again()
      if (what === 'turns') h.limits({ job: limit })
      h.ask('lead', 'Talk it over.')
      let turns = 0
      while (h.pending().length > 0 && turns < 40) {
        if (what === 'cap' && turns === limit)
          h.db.sqlite.prepare('UPDATE jobs SET spend_cap_usd = 0.0001 WHERE id = ?').run(h.job())
        oneTurn(1)
        turns += 1
      }
      // The person's own turn, then as many as were allowed; with a cap, the turn that was running when it was set.
      expect(turns).toBe(limit + 1)
      expect(lastWords()).toContain(
        what === 'turns' ? 'turn limit you set' : 'spending cap you set',
      )
    }),
    { numRuns: 24 },
  )
})
