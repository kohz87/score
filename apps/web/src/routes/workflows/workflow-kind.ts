import type { WorkflowNode, WorkflowNodeKind } from '@score/contract'
import { blankNode, forwardPort } from './workflow-nodes.ts'
import { portsOf, type Draft } from './workflow-model-types.ts'

/**
 * Makes a step another kind (the form's "Type"). It keeps its id, its title and what it says (an instruction becomes the
 * question and back), the connections into it, and its way on. A way out the new kind doesn't have goes with the old kind.
 */
export function changeKind(draft: Draft, id: string, kind: WorkflowNodeKind, agentId = ''): Draft {
  const node = draft.nodes.find((item) => item.id === id)
  if (!node || node.kind === kind) return draft
  const blank = blankNode(draft, kind, agentId)
  const said = node.kind === 'agent' ? node.instruction : node.kind === 'gate' ? node.question : ''
  const next: WorkflowNode = { ...blank, id, label: node.label || blank.label }
  if (next.kind === 'agent') next.instruction = said
  if (next.kind === 'gate') next.question = said

  const out = draft.edges.filter((edge) => edge.from === id)
  // A branch goes on by its first connected path; a new branch goes on by "otherwise", which it always needs.
  const from = [forwardPort(node), 'default'].find((port) => out.some((edge) => edge.port === port))
  const to = kind === 'branch' ? 'default' : forwardPort(next)
  const ports = new Set(portsOf(next).map((port) => port.id))
  const taken = new Set<string>()
  return {
    ...draft,
    nodes: draft.nodes.map((item) => (item.id === id ? next : item)),
    edges: draft.edges.flatMap((edge) => {
      if (edge.from !== id) return [edge]
      const port = edge.port === from ? to : undefined
      if (port === undefined || !ports.has(port) || taken.has(edge.to)) return []
      taken.add(edge.to)
      return [{ ...edge, port }]
    }),
  }
}
