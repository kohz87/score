import {
  ModelChoiceSchema,
  type AgentDetail,
  type AgentProfile,
  type ModelChoice,
  type ModelProvider,
  type PatchAgentProfileRequest,
} from '@score/contract'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { hasEffort, keptEffortNote, sentEffort } from '../efforts/effort-model.ts'
import { useAgentEfforts } from '../efforts/effort-queries.ts'
import { useModelProviders } from '../providers/provider-queries.ts'
import { EngineChange } from './EngineChange.tsx'
import { PartRow } from '../parts/PartRow.tsx'
import { KeyMissing, ModelPicker } from './ModelPicker.tsx'
import { ModelRow } from './ModelRow.tsx'
import { agentCan } from './engine-sections.ts'
import { SubagentsRow } from './SubagentsRow.tsx'
import { profileProblem, useProfilePatch } from './profile-queries.ts'

export const MOST_FALLBACKS = 3
const nameOf = (choice: ModelChoice, providers: readonly ModelProvider[]) =>
  `${choice.model} · ${providers.find((item) => item.id === choice.providerId)?.label ?? choice.providerId}`

type Row = 'model' | 'effort' | 'fallback' | 'subagents'

/** What a Score agent runs on (prototype V.team, "Runs on"): its engine, its model, effort and up to three fallbacks. */
export function RunsOnScoreCard({
  agent,
  profile,
  initialOpen,
}: {
  agent: AgentDetail
  profile: AgentProfile
  initialOpen?: string | undefined
}) {
  const providers = useModelProviders()
  const patch = useProfilePatch(profile.id)
  const [open, setOpen] = useState<Row | null>(
    (['model', 'effort', 'fallback', 'subagents'] as const).find((row) => row === initialOpen) ??
      null,
  )
  const [notice, setNotice] = useState('')
  const items = providers.data ?? []
  const efforts = useAgentEfforts(profile.id).data
  const effort = sentEffort(efforts, profile.effort)
  const levels = efforts?.levels ?? (effort ? [effort] : [])
  const provider = items.find((item) => item.id === profile.model.providerId)
  const toggle = (row: Row) => {
    patch.reset()
    setNotice('')
    setOpen(open === row ? null : row)
  }
  const save = (body: PatchAgentProfileRequest) =>
    patch.mutate(body, {
      onSuccess: () => {
        setOpen(null)
        setNotice('Saved. It counts from the next message.')
      },
    })
  const problem = patch.error && <p role="alert">{profileProblem(patch.error, 'model').text}</p>
  const { fallbacks } = profile
  const full = fallbacks.length >= MOST_FALLBACKS

  return (
    <>
      <div className="bold-rows">
        <PartRow label="Engine">
          <EngineChange agent={agent} from="score" />
          <span className="small muted bold-row-note">
            Uses an API key from <Link to="/b/settings/connections">Settings, Connections</Link>.
          </span>
        </PartRow>
        <ModelRow
          id="agent-model-model"
          label="Model"
          summary={
            <>
              <b>{profile.model.model}</b>{' '}
              <span className="muted">· {provider?.label ?? profile.model.providerId}</span>
              {providers.data && <KeyMissing provider={provider} />}
            </>
          }
          action="Change"
          actionLabel="Change the model"
          open={open === 'model'}
          onToggle={() => toggle('model')}
        >
          <ChoiceForm
            start={profile.model}
            providers={items}
            action="Save"
            busy={patch.isPending}
            onSave={(model) => save({ model })}
          />
          {problem}
        </ModelRow>
        {hasEffort(efforts) && (
          <ModelRow
            id="agent-model-effort"
            label="Effort"
            summary={
              <>
                {effort ?? 'The model’s default'}
                {profile.effort && !effort && (
                  <span className="small muted bold-row-note">
                    {keptEffortNote(profile.effort)}
                  </span>
                )}
              </>
            }
            action="Change"
            actionLabel="Change the effort"
            open={open === 'effort'}
            onToggle={() => toggle('effort')}
          >
            <label className="bold-provider-model">
              <span className="lab">Effort</span>
              <select
                className="field"
                value={effort ?? ''}
                disabled={patch.isPending}
                onChange={(event) => save({ effort: event.target.value || null })}
              >
                <option value="">The model’s default</option>
                {levels.map((level) => (
                  <option key={level} value={level}>
                    {level}
                  </option>
                ))}
              </select>
            </label>
            {problem}
          </ModelRow>
        )}
        <PartRow
          id="agent-model-fallback"
          label="Fallback models, tried in order"
          end={
            full ? (
              <span className="small muted">{MOST_FALLBACKS} is the most</span>
            ) : (
              <button
                type="button"
                className="btn sm"
                aria-expanded={open === 'fallback'}
                aria-label={open === 'fallback' ? 'Close fallback models' : 'Add a fallback model'}
                onClick={() => toggle('fallback')}
              >
                {open === 'fallback' ? 'Close' : 'Add'}
              </button>
            )
          }
          form={
            open === 'fallback' &&
            !full && (
              <>
                <ChoiceForm
                  start={{ providerId: profile.model.providerId, model: '' }}
                  providers={items}
                  action="Add"
                  busy={patch.isPending}
                  onSave={(choice) => save({ fallbacks: [...fallbacks, choice] })}
                />
                {problem}
              </>
            )
          }
        >
          {fallbacks.length === 0 ? (
            'None yet'
          ) : (
            <ol className="bold-fallbacks" aria-labelledby="agent-model-fallback-label">
              {fallbacks.map((choice, index) => (
                <li key={`${choice.providerId} ${choice.model}`}>
                  <span>{nameOf(choice, items)}</span>
                  <button
                    type="button"
                    className="btn sm ghost"
                    aria-label={`Remove ${choice.model}`}
                    disabled={patch.isPending}
                    onClick={() => save({ fallbacks: fallbacks.filter((_, at) => at !== index) })}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ol>
          )}
        </PartRow>
        {agentCan(agent, 'subagents') && (
          <SubagentsRow
            agent={agent}
            open={open === 'subagents'}
            onToggle={() => toggle('subagents')}
          />
        )}
      </div>
      {open === null && problem}
      {notice && <p role="status">{notice}</p>}
      {providers.isError && <p role="alert">Couldn’t load the endpoints.</p>}
    </>
  )
}

function ChoiceForm({
  start,
  providers,
  action,
  busy,
  onSave,
}: {
  start: ModelChoice
  providers: readonly ModelProvider[]
  action: string
  busy: boolean
  onSave: (choice: ModelChoice) => void
}) {
  const [draft, setDraft] = useState(start)
  const choice = ModelChoiceSchema.safeParse({ ...draft, model: draft.model.trim() })
  function submit(event: FormEvent) {
    event.preventDefault()
    if (choice.success) onSave(choice.data)
  }
  return (
    <form className="bold-choice-form" onSubmit={submit}>
      <ModelPicker providers={providers} value={draft} onChange={setDraft} />
      <button type="submit" className="btn sm primary" disabled={!choice.success || busy}>
        {action}
      </button>
    </form>
  )
}
