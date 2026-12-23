import type { AgentStyle, AgentSummary } from '@score/contract'
import { useEffect, useState } from 'react'
import { UploadProgress } from '../components/UploadProgress.tsx'
import { AGENT_ID_PATTERN, agentIdInput } from '../routes/team/agent-id.ts'
import { useAgentImport } from '../routes/team/use-agent-import.ts'
import { NAME_TAKEN } from './agent-page/profile-queries.ts'
import { freeStyle } from './bold-add-agent.ts'
import { Appearance } from './BoldAddAgentAppearance.tsx'
import { SettingUp } from './BoldAddAgentHermes.tsx'
import { WorksOnFields } from './BoldAddAgentRuns.tsx'
import { importMax, LOCAL_RUNS, runsResult, type AddedAgent } from './bold-add-agent-types.ts'

/** A Hermes profile from an archive: Score looks into it first, then imports it under a name of the person's. */
export function ImportProfilePanel({
  agents,
  back,
  onAdded,
  onBusy,
}: {
  agents: AgentSummary[]
  back: () => void
  onAdded: (agent: AddedAgent) => void
  onBusy: (busy: boolean) => void
}) {
  const [picked, setStyle] = useState<AgentStyle | null>(null)
  const style = freeStyle(agents, picked)
  const draft = useAgentImport(agents, style)
  const {
    inspection,
    id,
    setId,
    name,
    setName,
    role,
    setRole,
    credentialsOk,
    setCredentialsOk,
    operation,
    status,
    sending,
    upload,
    start,
    taken,
    idValid,
    blocked,
  } = draft
  const [runs, setRuns] = useState(LOCAL_RUNS)
  useEffect(() => {
    onBusy(upload.isPending || Boolean(operation) || start.isPending)
  }, [upload.isPending, operation, start.isPending, onBusy])

  if (operation)
    return (
      <SettingUp
        operation={operation}
        status={status}
        runs={runs}
        onDone={(made, outcome) =>
          onAdded({ id: made, name: name || made, style, ...runsResult(outcome) })
        }
      />
    )

  const head = (
    <div className="bold-add-import-head">
      <h3>Bring in a Hermes profile</h3>
      <button type="button" className="link" disabled={start.isPending} onClick={back}>
        Back
      </button>
    </div>
  )
  if (!inspection)
    return (
      <div className="bold-add-form">
        {head}
        <label className="bold-add-upload">
          <span className="lab">Profile export (.tar.gz, up to {importMax})</span>
          <input
            type="file"
            accept=".gz,.tgz,application/gzip,application/x-gzip"
            disabled={upload.isPending}
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) upload.mutate(file)
            }}
          />
          <span className="small muted">
            A profile made with <code>hermes profile export</code>. Score inspects it without
            unpacking it into your Hermes profiles.
          </span>
        </label>
        {upload.isPending && sending && (
          <UploadProgress
            name={sending.name}
            progress={sending.progress}
            after="Checking the archive…"
          />
        )}
        {upload.error && <p role="alert">{upload.error.message}</p>}
      </div>
    )

  return (
    <form
      className="bold-add-form"
      onSubmit={(event) => {
        event.preventDefault()
        if (!blocked) start.mutate()
      }}
    >
      {head}
      <div className="bold-add-fields">
        <section className="bold-add-archive" aria-labelledby="bold-add-archive-title">
          <h3 id="bold-add-archive-title">In this archive</h3>
          <dl>
            <div>
              <dt>Exported as</dt>
              <dd>{inspection.archiveRoot}</dd>
            </div>
            <div>
              <dt>Model</dt>
              <dd>{inspection.model ?? 'Not set in the archive'}</dd>
            </div>
            <div>
              <dt>Skills</dt>
              <dd>{inspection.skills.join(', ') || 'None'}</dd>
            </div>
            <div>
              <dt>Plugins</dt>
              <dd>{inspection.plugins.join(', ') || 'None'}</dd>
            </div>
            <div>
              <dt>Credential files (names only)</dt>
              <dd>{inspection.credentialFiles.join(', ') || 'None'}</dd>
            </div>
          </dl>
          {inspection.warnings.map((warning) => (
            <p role="alert" key={warning}>
              {warning}
            </p>
          ))}
        </section>
        <label>
          <span className="lab">Name</span>
          <input
            className="field"
            autoFocus
            required
            pattern={AGENT_ID_PATTERN}
            title="Lowercase letters, digits, - and _"
            maxLength={64}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={id}
            aria-invalid={taken || (id !== '' && !idValid)}
            onChange={(event) => {
              const next = agentIdInput(event.target.value)
              setId(next)
              setName(next)
            }}
          />
        </label>
        {taken && (
          <p role="alert">
            {NAME_TAKEN} Or delete that agent first: importing never overwrites one.
          </p>
        )}
        <label>
          <span className="lab">What it does</span>
          <textarea
            className="field"
            required
            maxLength={2000}
            rows={2}
            value={role}
            onChange={(event) => setRole(event.target.value)}
          />
        </label>
        <WorksOnFields runs={runs} setRuns={setRuns} />
        <Appearance agents={agents} value={style} onChange={setStyle} />
        {inspection.credentialFiles.length > 0 && (
          <label className="check">
            <input
              type="checkbox"
              checked={credentialsOk}
              onChange={(event) => setCredentialsOk(event.target.checked)}
            />
            I know the archive contains credential files and want them copied into the new agent.
          </label>
        )}
        {start.error && <p role="alert">{start.error.message}</p>}
      </div>
      <p className="small muted">
        Hermes also adds a launcher script for the new profile in <code>~/.local/bin</code>.
      </p>
      <footer className="bold-add-footer">
        <button
          className="btn primary coding-add-commit"
          data-protected="inline-flex"
          disabled={blocked}
        >
          {start.isPending ? 'Starting…' : 'Import agent'}
        </button>
      </footer>
    </form>
  )
}
