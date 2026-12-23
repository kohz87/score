import type { RefObject } from 'react'
import type { BoldRecipeEditorActions } from './use-bold-recipe-editor-actions.ts'
import type { BoldRecipeEditorState } from './use-bold-recipe-editor-state.ts'

// What a workflow can do besides run and save: its history, a preview, export, copies, versions, archive and delete.

export function BoldRecipeEditorMenu({
  state,
  actions,
  moreButton,
}: {
  state: BoldRecipeEditorState
  actions: BoldRecipeEditorActions
  moreButton: RefObject<HTMLButtonElement | null>
}) {
  const {
    archive,
    dirty,
    draft,
    history,
    moreOpen,
    previewBlocked,
    previewing,
    recipe,
    remove,
    save,
    saved,
    setDeletingRuns,
    setExporting,
    setGraph,
    setMoreOpen,
    setPreviewing,
    setSel,
    setViewVersion,
    versions,
    viewVersion,
    viewing,
  } = state
  return (
    <span className="bold-rp-more">
      <button
        type="button"
        className="bold-rp-dots"
        ref={moreButton}
        aria-label="More"
        aria-haspopup="true"
        aria-expanded={moreOpen}
        onClick={() => setMoreOpen((value) => !value)}
      >
        ⋯
      </button>
      {moreOpen && (
        <div className="bold-rp-morepanel" role="group" aria-label="More">
          <div className="bold-rp-morerow">
            <button
              type="button"
              className="btn sm"
              disabled={!history.canUndo || viewing || previewing !== null}
              onClick={history.undo}
            >
              Undo
            </button>
            <button
              type="button"
              className="btn sm"
              disabled={!history.canRedo || viewing || previewing !== null}
              onClick={history.redo}
            >
              Redo
            </button>
          </div>
          <button
            type="button"
            className="btn sm"
            aria-label="Preview, nothing runs"
            disabled={previewing !== null || previewBlocked !== null || viewing}
            aria-describedby={previewBlocked ? 'bold-rp-preview-why' : undefined}
            title={previewBlocked ?? 'Play the workflow through without running anything'}
            onClick={() => {
              setPreviewing(draft)
              setGraph(true)
              setSel(null)
              setMoreOpen(false)
            }}
          >
            Preview
          </button>
          {previewBlocked && (
            <span id="bold-rp-preview-why" className="wf-visually-hidden">
              {previewBlocked}
            </span>
          )}
          <button
            type="button"
            className="btn sm"
            disabled={!saved.workflowId || dirty}
            title={
              !saved.workflowId
                ? 'Save the workflow first: the export is a saved version.'
                : dirty
                  ? 'Save first: the export is a saved version.'
                  : undefined
            }
            onClick={() => {
              setMoreOpen(false)
              setExporting(true)
            }}
          >
            Export
          </button>
          <button
            type="button"
            className="btn sm"
            disabled={!saved.workflowId || dirty || save.isPending}
            title={dirty ? 'Save first: a copy is made from the saved version.' : undefined}
            onClick={actions.duplicate}
          >
            Duplicate
          </button>
          {versions.length > 0 && (
            <label className="bold-lab">
              View a saved version (read-only)
              <select
                className="bold-field"
                value={viewVersion ?? ''}
                onChange={(event) => {
                  const value = Number(event.target.value)
                  setViewVersion(value || null)
                  setGraph(true)
                  setSel(null)
                  setPreviewing(null)
                  setMoreOpen(false)
                }}
              >
                <option value="">Choose a version…</option>
                {[...versions].reverse().map((version) => (
                  <option key={version.version} value={version.version}>
                    Version {version.version}
                    {version.used ? ' (used by runs)' : ''}, {version.nodes} steps
                  </option>
                ))}
              </select>
            </label>
          )}
          {saved.workflowId && (
            <button
              type="button"
              className="btn sm"
              disabled={archive.isPending}
              onClick={actions.toggleArchive}
            >
              {recipe?.archivedAt ? 'Unarchive' : 'Archive'}
            </button>
          )}
          {saved.workflowId && !recipe?.used && (
            <button
              type="button"
              className="btn sm bold-danger"
              disabled={remove.isPending}
              onClick={actions.removeRecipe}
            >
              {remove.isPending ? 'Deleting…' : 'Delete workflow'}
            </button>
          )}
          {saved.workflowId && recipe?.used && (
            <button
              type="button"
              className="btn sm bold-danger"
              onClick={() => {
                setMoreOpen(false)
                setDeletingRuns(true)
              }}
            >
              Delete with runs…
            </button>
          )}
        </div>
      )}
    </span>
  )
}
