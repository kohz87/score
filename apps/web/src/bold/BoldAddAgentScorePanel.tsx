import {
  ScoreAgentCreateSchema,
  type AgentStyle,
  type AgentSummary,
  type ModelChoice,
} from '@score/contract'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { newId } from '../data/ids.ts'
import { AGENT_ID_PATTERN, agentIdInput } from '../routes/team/agent-id.ts'
import { ModelPicker } from './agent-page/ModelPicker.tsx'
import { createScoreAgent, profileProblem } from './agent-page/profile-queries.ts'
import { availableStyle } from './bold-add-agent.ts'
import { SCORE_ENGINE, type AddedAgent } from './bold-add-agent-types.ts'
import { Appearance } from './BoldAddAgentAppearance.tsx'
import { FolderChoice, type FolderPick } from './FolderChoice.tsx'
import { DIRECT_ONLY, isDirectOnly } from './direct-only.ts'
import { useModelProviders } from './providers/provider-queries.ts'

/** Add an agent on Score's own engine: who it is, then an endpoint and a model. Without an endpoint there is no form. */
export function ScoreAgentPanel({
  agents,
  close,
  onAdded,
  onBusy,
}: {
  agents: AgentSummary[]
  close: () => void
  onAdded: (agent: AddedAgent) => void
  onBusy: (busy: boolean) => void
}) {
  const client = useQueryClient()
  const providers = useModelProviders()
  const [style, setStyle] = useState<AgentStyle>(() => availableStyle(agents))
  const [name, setName] = useState('')
  const [role, setRole] = useState('')
  const [folder, setFolder] = useState<FolderPick>(undefined)
  const [picked, setPicked] = useState<ModelChoice | null>(null)
  // One key per draft: pressing Add again after a lost answer finds the agent that was made.
  const sent = useRef<{ body: string; key: string } | null>(null)
  const create = useMutation({
    mutationFn: ({ body, key }: { body: Parameters<typeof createScoreAgent>[0]; key: string }) =>
      createScoreAgent(body, key),
    onSuccess: (profile) => {
      for (const queryKey of [['team'], ['chat', 'agents'], ['model-providers']])
        void client.invalidateQueries({ queryKey })
      onAdded({
        id: profile.id,
        name: profile.name,
        style,
        detail: `Score runtime · ${profile.model.model}.${isDirectOnly(SCORE_ENGINE) ? ` ${DIRECT_ONLY}.` : ''}`,
        another: true,
        ...(profile.workspace !== null
          ? { folder: { path: profile.workspace } }
          : profile.folderProblem !== null
            ? { folder: { problem: profile.folderProblem } }
            : {}),
      })
    },
  })
  useEffect(() => onBusy(create.isPending), [create.isPending, onBusy])

  const items = providers.data ?? []
  const choice = picked ?? { providerId: items[0]?.id ?? '', model: '' }
  const body = ScoreAgentCreateSchema.safeParse({
    id: name,
    name,
    role: role.trim(),
    style,
    model: { ...choice, model: choice.model.trim() },
    ...(folder === undefined ? {} : { workspace: folder?.trim() ?? null }),
  })
  const problem = create.error ? profileProblem(create.error, 'create') : null
  const problemAt = (field: string) =>
    problem?.field === field ? <p role="alert">{problem.text}</p> : null

  if (providers.isPending) return <p role="status">Loading endpoints…</p>
  if (providers.isError || items.length === 0)
    return (
      <div className="bold-add-form">
        <p role={providers.isError ? 'alert' : undefined}>
          {providers.isError
            ? 'Couldn’t load the endpoints. Check that the Score server is running.'
            : 'An agent on Score’s own engine needs an API endpoint for its model first.'}
        </p>
        <footer className="bold-add-footer">
          <button type="button" className="btn ghost" onClick={close}>
            Cancel
          </button>
          <Link className="btn primary" to="/b/settings/connections">
            Open Settings, Connections
          </Link>
        </footer>
      </div>
    )

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!body.success || create.isPending) return
    const text = JSON.stringify(body.data)
    if (sent.current?.body !== text) sent.current = { body: text, key: newId() }
    create.mutate({ body: body.data, key: sent.current.key })
  }
  return (
    <form className="bold-add-form" onSubmit={submit}>
      <div className="bold-add-main">
        <Appearance agents={agents} name={name} value={style} onChange={setStyle} />
        <div className="bold-add-fields">
          <label>
            <span className="lab">Name</span>
            <input
              className="field bold-add-name"
              autoFocus
              required
              pattern={AGENT_ID_PATTERN}
              title="Lowercase letters, digits, - and _"
              maxLength={64}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={name}
              onChange={(event) => setName(agentIdInput(event.target.value))}
            />
          </label>
          {problemAt('id')}
          <label>
            <span className="lab">What does it do?</span>
            <textarea
              className="field"
              maxLength={200}
              rows={3}
              value={role}
              onChange={(event) => setRole(event.target.value)}
            />
          </label>
          <ModelPicker providers={items} value={choice} onChange={setPicked} />
          {problemAt('model')}
          <FolderChoice value={folder} onChange={setFolder} />
          {problemAt('folder')}
          {problemAt('form')}
        </div>
      </div>
      <footer className="bold-add-footer">
        <span className="small muted">
          {isDirectOnly(SCORE_ENGINE) && `${DIRECT_ONLY}: it can’t join rooms, teams or jobs. `}
          Its API key pays for each turn.
        </span>
        <button type="button" className="btn ghost" onClick={close}>
          Cancel
        </button>
        <button className="btn primary" disabled={!body.success || create.isPending}>
          {create.isPending ? 'Adding…' : 'Add agent'}
        </button>
      </footer>
    </form>
  )
}
