import { isPersonalRuntime } from '@score/contract'
import { useId, type FormEvent } from 'react'
import { AgentGlyph } from '../components/AgentGlyph.tsx'
import { accepts } from '../routes/team/coding-agent-permissions.ts'
import { AGENT_ID_PATTERN, agentIdInput } from '../routes/team/agent-id.ts'
import { NAME_TAKEN } from './agent-page/profile-queries.ts'
import { BlockReasons, ReviewChanges } from './BoldAddAgentHermes.tsx'
import { EngineNeeds } from './BoldAddAgentEngine.tsx'
import { MoreOptions } from './BoldAddAgentOptions.tsx'
import type { NewEngine } from './bold-add-agent-types.ts'
import { FolderRights } from './FolderChoice.tsx'
import { SettingRefusal } from './PasswordField.tsx'
import { PERSONAL_WORDS } from './providers/personal-programs.ts'
import type { AddAgent } from './use-add-agent.ts'

/** The longest text an engine takes for what the agent does. */
const ROLE_MAX: Readonly<Record<NewEngine, number>> = {
  score: 200,
  codex: 2000,
  'claude-code': 2000,
  antigravity: 2000,
  hermes: 2000,
}

/** The one form for every engine (RT.CX-2): a name, what it does, the engine and what that engine can't do without. */
export function AddAgentForm({
  form,
  withoutHermes,
  onImport,
}: {
  form: AddAgent
  withoutHermes: boolean
  onImport: () => void
}) {
  const { draft, engine, preview, score, program, hermes } = form
  const id = useId()
  const looksFirst = draft === hermes && !preview
  const tooLong = form.role.trim().length > ROLE_MAX[engine]
  const nameProblem = form.taken
    ? NAME_TAKEN
    : draft.problem?.field === 'id'
      ? draft.problem.text
      : null
  const ready = draft.ready && !form.taken && !tooLong && !draft.busy
  function submit(event: FormEvent) {
    event.preventDefault()
    if (ready) draft.send()
  }
  return (
    <form className="bold-add-form" data-decision autoComplete="off" onSubmit={submit}>
      <div className="bold-add-fields">
        <label>
          <span className="lab" id={`${id}-label`}>
            Name
          </span>
          <span className="bold-add-namerow">
            <AgentGlyph
              agent={{ id: 'new-agent', name: form.name || 'New agent', style: form.style }}
              size="sm"
              describeShape
            />
            <input
              className="field"
              required
              pattern={AGENT_ID_PATTERN}
              title="Lowercase letters, digits, - and _"
              placeholder="e.g. writer"
              maxLength={64}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={form.name}
              // Not the mark beside it, which is in the label too.
              aria-labelledby={`${id}-label`}
              aria-invalid={nameProblem !== null}
              aria-describedby={nameProblem ? `${id}-name` : undefined}
              onChange={(event) => form.setName(agentIdInput(event.target.value))}
            />
          </span>
        </label>
        {nameProblem && (
          <p role="alert" id={`${id}-name`}>
            {nameProblem}
          </p>
        )}
        <label>
          <span className="lab">What it does</span>
          <textarea
            className="field"
            rows={1}
            required={draft === hermes}
            placeholder="e.g. Writes docs and posts"
            maxLength={2000}
            value={form.role}
            aria-describedby={tooLong ? `${id}-role` : undefined}
            onChange={(event) => form.setRole(event.target.value)}
            onKeyDown={(event) => {
              // One line, as in the other fields; Shift+Enter still makes another.
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
              event.preventDefault()
              event.currentTarget.form?.requestSubmit()
            }}
          />
        </label>
        {tooLong && (
          <p role="alert" id={`${id}-role`}>
            The Score runtime takes up to {ROLE_MAX[engine]} characters here. Say more in its
            instructions, on its page.
          </p>
        )}
        <label>
          <span className="lab">Engine</span>
          <select
            className="field"
            value={engine}
            disabled={draft.busy}
            onChange={(event) => form.setEngine(event.target.value as NewEngine)}
          >
            {form.engines.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </select>
        </label>
        <EngineNeeds form={form} />
        <MoreOptions form={form} />
        {preview && (
          <ReviewChanges
            preview={preview}
            name={form.name}
            copies={hermes.chosen.cloneFrom !== undefined}
            ticks={hermes.create.ticks}
            setTicks={hermes.create.setTicks}
          />
        )}
        {(draft.problem?.field === 'form' || draft.problem?.field === 'password') && (
          <SettingRefusal problem={draft.problem} />
        )}
      </div>
      {preview && <BlockReasons hermes={hermes} name={form.name} />}
      {draft === score && <FolderRights value={score.folder} />}
      {program && isPersonalRuntime(program.runtime) && (
        <p className="small coding-add-context" data-protected="block">
          {PERSONAL_WORDS[program.runtime].about}
        </p>
      )}
      {program && (
        <label className="check coding-acknowledge" data-protected="any">
          <input
            type="checkbox"
            required
            checked={program.accepted}
            onChange={(event) => program.setAccepted(event.target.checked)}
          />
          {accepts(program.runtime, program.label)}
        </label>
      )}
      <footer className="bold-add-footer">
        <button
          className="btn primary coding-add-commit"
          data-protected="inline-flex"
          disabled={!ready}
        >
          {hermes.create.looking
            ? 'Loading preview…'
            : draft.busy
              ? 'Adding…'
              : looksFirst
                ? 'Preview changes'
                : 'Add agent'}
        </button>
        {!withoutHermes && (
          <button type="button" className="link" disabled={draft.busy} onClick={onImport}>
            Bring in a Hermes profile
          </button>
        )}
      </footer>
    </form>
  )
}
