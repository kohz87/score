import { expect, test } from 'vitest'
import { orderNodes } from './recipe-analysis.ts'

// EG.8: orderNodes is a stable topological order, checked for every graph on up to 4 nodes (no self-loops, no parallel edges).
type Def = Parameters<typeof orderNodes>[0]
const IDS = ['a', 'b', 'c', 'd']

/** Reference: repeatedly take the lowest stored index among nodes whose predecessors are all placed. */
function reference(n: number, edges: [number, number][]): number[] | null {
  const placed: number[] = []
  while (placed.length < n) {
    const next = Array.from({ length: n }, (_, i) => i).find(
      (i) => !placed.includes(i) && edges.every(([from, to]) => to !== i || placed.includes(from)),
    )
    if (next === undefined) return null
    placed.push(next)
  }
  return placed
}

test('for every graph on 0..4 nodes: a permutation; forward edges and the reference order when acyclic; every node once when cyclic', () => {
  let graphs = 0
  for (let n = 0; n <= 4; n++) {
    const pairs: [number, number][] = []
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j) pairs.push([i, j])
    for (let mask = 0; mask < 1 << pairs.length; mask++) {
      const edges = pairs.filter((_, bit) => mask & (1 << bit))
      const definition = {
        nodes: IDS.slice(0, n).map((id) => ({ id })),
        edges: edges.map(([from, to]) => ({ from: IDS[from], to: IDS[to] })),
      } as unknown as Def
      const order = orderNodes(definition).map((node) => node.id)
      const label = `n=${n} edges=${edges.map((e) => e.join('>')).join(',')}`
      expect([...order].sort(), label).toEqual(IDS.slice(0, n))
      const expected = reference(n, edges)
      if (expected) {
        expect(order, label).toEqual(expected.map((i) => IDS[i]))
        for (const [from, to] of edges)
          expect(order.indexOf(IDS[from]!), label).toBeLessThan(order.indexOf(IDS[to]!))
      }
      graphs++
    }
  }
  expect(graphs).toBe(1 + 1 + 4 + 64 + 4096)
})

test('edges that name a missing node are ignored, and the input is not modified', () => {
  const definition = {
    nodes: [{ id: 'a' }, { id: 'b' }],
    edges: [
      { from: 'a', to: 'zzz' },
      { from: 'zzz', to: 'b' },
    ],
  } as unknown as Def
  const before = JSON.stringify(definition)
  expect(orderNodes(definition).map((node) => node.id)).toEqual(['a', 'b'])
  expect(JSON.stringify(definition)).toBe(before)
})
