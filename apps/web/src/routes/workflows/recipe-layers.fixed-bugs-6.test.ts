import fc from 'fast-check'
import { expect, test } from 'vitest'
import { layoutRecipe } from './recipe-layers.ts'
import type { Draft } from './workflow-model.ts'

// Fixed bug (72e8ceba): a step nothing connects to was drawn as a first step running "at the same time"; such steps
// belong in a 'Not connected' group, and every step is drawn exactly once.

const agent = (id: string) =>
  ({
    id,
    kind: 'agent',
    label: id,
    agentId: 'builder',
    instruction: '',
    retries: 0,
    onFailure: 'fail_run',
  }) as const

// Steps n0..nK; edges only run forward (lower index to higher), so there are no loops.
const draftArb = fc.integer({ min: 1, max: 8 }).chain((count) =>
  fc
    .array(fc.tuple(fc.nat(count - 1), fc.nat(count - 1)), { maxLength: 10 })
    .map((pairs): Draft => {
      const edges = pairs
        .filter(([a, b]) => a < b)
        .map(([a, b], i) => ({ id: `e${i}`, from: `n${a}`, port: 'ok', to: `n${b}` }))
      return {
        name: 'x',
        inputs: [],
        nodes: Array.from({ length: count }, (_, i) => agent(`n${i}`)),
        edges,
      }
    }),
)

test('every step is drawn once; an unconnected step is an orphan and never in a layer, unless nothing is connected', () => {
  fc.assert(
    fc.property(draftArb, (draft) => {
      const layout = layoutRecipe(draft)
      const inLayers = layout.layers.flatMap((layer) => layer.nodes.map((entry) => entry.node.id))
      const orphans = layout.orphans.map((entry) => entry.node.id)
      expect([...inLayers, ...orphans].sort()).toEqual(draft.nodes.map((node) => node.id).sort())
      const linked = new Set(draft.edges.flatMap((edge) => [edge.from, edge.to]))
      if (linked.size > 0) {
        for (const id of orphans) expect(linked.has(id)).toBe(false)
        for (const node of draft.nodes) if (!linked.has(node.id)) expect(orphans).toContain(node.id)
      } else {
        expect(inLayers).toEqual(['n0'])
      }
    }),
    { numRuns: 80 },
  )
})
