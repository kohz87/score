import type { WorkflowNode, WorkflowNodeKind } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { layoutRecipe } from './recipe-layers.ts'
import { changeKind } from './workflow-kind.ts'
import { blankNode } from './workflow-nodes.ts'
import { portsOf, type Draft } from './workflow-model-types.ts'

const KINDS: WorkflowNodeKind[] = ['agent', 'gate', 'branch', 'join', 'end']

/** Any small graph whose connections leave real ports. */
const drafts = fc
  .record({
    kinds: fc.array(fc.constantFrom(...KINDS), { minLength: 1, maxLength: 7 }),
    links: fc.array(fc.tuple(fc.nat(), fc.nat(), fc.nat()), { maxLength: 14 }),
    pick: fc.nat(),
    to: fc.constantFrom(...KINDS),
  })
  .map(({ kinds, links, pick, to }) => {
    let draft: Draft = { name: 'x', inputs: [], nodes: [], edges: [] }
    for (const kind of kinds)
      draft = { ...draft, nodes: [...draft.nodes, blankNode(draft, kind, 'builder')] }
    links.forEach(([a, b, p], index) => {
      const from = draft.nodes[a % draft.nodes.length]!
      const target = draft.nodes[b % draft.nodes.length]!
      const ports = portsOf(from)
      const port = ports[p % Math.max(1, ports.length)]?.id
      const same = draft.edges.some(
        (edge) => edge.from === from.id && edge.port === port && edge.to === target.id,
      )
      if (port && !same)
        draft = {
          ...draft,
          edges: [...draft.edges, { id: `e${index}`, from: from.id, port, to: target.id }],
        }
    })
    return { draft, id: draft.nodes[pick % draft.nodes.length]!.id, to }
  })

test('a step made another kind keeps its id and place, and no connection leaves a way out it does not have', () => {
  fc.assert(
    fc.property(drafts, ({ draft, id, to }) => {
      const next = changeKind(draft, id, to, 'builder')
      expect(next.nodes.map((node) => node.id)).toEqual(draft.nodes.map((node) => node.id))
      const node = next.nodes.find((item) => item.id === id)!
      expect(node.kind).toBe(to)
      const byId = new Map<string, WorkflowNode>(next.nodes.map((item) => [item.id, item]))
      const seen = new Set<string>()
      for (const edge of next.edges) {
        expect(portsOf(byId.get(edge.from)!).map((port) => port.id)).toContain(edge.port)
        const key = `${edge.from} ${edge.port} ${edge.to}`
        expect(seen.has(key)).toBe(false)
        seen.add(key)
      }
      // Everything that is not a way out of this step stays as it was.
      expect(next.edges.filter((edge) => edge.from !== id)).toEqual(
        draft.edges.filter((edge) => edge.from !== id),
      )
      expect(() => layoutRecipe(next)).not.toThrow()
    }),
  )
})

test('what it says and its way on come along, and back again', () => {
  const step: WorkflowNode = {
    id: 'a',
    kind: 'agent',
    label: 'Check',
    agentId: 'builder',
    instruction: 'Look at it',
    retries: 1,
    onFailure: 'route',
  }
  const draft: Draft = {
    name: 'x',
    inputs: [],
    nodes: [step, { id: 'z', kind: 'end', label: 'Done' }],
    edges: [
      { id: 'e1', from: 'a', port: 'ok', to: 'z' },
      { id: 'e2', from: 'a', port: 'failed', to: 'z' },
    ],
  }
  const gate = changeKind(draft, 'a', 'gate')
  expect(gate.nodes[0]).toMatchObject({ kind: 'gate', label: 'Check', question: 'Look at it' })
  expect(gate.edges).toEqual([{ id: 'e1', from: 'a', port: 'ok', to: 'z' }])
  expect(changeKind(gate, 'a', 'agent', 'lead').nodes[0]).toMatchObject({
    agentId: 'lead',
    instruction: 'Look at it',
  })
  // A branch goes on by "otherwise", the path it always needs, and gives it back.
  const branch = changeKind(draft, 'a', 'branch')
  expect(branch.edges).toEqual([{ id: 'e1', from: 'a', port: 'default', to: 'z' }])
  expect(changeKind(branch, 'a', 'join').edges).toEqual([
    { id: 'e1', from: 'a', port: 'ok', to: 'z' },
  ])
  expect(changeKind(draft, 'a', 'end').edges).toEqual([])
  expect(changeKind(draft, 'a', 'agent')).toBe(draft)
})
