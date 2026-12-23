import type { RecipeSchedule, WorkflowRunSummary } from '@score/contract'
import { Link } from 'react-router'
import { statusLabel } from '../../routes/orchestrations/orch-model.ts'
import { InputsEditor } from '../../routes/workflows/EditorParts.tsx'
import type { StartCard } from '../../routes/workflows/RecipeLayers.tsx'
import { boldRunLink } from '../bold-links.ts'
import { recipeRow } from '../repeating/repeating-rows.ts'
import { useRecipeSchedules } from '../repeating/recipe-schedule-queries.ts'
import { describeSchedule } from '../repeating/recipe-schedule-words.ts'
import { RepeatsCard } from '../repeating/RepeatsCard.tsx'
import type { BoldRecipeEditorActions } from '../use-bold-recipe-editor-actions.ts'
import type { BoldRecipeEditorState } from '../use-bold-recipe-editor-state.ts'

// RT.U1-10: how a workflow starts. The first card of the canvas says it; choosing the card opens this form, which holds
// what belongs to the whole workflow: its schedule, what it asks for, its description, an older version and its last runs.

export function useStartCard(
  workflowId: string | null,
): Pick<StartCard, 'title' | 'pill' | 'note'> {
  const schedule: RecipeSchedule | undefined = useRecipeSchedules().data?.find(
    (item) => item.workflowId === workflowId,
  )
  if (!schedule) return { title: 'When you start it', pill: 'Manual' }
  const problem = recipeRow(schedule, new Date()).problem
  return {
    title: describeSchedule(schedule.schedule),
    pill: schedule.enabled ? 'Schedule' : 'Schedule, paused',
    note: problem && (
      <span className="bold-rj-problem" data-protected="block">
        {problem}
      </span>
    ),
  }
}

const day = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
    .format(new Date(iso))
    .replace(/^(\w{3}),/, '$1')

function LastRuns({ runs }: { runs: readonly WorkflowRunSummary[] }) {
  return (
    <section className="bold-rs" aria-label="Last runs">
      <h3>Last runs</h3>
      {runs.length === 0 ? (
        <p>Not run yet.</p>
      ) : (
        <ul className="bold-rs-runs">
          {runs.slice(0, 5).map((run) => (
            <li key={run.id}>
              {day(run.createdAt)} · {statusLabel[run.status]}
              {run.outcomeNote ? ` · ${run.outcomeNote}` : ''} ·{' '}
              <Link to={boldRunLink(run.briefId)}>Open job</Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function WorkflowStart({
  state,
  actions,
}: {
  state: BoldRecipeEditorState
  actions: BoldRecipeEditorActions
}) {
  const { commit, draft, graphDraft, runs, saved, shape, versions, viewing } = state
  return (
    <div className="bold-wfp-start">
      <h3>How it starts</h3>
      {saved.workflowId ? (
        <RepeatsCard workflowId={saved.workflowId} />
      ) : (
        <p>When you press Run now. Save it first, then it can also repeat on a schedule.</p>
      )}
      <fieldset className="bold-recipes-details-fields" disabled={viewing}>
        <div className="wf-editor bold-recipes-inputs">
          <InputsEditor draft={graphDraft} commit={commit} issues={shape} />
        </div>
        <label className="orch-field">
          <span>Description (optional)</span>
          <textarea
            rows={2}
            maxLength={500}
            value={graphDraft.description ?? ''}
            onChange={(event) => {
              const next = { ...draft }
              if (event.target.value === '') delete next.description
              else next.description = event.target.value
              commit(next, 'description')
            }}
          />
        </label>
      </fieldset>
      {versions.length > 1 && (
        <label className="orch-field">
          <span>Start from an older version</span>
          <select
            value=""
            onChange={(event) => {
              const version = Number(event.target.value)
              if (version) void actions.loadOlder(version)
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
      {saved.workflowId && <LastRuns runs={runs} />}
      <section aria-label="Before each run">
        <p className="small">
          A run’s card shows the steps with their models before it starts. A step’s model wins for
          that step; the chat’s /model doesn’t apply to a workflow’s steps.
        </p>
      </section>
    </div>
  )
}
