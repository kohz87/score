import { useRef } from 'react'
import { ExportDialog } from '../routes/workflows/ExportDialog.tsx'
import type { BoldRecipeEditorProps } from './bold-recipe-editor-model.ts'
import { BoldRecipeEditorHeader } from './BoldRecipeEditorHeader.tsx'
import { BoldRecipeEditorStatus } from './BoldRecipeEditorStatus.tsx'
import { BoldRecipeWorkspace } from './BoldRecipeWorkspace.tsx'
import { useBoldRecipeEditorActions } from './use-bold-recipe-editor-actions.ts'
import { useBoldRecipeEditorFocus } from './use-bold-recipe-editor-focus.ts'
import { useBoldRecipeEditorState } from './use-bold-recipe-editor-state.ts'

// The editor of one workflow (RT.U1-10, docs/design/v2/prototype `workflows`): its line, then the canvas or the list of
// steps, and beside either the form of the picked step (a sheet from the bottom on a narrow page). Starting a run stays in
// Start a job; a run is read in its chat, and only one that belongs to no chat opens a read-only sheet over this page.

export function BoldRecipeEditor(props: BoldRecipeEditorProps) {
  const root = useRef<HTMLElement>(null)
  const allowLeave = useRef(false)
  const skipSheetFocus = useRef(false)
  const moreButton = useRef<HTMLButtonElement>(null)
  const aside = useRef<HTMLElement>(null)
  const state = useBoldRecipeEditorState(props, allowLeave)
  const focus = useBoldRecipeEditorFocus(state, { root, skipSheetFocus, aside })
  const actions = useBoldRecipeEditorActions(props, state, focus, {
    setAllowLeave: (value) => {
      allowLeave.current = value
    },
    setSkipSheetFocus: (value) => {
      skipSheetFocus.current = value
    },
    focusMoreButton: () => moreButton.current?.focus(),
  })
  return (
    <div className="bold-rp bold-re" data-ui-page="recipes">
      <section
        ref={root}
        className={`bold-rp-editor${focus.sheetOpen ? ' bold-rp-main--sheet' : ''}`}
        aria-label="Workflow editor"
        tabIndex={-1}
        onKeyDown={actions.onKeyDown}
      >
        <BoldRecipeEditorHeader state={state} actions={actions} moreButton={moreButton} />
        <BoldRecipeEditorStatus
          detail={props.detail}
          example={props.example}
          notice={props.notice}
          state={state}
          actions={actions}
        />
        <BoldRecipeWorkspace state={state} focus={focus} actions={actions} aside={aside} />
      </section>

      {state.exporting && state.saved.workflowId && (
        <ExportDialog
          workflowId={state.saved.workflowId}
          version={state.saved.version}
          name={state.draft.name}
          close={() => state.setExporting(false)}
        />
      )}
    </div>
  )
}
