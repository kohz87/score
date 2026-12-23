import {
  WORKFLOW_LIMITS,
  type AgentSummary,
  type WorkflowNode,
  type WorkflowNodeKind,
} from '@score/contract'
import { useId } from 'react'
import { Connections } from './Connections.tsx'
import { NodeAgentSettings } from './NodeAgentSettings.tsx'
import { NodeBranchSettings } from './NodeBranchSettings.tsx'
import { NodeGateSettings } from './NodeGateSettings.tsx'
import { IdField, IssueLines } from './NodeInspectorFields.tsx'
import type { Commit, Patch } from './node-inspector-types.ts'
import { KIND_HELP, KIND_LABEL, updateNode, type Draft } from './workflow-model.ts'
import { firstAgentId } from './workflow-example.ts'
import { changeKind } from './workflow-kind.ts'
import type { EditorIssue } from './workflow-validation.ts'

const TYPES: [WorkflowNodeKind, string][] = [
  ['agent', 'An agent does work'],
  ['gate', 'You approve'],
  ['branch', 'Choose a path'],
  ['join', 'Wait for every path'],
  ['end', 'The run ends'],
]

// The inspector of the node selected in the editor: its settings, its connections (the keyboard and screen reader way
// to connect, next to dragging on the canvas) and the validation problems that concern it.

export function NodeInspector({
  step,
  draft,
  node,
  agents,
  issues,
  commit,
  onDelete,
  announce,
}: {
  /** The number on its card; an end has none. */
  step: number | null
  draft: Draft
  node: WorkflowNode
  agents: AgentSummary[]
  issues: EditorIssue[]
  commit: Commit
  onDelete: () => void
  announce: (message: string) => void
}) {
  const typeId = useId()
  const patch: Patch = (change, coalesce) => commit(updateNode(draft, node.id, change), coalesce)
  const issueFor = (field: string) => issues.some((issue) => issue.field === field)

  return (
    <div className="wf-inspector" data-node-id={node.id}>
      <header>
        <h3>
          {step === null ? KIND_LABEL[node.kind] : `Step ${step}`}
          <span className="wf-visually-hidden">: {node.label || node.id}</span>
        </h3>
        <button
          type="button"
          className="wf-remove"
          aria-label={`Remove ${node.label || 'this step'}`}
          onClick={onDelete}
        >
          Remove
        </button>
      </header>

      <IssueLines issues={issues} />

      <label className="orch-field">
        <span>Title</span>
        <input
          value={node.label}
          maxLength={WORKFLOW_LIMITS.labelChars}
          aria-invalid={issueFor('label') || node.label === '' ? true : undefined}
          onChange={(event) => patch({ label: event.target.value }, `label:${node.id}`)}
        />
      </label>
      <div className="orch-field">
        <label htmlFor={typeId}>
          <span>Type</span>
        </label>
        <select
          id={typeId}
          value={node.kind}
          onChange={(event) =>
            commit(
              changeKind(
                draft,
                node.id,
                event.target.value as WorkflowNodeKind,
                firstAgentId(agents),
              ),
            )
          }
        >
          {TYPES.map(([kind, words]) => (
            <option key={kind} value={kind}>
              {words}
            </option>
          ))}
        </select>
        {node.kind !== 'agent' && <small className="orch-muted">{KIND_HELP[node.kind]}</small>}
      </div>

      {node.kind === 'agent' && (
        <NodeAgentSettings
          draft={draft}
          node={node}
          agents={agents}
          commit={commit}
          patch={patch}
          issueFor={issueFor}
        />
      )}

      {node.kind === 'gate' && (
        <NodeGateSettings draft={draft} node={node} patch={patch} issueFor={issueFor} />
      )}

      {node.kind === 'branch' && (
        <NodeBranchSettings draft={draft} node={node} commit={commit} patch={patch} />
      )}

      <Connections draft={draft} node={node} commit={commit} announce={announce} />
      <IdField key={node.id} draft={draft} node={node} commit={commit} />
    </div>
  )
}
