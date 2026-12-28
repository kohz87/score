import fc from 'fast-check'
import { expect, test } from 'vitest'
import * as door from '../../src/domain/goals/door.ts'
import { emptyOrders } from '../../src/domain/goals/acts.ts'
import { goalAgents, onTheList } from '../../src/domain/goals/orders.ts'
import { goalRow, partsOfRound } from '../../src/domain/goals/store.ts'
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
        // Only what came back with nothing counts; one that is still open says nothing yet.
        expect(vain.get(pair) ?? 0).toBeLessThan(door.CIRCLE)
        if (then === 'stays') open.push({ id: said.partId, agent: to })
        else {
          const end = { state: 'done' as const, result: null, commit: null, found: then === 'news' }
          door.endPart(sqlite, id, said.partId, end, AT)
          if (then === 'news') vain.clear()
          else vain.set(pair, (vain.get(pair) ?? 0) + 1)
        }
      }
    }),
    { numRuns: 40 },
  )
})

test('one agent gives four forms at once; only what came back with nothing counts for the brake', () => {
  const sqlite = team()
  const id = started(sqlite, { end: { kind: 'me' } })
  const { partId: root } = door.beginRound(sqlite, id, { commit: 'c', services, now: AT })
  const give = () => door.givePart(sqlite, id, { from: root!, to: 'birch', words: 'A form' }, AT)
  const forms = [give(), give(), give(), give()]
  expect(forms.map(({ refused }) => refused)).toEqual([null, null, null, null])
  const end = (state: 'done' | 'failed' | 'stopped', commit: string | null, part = forms.pop()!) =>
    door.endPart(sqlite, id, part.partId!, { state, result: null, commit, found: false }, AT)
  end('done', null)
  end('failed', null)
  // It wasn't allowed to finish: that is no answer.
  end('stopped', null)
  expect(give().refused).toBeNull()
  end('done', null)
  expect(give().refused).toBe('brake')
  expect(view(sqlite, id).paused?.note).toBe('atlas asked birch 3 times with nothing new.')
})

test('a part goes four deep, twenty are open at once, and a sub-agent gives nothing itself', () => {
  const sqlite = team()
  const id = started(sqlite)
  const { partId: root } = door.beginRound(sqlite, id, { commit: 'c', services, now: AT })
  const give = (from: string, to: string) => door.givePart(sqlite, id, { from, to, words: 'x' }, AT)
  let last = root!
  for (const to of ['birch', 'atlas', 'birch', 'atlas']) last = give(last, to).partId!
  expect(view(sqlite, id).parts).toHaveLength(1 + door.MAX_DEPTH)
  expect(give(last, 'birch').refused).toBe('too_deep')
  expect(door.noteOwnPart(sqlite, id, { of: last, id: 'own-deep', words: 'x' }, AT)).toEqual([])

  door.noteOwnPart(sqlite, id, { of: root!, id: 'own-1', words: 'x' }, AT)
  expect(() => give('own-1', 'birch')).toThrow('speaks through its agent')
  for (let open = 6; open < door.MAX_OPEN_PARTS; open++) expect(give(root!, 'birch').refused).toBeNull() // prettier-ignore
  expect(give(root!, 'birch').refused).toBe('too_many')
  expect(view(sqlite, id).state).toBe('running')
  // A place is free again once a part has come back.
  const end = { state: 'done' as const, result: null, commit: null, found: false }
  door.endPart(sqlite, id, last, end, AT)
  expect(give(root!, 'birch').refused).toBeNull()

  expect(() => door.endRound(sqlite, id, AT)).toThrow('still works or waits')
  for (const part of view(sqlite, id).parts)
    if (part.state !== 'done') door.endPart(sqlite, id, part.id, end, AT)
  door.endRound(sqlite, id, AT)
  expect(door.beginRound(sqlite, id, { commit: 'c', services, now: AT }).partId).not.toBeNull()
})

test('what the runner has to find again after a restart stays with the goal and its parts', () => {
  const sqlite = team()
  const id = started(sqlite)
  const { partId } = door.beginRound(sqlite, id, { commit: 'c', services, now: AT })
  expect([1, 2].map(() => door.countAgain(sqlite, partId!, 'restarts'))).toEqual([1, 2])
  expect(door.countAgain(sqlite, partId!, 'clashes')).toBe(1)
  expect(() => door.countAgain(sqlite, 'nobody', 'clashes')).toThrow('no such part')
  door.setGoalCopy(sqlite, id, { branch: 'goal/tidy', copy: 'copy-1' }, AT)
  expect(goalRow(sqlite, id)).toMatchObject({ branch: 'goal/tidy', work_copy: 'copy-1' })
  expect(partsOfRound(sqlite, id, 1)[0]).toMatchObject({ restarts: 2, clashes: 1 })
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
