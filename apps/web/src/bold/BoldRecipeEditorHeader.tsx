import type { RefObject } from 'react'
import { Link } from 'react-router'
import { timeAgo } from '../routes/knowledge/knowledge-paths.ts'
import { statusLabel } from '../routes/orchestrations/orch-model.ts'
import { boldRunLink, boldStartJobLink } from './bold-links.ts'
import { BoldRecipeEditorMenu } from './BoldRecipeEditorMenu.tsx'
import type { BoldRecipeEditorActions } from './use-bold-recipe-editor-actions.ts'
import type { BoldRecipeEditorState } from './use-bold-recipe-editor-state.ts'
import { BackToWorkflows } from './workflows/BackToWorkflows.tsx'

/** Why the saved workflow can't start from here now, or null. A run always uses a saved version. */
function noRunReason(state: BoldRecipeEditorState): string | null {
  if (state.saved.workflowId === null) return 'Save the workflow first: a run uses a saved version'
  if (state.recipe?.archivedAt) return 'Archived: unarchive it to run it'
  if (state.viewing) return 'Go back to the draft first: this is an older version'
  if (state.dirty) return 'Save first: a run uses a saved version'
  return null
}

/** The chosen workflow's line (prototype `.wfmain`): its name, what it does and how it last went; how to show it; run it. */
export function BoldRecipeEditorHeader({
  state,
  actions,
  moreButton,
}: {
  state: BoldRecipeEditorState
  actions: BoldRecipeEditorActions
  moreButton: RefObject<HTMLButtonElement | null>
}) {
  const {
    canSave,
    checkFailed,
    checking,
    commit,
    dirty,
    draft,
    graph,
    loadedFrom,
    nameId,
    navigate,
    problems,
    recipe,
    runs,
    save,
    saved,
    setGraph,
    viewing,
  } = state
  const isNew = saved.workflowId === null
  const noRun = noRunReason(state)
  const last = runs[0]
  return (
    <>
      <div className="bold-rp-head">
        <BackToWorkflows />
        <div className="bold-rp-titles">
          <label className="wf-visually-hidden" htmlFor={nameId}>
            Workflow name
          </label>
          <input
            id={nameId}
            className="bold-rp-name"
            value={draft.name}
            maxLength={120}
            aria-invalid={draft.name.trim() === '' || undefined}
            disabled={viewing}
            onChange={(event) => commit({ ...draft, name: event.target.value }, 'name')}
          />
          <p className="bold-rp-meta">
            {draft.description && <span>{draft.description}</span>}
            {!isNew && (
              <span>
                {runs.length === 0
                  ? 'not run yet'
                  : `${runs.length} ${runs.length === 1 ? 'run' : 'runs'}`}
              </span>
            )}
            {last && (
              <Link to={boldRunLink(last.briefId)}>
                last: {statusLabel[last.status]} · {timeAgo(last.createdAt)}
              </Link>
            )}
            <span>
              {isNew ? 'New workflow' : `version ${saved.version}`}
              {loadedFrom !== null ? ` · editing version ${loadedFrom}` : ''}
              {dirty || isNew ? ' · unsaved changes' : ''}
            </span>
          </p>
        </div>
        <div className="bold-rp-tools">
          <div className="seg" role="tablist" aria-label="How to show the workflow">
            {[true, false].map((canvas) => (
              <button
                key={String(canvas)}
                type="button"
                role="tab"
                aria-selected={graph === canvas}
                className={graph === canvas ? 'on' : undefined}
                onClick={() => setGraph(canvas)}
              >
                {canvas ? 'Canvas' : 'List'}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn ghost"
            disabled={noRun !== null}
            title={noRun ?? undefined}
            aria-describedby={noRun ? 'bold-rp-norun' : undefined}
            onClick={() => void navigate(boldStartJobLink(saved.workflowId!))}
          >
            <span aria-hidden="true">▶</span> Run now
          </button>
          {noRun && (
            <span id="bold-rp-norun" className="wf-visually-hidden">
              {noRun}
            </span>
          )}
          {(isNew || dirty || save.isPending || problems.length > 0) && (
            <button
              type="button"
              className="btn primary"
              disabled={!canSave}
              aria-label={save.isPending ? 'Saving…' : `Save as version ${saved.version + 1}`}
              title={
                problems.length > 0
                  ? 'Fix the problems first'
                  : checkFailed
                    ? "Score couldn't check this workflow. Try again before saving."
                    : checking
                      ? 'Score is still checking the workflow'
                      : undefined
              }
              onClick={actions.onSave}
            >
              {save.isPending ? 'Saving…' : 'Save'}
            </button>
          )}
          <BoldRecipeEditorMenu state={state} actions={actions} moreButton={moreButton} />
        </div>
      </div>
      {recipe?.archivedAt && (
        <p className="bold-rp-strip" role="status">
          Archived: this workflow is hidden from the list and not offered in Start a job. Its past
          runs still open.{' '}
          <button type="button" className="link" onClick={actions.toggleArchive}>
            Unarchive
          </button>
        </p>
      )}
    </>
  )
}
