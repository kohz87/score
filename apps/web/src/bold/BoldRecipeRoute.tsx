import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useStreamQuery } from '../data/query-client.ts'
import { taskAgentsQuery } from '../data/task-queries.ts'
import { exampleDraft, firstAgentId } from '../routes/workflows/workflow-example.ts'
import { starterDraft } from '../routes/workflows/workflow-model.ts'
import { useWorkflow, useWorkflows } from '../routes/workflows/workflow-queries.ts'
import { boldRecipesLink, boldStartJobLink } from './bold-links.ts'
import { BoldRecipeEditor } from './BoldRecipeEditor.tsx'
import { BackToWorkflows } from './workflows/BackToWorkflows.tsx'
import { LEAD_DECIDES } from './workflows/WorkflowsSide.tsx'

export function BoldRecipeRoute({ workflowId }: { workflowId: string }) {
  const navigate = useNavigate()
  const workflows = useWorkflows()
  const agentsQuery = useStreamQuery(taskAgentsQuery)
  const agents = agentsQuery.data ?? []
  // A new recipe is made once per visit, when the team is known (its first step needs an agent).
  // What was last done is said on the workflow it was done to, not on the next one opened.
  const [said, setSaid] = useState({ id: '', text: '' })
  const recipes = useMemo(() => workflows.data?.items ?? [], [workflows.data])
  const selected = workflowId
  const notice = said.id === selected ? said.text : ''
  const unsaved = selected === 'new' || selected === 'example'
  const isReal = !unsaved && selected !== LEAD_DECIDES
  const detail = useWorkflow(isReal ? selected : undefined)
  const teamKnown = agentsQuery.status === 'success'
  const newDraft = useMemo(
    () => (selected === 'example' ? exampleDraft(agents) : starterDraft(firstAgentId(agents))),
    // The agent list only seeds the first steps, once it has loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [teamKnown, selected],
  )
  if (isReal && !detail.data) {
    return (
      <div className="bold-rp" data-ui-page="recipes">
        <BackToWorkflows />
        <section className="bold-rp-main" aria-label="Workflow editor">
          {detail.isError ? (
            <p role="alert" className="bold-error">
              Couldn’t load this workflow. Try again or choose another.
            </p>
          ) : workflows.isError ? (
            <p role="alert" className="bold-error">
              Couldn’t load workflows.{' '}
              <button type="button" className="link" onClick={() => void workflows.refetch()}>
                Try again
              </button>
            </p>
          ) : (
            <p role="status" className="muted">
              Loading the workflow…
            </p>
          )}
        </section>
      </div>
    )
  }
  if (unsaved && agentsQuery.status !== 'success')
    return (
      <div className="bold-rp" data-ui-page="recipes">
        <BackToWorkflows />
        {agentsQuery.status === 'error' ? (
          <p role="alert" className="bold-error">
            Couldn’t load the team, so the workflow can’t choose agents.
          </p>
        ) : (
          <p role="status" className="muted">
            Loading the team…
          </p>
        )}
      </div>
    )

  if (selected === LEAD_DECIDES)
    return (
      <div className="bold-rp" data-ui-page="recipes">
        <section className="bold-rp-editor" aria-label="Workflow editor">
          <div className="bold-rp-head">
            <BackToWorkflows />
            <div className="bold-rp-titles">
              <h2 className="bold-rp-title">lead decides</h2>
              <p className="bold-rp-meta">Built in. The lead plans each job.</p>
            </div>
            <Link className="btn ghost" to={boldStartJobLink()}>
              ▶ Run now
            </Link>
          </div>
          <div className="bold-rp-body">
            <div className="bold-rp-main bold-rp-dots-ground">
              <div className="rl">
                <div className="rl-card" data-kind="start">
                  <span className="rl-kicker">starts</span>
                  <b className="rl-title">When you start it</b>
                  <span className="rl-pill">Manual</span>
                </div>
                <span className="rl-line" aria-hidden="true" />
                <div className="rl-card">
                  <b className="rl-title">The lead plans the job</b>
                  <span className="rl-sub">
                    It has no fixed steps: the lead asks the agents it needs, and pauses for you
                    where a decision is yours. There is nothing to edit here.
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    )

  const after = (id: string) => {
    void navigate(boldRecipesLink(id), { replace: true })
  }
  const common = {
    recipes,
    agents,
    notice,
    onSaved: (id: string, version: number) => {
      setSaid({ id, text: `Saved as version ${version}.` })
      if (unsaved) after(id)
    },
    onDeleted: () => {
      // The list says so (router state, so a reload doesn't repeat it).
      void navigate(boldRecipesLink(), { replace: true, state: { deletedRecipe: true } })
    },
    onDuplicated: (id: string) => {
      setSaid({ id, text: 'Made a copy. It is saved as version 1.' })
      after(id)
    },
    onNotice: (text: string) => setSaid({ id: selected, text }),
  }
  return unsaved ? (
    <BoldRecipeEditor
      key={selected}
      example={selected === 'example'}
      detail={null}
      initialDefinition={newDraft}
      {...common}
    />
  ) : (
    <BoldRecipeEditor
      key={detail.data!.id}
      detail={detail.data!}
      initialDefinition={detail.data!.latest.definition}
      {...common}
    />
  )
}
