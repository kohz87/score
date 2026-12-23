import type { WorkflowDefinition, WorkflowEdge, WorkflowNode } from '@score/contract'

// Three workflows whose runs end differently (RT.R4-10): one waits for the person, one is done, one failed.

const step = (id: string, label: string, agentId: string, instruction: string): WorkflowNode => ({
  ...{ id, kind: 'agent', label, agentId, instruction },
  ...{ retries: 0, onFailure: 'fail_run' },
})
const END: WorkflowNode = { id: 'done', kind: 'end', label: 'Done' }
/** One after the other, in the order of the nodes. */
const chain = (nodes: WorkflowNode[]): WorkflowEdge[] =>
  nodes
    .slice(1)
    .map((node, i) => ({ id: `e${i + 1}`, from: nodes[i]!.id, port: 'ok', to: node.id }))

const flow = (name: string, description: string, nodes: WorkflowNode[]): WorkflowDefinition => ({
  ...{ name, description, inputs: [] },
  nodes: [...nodes, END],
  edges: chain([...nodes, END]),
})

export const SAMPLE_WORKFLOWS: readonly WorkflowDefinition[] = [
  flow('Release notes', 'Collects what changed, writes it down and asks before it goes out.', [
    step('collect', 'Collect the changes', 'lead', 'List what changed since the last release.'),
    step('write', 'Write the notes', 'designer', 'Write the notes from {{nodes.collect.output}}'),
    {
      ...{ id: 'ask', kind: 'gate', label: 'Ready to publish?' },
      ...{ question: 'Shall these notes go out?', onReject: 'stop_run' },
    },
    step('publish', 'Publish', 'builder', 'Put the notes on the site.'),
  ]),
  flow('Weekly link check', 'Opens every link in the notes and lists the broken ones.', [
    step('check', 'Open the links', 'reviewer', 'Open every link in the notes.'),
    step('report', 'Write the list', 'lead', 'List the broken ones of {{nodes.check.output}}'),
  ]),
  flow('Nightly export', 'Makes the large export and checks that it opens.', [
    // `[fake:fail]`: the made-up model ends this step as failed.
    step('export', 'Make the export', 'builder', 'Export last month as CSV. [fake:fail]'),
    step('open', 'Open it', 'reviewer', 'Check the rows of {{nodes.export.output}}'),
  ]),
]
