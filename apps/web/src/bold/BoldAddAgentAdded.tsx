import { Link } from 'react-router'
import { AgentGlyph } from '../components/AgentGlyph.tsx'
import type { AddedAgent } from './bold-add-agent-types.ts'

/** Only when something about the new agent has to be read; without that its page opens at once. */
export function AddedView({ added, close }: { added: AddedAgent; close: () => void }) {
  const page = `/b/agents/${encodeURIComponent(added.id)}`
  return (
    <section className="bold-add-added" role="status">
      <AgentGlyph agent={added} size="lg" />
      <h2>{added.name} joined the team</h2>
      {added.trouble && (
        <div className="bold-add-joined-runs" data-protected="block">
          <p>{added.trouble.text}</p>
          {added.trouble.where && (
            <Link className="link" to={`${page}#agent-where`} onClick={close}>
              Where it works
            </Link>
          )}
        </div>
      )}
      <div className="bold-add-footer">
        <Link className="btn primary" to={page} onClick={close} autoFocus>
          Open {added.name}
        </Link>
        <button type="button" className="btn ghost" onClick={close}>
          Close
        </button>
      </div>
    </section>
  )
}
