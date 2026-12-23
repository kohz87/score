import type { AgentSummary, CodingPermission } from '@score/contract'
import { useId, useState } from 'react'
import { permissionMeaning, permissionNames } from '../routes/team/coding-agent-permissions.ts'
import { ModelPicker as CodexModelPicker } from '../routes/team/ModelPicker.tsx'
import { Appearance } from './BoldAddAgentAppearance.tsx'
import { WorksOnFields } from './BoldAddAgentRuns.tsx'
import { FolderChoice } from './FolderChoice.tsx'
import { PasswordField } from './PasswordField.tsx'
import type { AddAgent } from './use-add-agent.ts'

/** What has a good answer already. Closed, unless something in it needs the person. */
export function MoreOptions({ form }: { form: AddAgent }) {
  const [open, setOpen] = useState(false)
  // Kept open once it had to open: it must not close under the hands of who is mending it.
  if (form.draft.needsOptions && !open) setOpen(true)
  const id = useId()
  return (
    <>
      <button
        type="button"
        className="link bold-add-more"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        More options
      </button>
      {open && (
        <div className="bold-add-options" id={id}>
          <EngineOptions form={form} />
          <Appearance agents={form.agents} value={form.style} onChange={form.setStyle} />
        </div>
      )}
    </>
  )
}

function EngineOptions({ form }: { form: AddAgent }) {
  switch (form.engine) {
    case 'score':
      return (
        <>
          <FolderChoice value={form.score.folder} onChange={form.score.setFolder} />
          <FolderProblem draft={form.score} />
        </>
      )
    case 'codex':
      return <CodexOptions codex={form.codex} />
    case 'hermes':
      return <HermesOptions hermes={form.hermes} agents={form.agents} />
  }
}

function FolderProblem({ draft }: { draft: AddAgent['draft'] }) {
  return draft.problem?.field === 'folder' ? <p role="alert">{draft.problem.text}</p> : null
}

function CodexOptions({ codex }: { codex: AddAgent['codex'] }) {
  const { permission, unverified } = codex
  return (
    <>
      <CodexModelPicker
        runtime="codex"
        ownChoice="Codex’s own choice"
        value={codex.model}
        onChange={codex.setModel}
      />
      <div className="team-coding-permission" data-protected="flex">
        <label>
          <span className="lab">What it may change</span>
          <select
            className="field"
            value={permission}
            onChange={(event) => codex.setPermission(event.target.value as CodingPermission)}
          >
            {(Object.keys(permissionNames) as CodingPermission[]).map((level) => (
              <option key={level} value={level} disabled={unverified.includes(level)}>
                {permissionNames[level]}
                {unverified.includes(level) && ' (not verified for Codex yet)'}
              </option>
            ))}
          </select>
        </label>
        {unverified.includes(permission) ? (
          <p role="alert">Score hasn’t verified this level for Codex yet. Choose another.</p>
        ) : codex.full ? (
          <p role="alert">
            Full access turns Codex’s own sandbox off: anything it is told to do runs as your user.
          </p>
        ) : (
          <p className="small muted">{permissionMeaning[permission]}</p>
        )}
        {codex.full && (
          <div className="security-password" data-protected="any">
            <PasswordField {...codex.password} />
          </div>
        )}
      </div>
      <label>
        <span className="lab">Folder</span>
        <input
          className="field"
          placeholder="A new folder of its own"
          maxLength={4096}
          autoComplete="off"
          spellCheck={false}
          value={codex.folder}
          onChange={(event) => codex.setFolder(event.target.value)}
        />
      </label>
      <FolderProblem draft={codex} />
      <p className="small muted">
        Codex runs on this machine as you and follows instructions it finds in files and messages,
        so connect only folders and rooms you trust.
      </p>
    </>
  )
}

function HermesOptions({ hermes, agents }: { hermes: AddAgent['hermes']; agents: AgentSummary[] }) {
  const { chosen, setChosen } = hermes
  return (
    <>
      <label>
        <span className="lab">Copy from</span>
        <select
          className="field"
          value={chosen.cloneFrom ?? ''}
          onChange={(event) => {
            const source = agents.find((agent) => agent.id === event.target.value)
            const model = source?.model?.id
            setChosen((now) => ({
              model: model ?? now.model,
              ...(!model && now.provider && { provider: now.provider }),
              ...(source && { cloneFrom: source.id }),
            }))
          }}
        >
          <option value="">Blank</option>
          {agents
            .filter((agent) => !agent.lifecycle || agent.lifecycle.state === 'ready')
            .map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
        </select>
      </label>
      <WorksOnFields runs={hermes.runs} setRuns={hermes.setRuns} />
    </>
  )
}
