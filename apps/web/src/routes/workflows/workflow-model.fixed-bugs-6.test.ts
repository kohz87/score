import fc from 'fast-check'
import { expect, test } from 'vitest'
import { insertStepOnEdge, removeNodeJoining, type Draft } from './workflow-model.ts'

// Fixed bug (72e8ceba): deleting a middle step left a hole in the recipe; now the step before joins the step after.

const start = (): Draft => ({
  name: 'x',
  inputs: [],
  nodes: [
    {
      id: 'a',
      kind: 'agent',
      label: 'A',
      agentId: 'builder',
      instruction: '',
      retries: 0,
      onFailure: 'fail_run',
    },
    { id: 'z', kind: 'gate', label: 'Z', question: '', onReject: 'stop_run' },
  ],
  edges: [{ id: 'e1', from: 'a', port: 'ok', to: 'z' }],
})

/** A line a → … → z of `middle` agent steps, each inserted on a random existing connection. */
function chain(picks: number[]): Draft {
  let draft = start()
  for (const pick of picks) {
    const edge = draft.edges[pick % draft.edges.length]!
    const made = insertStepOnEdge(draft, edge.id, 'agent', 'builder', 'builder')
    if ('error' in made) throw new Error(made.error)
    draft = made.draft
  }
  return draft
}

const reachable = (draft: Draft, from: string): Set<string> => {
  const seen = new Set([from])
  for (let grew = true; grew;) {
    grew = false
    for (const edge of draft.edges)
      if (seen.has(edge.from) && !seen.has(edge.to)) {
        seen.add(edge.to)
        grew = true
      }
  }
  return seen
}

test('deleting any middle step of a line keeps every other step reachable from the first', () => {
  fc.assert(
    fc.property(
      fc.array(fc.nat(10), { minLength: 1, maxLength: 8 }),
      fc.nat(100),
      (picks, which) => {
        const draft = chain(picks)
        const middle = draft.nodes.filter((node) => node.id !== 'a' && node.id !== 'z')
        const victim = middle[which % middle.length]!
        const { draft: after, note } = removeNodeJoining(draft, victim.id)
        expect(after.nodes.map((node) => node.id)).not.toContain(victim.id)
        expect(after.edges.some((edge) => edge.from === victim.id || edge.to === victim.id)).toBe(
          false,
        )
        expect(reachable(after, 'a').size).toBe(after.nodes.length)
        expect(note).toMatch(/^Joined /)
        // One step fewer, one connection fewer: the line stays a line.
        expect(after.edges).toHaveLength(draft.edges.length - 1)
      },
    ),
    { numRuns: 60 },
  )
})
