import type { WorkflowNodeKind } from '@score/contract'
import type { RefObject } from 'react'
import { Link } from 'react-router'
import { clock } from '../live/resolved.ts'
import { Outline } from '../routes/workflows/EditorParts.tsx'
import { RecipeLayers } from '../routes/workflows/RecipeLayers.tsx'
import { WorkflowPreview } from '../routes/workflows/PreviewRun.tsx'
import { boldRunLink } from './bold-links.ts'
import { PlusIcon } from './BoldIcons.tsx'
import { BoldRecipeInspector } from './BoldRecipeInspector.tsx'
import { RecipeStepRow } from './BoldRecipeText.tsx'
import { RECIPE_STEP_LABEL } from './recipe-model.ts'
import { RecipeSheet } from './RecipeSheet.tsx'
import { useStartCard, WorkflowStart } from './workflows/WorkflowStart.tsx'
import type { BoldRecipeEditorActions } from './use-bold-recipe-editor-actions.ts'
import type { BoldRecipeEditorFocus } from './use-bold-recipe-editor-focus.ts'
import type { BoldRecipeEditorState } from './use-bold-recipe-editor-state.ts'

export function BoldRecipeWorkspace({
  state,
  focus,
  actions,
  aside,
}: {
  state: BoldRecipeEditorState
  focus: BoldRecipeEditorFocus
  actions: BoldRecipeEditorActions
  aside: RefObject<HTMLElement | null>
}) {
  const {
    agents,
    analysis,
    commit,
    graph,
    graphDraft,
    graphNode,
    index,
    moveProblems,
    overlay,
    previewing,
    selectedNodeId,
    selectedRow,
    sel,
    saved,
    selectNode,
    setGraph,
    setPreviewing,
    setSel,
    startOpen,
    viewed,
    viewVersion,
    viewing,
  } = state
  const { recipeLayout, sheet, sheetOpen } = focus
  const startCard = useStartCard(saved.workflowId)
  const openStart = () => setSel({ kind: 'start' })
  const inspector = startOpen ? (
    <WorkflowStart state={state} actions={actions} />
  ) : (
    <BoldRecipeInspector state={state} actions={actions} recipeLayout={recipeLayout} />
  )
  return (
    <div className="bold-rp-body">
      <section
        className={`bold-rp-main${graph ? ' bold-rp-dots-ground' : ''}`}
        aria-label="The workflow"
      >
        {graph ? (
          <div className="bold-rp-graph wf-editor">
            {overlay && previewing === null && !viewing && (
              <p className="wf-live small" role="status">
                <span className="wf-live__dot" aria-hidden="true" />
                Live: run started {clock(overlay.run.createdAt)}{' '}
                <Link to={boldRunLink(overlay.run.briefId)}>Open the run ›</Link>
              </p>
            )}
            {previewing !== null ? (
              <WorkflowPreview
                key="preview"
                draft={previewing}
                agents={agents}
                onStop={() => setPreviewing(null)}
              />
            ) : viewing && !viewed.data ? (
              <p role="status" className="muted">
                Loading version {viewVersion}…
              </p>
            ) : (
              <RecipeLayers
                readOnly={viewing}
                start={{ ...startCard, selected: startOpen, onSelect: openStart }}
                states={viewing ? null : overlay?.nodes}
                edges={viewing ? null : overlay?.edges}
                draft={graphDraft}
                agents={agents}
                issues={index}
                selected={selectedNodeId}
                onSelect={selectNode}
                onInsert={actions.insertStep}
                onDeleteNode={actions.deleteNode}
              />
            )}
          </div>
        ) : (
          <div className="bold-rp-text">
            {analysis.listable ? null : (
              <section
                className="bold-inner bold-recipes-graphnote"
                aria-label="Graph-only workflow"
              >
                <b>This workflow is easier to edit on the canvas.</b>
                <p>
                  {analysis.graphOnlyReasons.join(' ')} The step list can’t show every path
                  faithfully, so it is read-only here.
                </p>
                <button type="button" className="btn sm" onClick={() => setGraph(true)}>
                  Open the canvas
                </button>
              </section>
            )}
            <button
              type="button"
              className={`bold-step bold-rp-startrow${startOpen ? ' sel' : ''}`}
              aria-current={startOpen ? 'true' : undefined}
              onClick={openStart}
            >
              <span className="bold-step-mark" aria-hidden="true">
                ▷
              </span>
              <span className="grow bold-step-copy">
                <b>{startCard.title}</b>
                <span className="small muted">starts · {startCard.pill}</span>
              </span>
            </button>
            <ol className="bold-recipes-list" aria-label="Steps">
              {analysis.rows.map((row) => (
                <RecipeStepRow
                  key={row.node.id}
                  row={row}
                  analysis={analysis}
                  agents={agents}
                  editable={analysis.listable && !viewing}
                  selected={!startOpen && selectedRow?.node.id === row.node.id}
                  moveProblems={moveProblems.get(row.node.id) ?? { up: null, down: null }}
                  onSelect={() => selectNode(row.node.id)}
                  onMove={(direction) => actions.move(row.node.id, direction)}
                  onRemove={() => actions.removeStep(row.node.id)}
                  onTarget={actions.point}
                />
              ))}
            </ol>
            {analysis.listable && !viewing && (
              <div className="row wrap">
                {(['agent', 'gate', 'branch', 'join', 'end'] as WorkflowNodeKind[]).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    className="btn sm ghost"
                    data-add-step={kind}
                    onClick={() => actions.add(kind)}
                  >
                    <PlusIcon />
                    {kind === 'agent' ? 'Agent step' : RECIPE_STEP_LABEL[kind].split(' ·')[0]}
                  </button>
                ))}
              </div>
            )}
            <details className="bold-rp-outline">
              <summary>Outline: where each step leads</summary>
              <Outline
                draft={graphDraft}
                issues={index}
                selected={sel}
                // A connection is changed in the form of the step it leaves.
                onSelect={(picked) =>
                  selectNode(
                    picked?.kind === 'edge'
                      ? (graphDraft.edges.find((edge) => edge.id === picked.id)?.from ?? null)
                      : picked?.kind === 'node'
                        ? picked.id
                        : null,
                  )
                }
              />
            </details>
          </div>
        )}
      </section>

      {(!sheet || sheetOpen) && (
        <aside
          ref={aside}
          className={`bold-rp-aside bold-recipes-inspector wf-editor${sheet ? ' bold-rp-sheet' : ''}`}
          aria-label={startOpen ? 'How it starts' : 'Selected step'}
          tabIndex={sheet ? -1 : undefined}
        >
          {sheet && (
            <div className="bold-rp-sheet-head">
              <span className="bold-rp-sheet-grip" aria-hidden="true" />
              <button
                type="button"
                className="bold-rp-sheet-close"
                aria-label={startOpen ? 'Close' : 'Close step settings'}
                onClick={() => selectNode(null)}
              >
                ×
              </button>
            </div>
          )}
          {sheet && graph && graphNode ? (
            <RecipeSheet
              key={graphNode.id}
              draft={graphDraft}
              node={graphNode}
              step={recipeLayout.stepOf.get(graphNode.id) ?? null}
              agents={agents}
              commit={commit}
              onDelete={() => actions.deleteNode(graphNode.id)}
              readOnly={viewing}
              more={inspector}
            />
          ) : (
            inspector
          )}
        </aside>
      )}
    </div>
  )
}
