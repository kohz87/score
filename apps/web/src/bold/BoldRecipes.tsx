import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { useMediaQuery } from '../data/use-media.ts'
import { useWorkflows } from '../routes/workflows/workflow-queries.ts'
import { BoldRecipeRoute } from './BoldRecipeRoute.tsx'
import { NARROW_QUERY } from './bold-recipe-editor-model.ts'
import { RunSheet } from './RunSheet.tsx'
import { WorkflowsHeader } from './workflows/WorkflowsHeader.tsx'
import { WorkflowsSide } from './workflows/WorkflowsSide.tsx'
import '../routes/orchestrations/orchestrations.css'
import '../routes/workflows/workflows.css'
import './bold-recipes.css'
import './repeating/bold-repeating.css'
import './repeating/repeating.css'

/** Says once that a workflow was deleted: the history entry's note is cleared, so a reload doesn't repeat it. */
function useDeletedNotice(): { told: boolean; deleted: boolean } {
  const navigate = useNavigate()
  const { pathname, search, state } = useLocation()
  const [deleted, setDeleted] = useState(false)
  const told = (state as { deletedRecipe?: boolean } | null)?.deletedRecipe === true
  if (told && !deleted) setDeleted(true)
  if (!told && deleted && pathname !== '/b/workflows') setDeleted(false)
  useEffect(() => {
    if (told) void navigate(`${pathname}${search}`, { replace: true, state: null })
  }, [told, pathname, search, navigate])
  return { told, deleted }
}

/**
 * The workflow `/b/workflows` opened with. It stays: the list is newest first, so neither a save elsewhere nor closing a
 * run's sheet may swap the one being edited. Only leaving the address, or deleting that workflow, picks again.
 */
function useFirstWorkflow(wanted: boolean, deleted: boolean): string | undefined {
  const items = useWorkflows().data?.items
  const [opened, setOpened] = useState<string>()
  const first = items && (items.find((item) => !item.archivedAt)?.id ?? 'example')
  const next = !wanted ? undefined : deleted ? first : (opened ?? first)
  if (next !== opened) setOpened(next)
  return next
}

/**
 * The Designer view of Workflows (RT.U1-10, docs/design/v2/prototype `workflows`): one screen with the workflows on the
 * left, the chosen one in the middle and its step's form on the right. `/b/workflows` opens the first workflow (or, with
 * none yet, an example); `new`, `example`, `lead-decides` and `:workflowId` have addresses of their own. A narrow page
 * shows the list, then the workflow. `?run=<brief id>` is a chat-less run's read-only sheet over it.
 */
export function BoldRecipesPage() {
  const { workflowId } = useParams()
  const [query, setQuery] = useSearchParams()
  const runBrief = query.get('run')
  const narrow = useMediaQuery(NARROW_QUERY)
  const { told, deleted } = useDeletedNotice()
  const first = useFirstWorkflow(workflowId === undefined && !narrow, told)
  const current = workflowId ?? first
  return (
    <div className="bold-page bold-wfp-page bold-wfp-tool" data-ui-page="workflows">
      <WorkflowsHeader />
      <div className="bold-wfp-cols">
        {(!narrow || workflowId === undefined) && (
          <WorkflowsSide current={current} deleted={deleted} />
        )}
        {current !== undefined && <BoldRecipeRoute workflowId={current} />}
      </div>
      {runBrief && <RunSheet briefId={runBrief} onClose={() => setQuery({}, { replace: true })} />}
    </div>
  )
}
