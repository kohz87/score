import fc from 'fast-check'
import { expect, test } from 'vitest'
import { lineState } from '../../src/domain/goals/lines.ts'
import * as door from '../../src/domain/goals/door.ts'
import { goalRow } from '../../src/domain/goals/store.ts'
import { AT, see, services, started, team, view } from './helpers.ts'

// Decision 240: a line's state belongs to one state of the files, and nobody ticks their own work (LW-c).

const word = fc.constantFrom('a', 'b')
const commit = fc.constantFrom('c1', 'c2')
const kind = fc.constantFrom('see' as const, 'command' as const)

test('a tick holds for its own words and its own commit, by somebody who changed nothing', () => {
  const tick = fc.record({
    ...{ kind, words: word, commit_id: commit, met: fc.constantFrom(0, 1) },
    agent_id: fc.constantFrom(null, 'atlas', 'birch'),
  })
  const own = fc.uniqueArray(fc.constantFrom('atlas', 'birch')).map((ids) => new Set(ids))
  const line = fc.record({ kind, words: word })
  fc.assert(
    fc.property(line, fc.option(tick), fc.option(commit), own, (line, tick, now, own) => {
      const state = lineState(line, tick, now, own)
      const same = tick !== null && tick.kind === line.kind && tick.words === line.words
      expect(state === 'unchecked').toBe(!same)
      if (!same) return
      expect(state === 'stale').toBe(tick.commit_id !== now)
      if (state === 'met') {
        expect(tick.met).toBe(1)
        expect(tick.agent_id !== null && own.has(tick.agent_id)).toBe(false)
      }
      if (state === 'says') expect(own.has(tick.agent_id!)).toBe(true)
    }),
  )
})

test('in any order of changes and looks no agent has a tick for a goal it changed something in', () => {
  const step = fc.record({
    who: fc.constantFrom('birch', 'cedar'),
    act: fc.constantFrom('change' as const, 'look' as const, 'both' as const),
  })
  fc.assert(
    fc.property(fc.array(step, { minLength: 1, maxLength: 7 }), (steps) => {
      const sqlite = team()
      const id = started(sqlite, { added: ['birch', 'cedar'], doneWhen: [see('a')] })
      const { partId: root } = door.beginRound(sqlite, id, { commit: 'c0', services, now: AT })
      const changed = new Set<string>()
      let commits = 0
      let looked: string | null = null
      for (const { who, act } of steps) {
        const given = door.givePart(sqlite, id, { from: root!, to: who, words: 'x' }, AT)
        if (!given.partId) return expect(given.refused).toBe('brake')
        if (act !== 'change') {
          const tick = { lineId: 'a', by: given.partId, met: true, note: null }
          door.tickLine(sqlite, id, { ...tick, commit: goalRow(sqlite, id).commit_id! }, AT)
          looked = who
        }
        const commit = act === 'look' ? null : `c${++commits}`
        door.endPart(sqlite, id, given.partId, { state: 'done', result: null, commit, found: true }, AT) // prettier-ignore
        if (commit) changed.add(who)
        const [line] = view(sqlite, id).lines
        // The files changed after the look: it is grey, whoever looked.
        const want: string = !looked
          ? 'unchecked'
          : act !== 'look'
            ? 'stale'
            : changed.has(looked)
              ? 'says'
              : 'met'
        expect(line!.state).toBe(want)
      }
    }),
    { numRuns: 25 },
  )
})

test('an agent that works alone can only say so', () => {
  const sqlite = team()
  const id = started(sqlite, { added: [], doneWhen: [see('a')] })
  const { partId } = door.beginRound(sqlite, id, { commit: 'c1', services, now: AT })
  door.tickLine(sqlite, id, { lineId: 'a', by: partId, met: true, commit: 'c1', note: 'Seen' }, AT)
  expect(view(sqlite, id).lines).toEqual([
    { ...see('a'), state: 'says', by: 'atlas', round: 1, note: 'Seen' },
  ])
  // A look at files that have changed since tells nothing.
  const late = { lineId: 'a', by: partId, met: true, commit: 'c0', note: null }
  expect(door.tickLine(sqlite, id, late, AT).refused).toBe('over')
})
