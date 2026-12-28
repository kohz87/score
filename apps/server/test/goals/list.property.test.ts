import fc from 'fast-check'
import { expect, test } from 'vitest'
import * as door from '../../src/domain/goals/door.ts'
import { emptyOrders } from '../../src/domain/goals/acts.ts'
import { goalAgents, onTheList } from '../../src/domain/goals/orders.ts'
import { goalRow } from '../../src/domain/goals/store.ts'
import { AT, change, services, started, team, view } from './helpers.ts'

// Decision 240: only agents on the list work on a goal, and no circle goes on for ever (LW-b, LW-d).

const ids = ['atlas', 'birch', 'cedar']

test('the list is who starts, who is named with @ and who was added, and nobody else', () => {
  const known = goalAgents(team())
  expect(known.map(({ agentId, label }) => [agentId, label])).toEqual([
    ...[['atlas', 'Codex'], ['birch', 'Claude Code'], ['cedar', 'Score']], // prettier-ignore
  ])
  const some = fc.uniqueArray(fc.constantFrom(...ids))
  fc.assert(
    fc.property(
      fc.constantFrom(...ids),
      some,
      some,
      fc.boolean(),
      (starts, named, added, capital) => {
        const says = named.map((id) => `Ask @${capital ? id[0]!.toUpperCase() + id.slice(1) : id}, please.`) // prettier-ignore
        const orders = {
          ...emptyOrders([...says, 'Write to me@birch.example'].join(' '), starts),
          added,
        }
        const { agents, unknown } = onTheList(orders, known)
        const list = agents.map(({ agentId }) => agentId)
        expect(list[0]).toBe(starts)
        expect([...list].sort()).toEqual([...new Set([starts, ...named, ...added])].sort())
        expect(unknown).toEqual([])
      },
    ),
  )
  // A removed agent is no agent of the list any more.
  const { agents, unknown } = onTheList(
    { ...emptyOrders('Ask @gone', 'atlas'), added: ['gone'] },
    known,
  )
  expect([agents.length, unknown]).toEqual([1, ['gone']])
})

test('whatever agents ask for: only the list, no circle, no more than the places and the depth', () => {
  const ask = fc.record({
    ...{ from: fc.nat(30), to: fc.constantFrom(...ids, 'gone', 'nobody') },
    then: fc.constantFrom('stays' as const, 'vain' as const, 'news' as const),
  })
  fc.assert(
    fc.property(fc.array(ask, { maxLength: 60 }), (asks) => {
      const sqlite = team()
      const id = started(sqlite, { end: { kind: 'me' } })
      const open = [{ id: door.beginRound(sqlite, id, { commit: 'c', services, now: AT }).partId!, agent: 'atlas' }] // prettier-ignore
      const vain = new Map<string, number>()
      for (const { from, to, then } of asks) {
        const giver = open[from % open.length]!
        const said = door.givePart(sqlite, id, { from: giver.id, to, words: 'x' }, AT)
        const { state, parts } = view(sqlite, id)
        expect(parts.filter((part) => ['waits', 'working'].includes(part.state)).length).toBeLessThanOrEqual(door.MAX_OPEN_PARTS) // prettier-ignore
        const pair = `${giver.agent}>${to}`
        if (said.refused === 'brake') {
          expect(vain.get(pair)).toBe(door.CIRCLE)
          expect(state).toBe('paused')
          return
        }
        if (!['atlas', 'birch'].includes(to)) expect(said.refused).toBe('not_listed')
        else if (to === giver.agent) expect(said.refused).toBe('own_work')
        if (!said.partId) continue
        vain.set(pair, (vain.get(pair) ?? 0) + 1)
        expect(vain.get(pair)).toBeLessThanOrEqual(door.CIRCLE)
        if (then === 'stays') open.push({ id: said.partId, agent: to })
        else {
          const end = { state: 'done' as const, result: null, commit: null, found: then === 'news' }
          door.endPart(sqlite, id, said.partId, end, AT)
          if (then === 'news') vain.clear()
        }
      }
    }),
    { numRuns: 40 },
  )
})

test('rounds that bring nothing pause, also without another end; "Go on" lets it try again', () => {
  const sqlite = team()
  const id = started(sqlite, { end: { kind: 'me' } })
  const round = () => door.beginRound(sqlite, id, { commit: 'c', services, now: AT })
  for (let n = 0; n < door.CIRCLE; n++) {
    const end = { state: 'done' as const, result: null, commit: null, found: false }
    door.endPart(sqlite, id, round().partId!, end, AT)
    door.endRound(sqlite, id, AT)
  }
  expect(round().refused).toBe('brake')
  expect(view(sqlite, id).paused).toEqual({ reason: 'brake', note: '3 rounds with nothing new.', at: AT }) // prettier-ignore
  expect(goalRow(sqlite, id).round).toBe(3)
})

test('a card that can’t be worked by any more pauses and says why', () => {
  const sqlite = team()
  const id = started(sqlite)
  sqlite.prepare("UPDATE coding_agents SET removed_at = ? WHERE id = 'birch'").run(AT)
  expect(door.beginRound(sqlite, id, { commit: 'c', services, now: AT }).refused).toBe('not_ready')
  expect(view(sqlite, id).paused?.note).toBe('One of the agents is gone. Take it off the list.')
  change(sqlite, id, { added: [] })
  expect(view(sqlite, id).agents.map(({ agentId }) => agentId)).toEqual(['atlas'])
})
