import type { AgentSummary } from '@score/contract'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { agentDisplayName, agentNameColor } from '../bold-agents.ts'
import { FIND_KEY, LINE_KEY, SAVE_KEY } from './editor/KeyList.tsx'
import { canSave, isUnsaved, type OpenFile } from './tabs-model.ts'

/** Over the text: who is in the file, where the cursor is, and what one does with the file. Save is always the last. */
export function FileBar({
  file,
  faces,
  cursor,
  reader,
  asking,
  readOnly,
  onLine,
  onFind,
  onKeys,
  onComment,
  onAsk,
  onSave,
}: {
  file: OpenFile
  faces: readonly { agent: AgentSummary; line: number | null }[]
  cursor: { line: number; column: number }
  /** Who can be asked about it. */
  reader: AgentSummary | undefined
  asking: boolean
  readOnly: boolean
  onLine: () => void
  onFind: () => void
  onKeys: () => void
  onComment: () => void
  onAsk: () => void
  onSave: () => void
}) {
  const unsaved = isUnsaved(file)
  return (
    <div className="code-bar">
      <div className="code-bar-rest">
        {faces.map(({ agent, line }) => (
          <span key={agent.id} className="code-here">
            <AgentGlyph agent={agent} size="xs" bare decorative />
            <span>
              <b style={{ color: agentNameColor(agent) }}>{agentDisplayName(agent)}</b> is in this
              file
            </span>
            {line !== null && <span className="code-quiet">line {line}</span>}
          </span>
        ))}
        <span className="code-gap" />
        <button
          type="button"
          className="code-at"
          title={`Go to a line (${LINE_KEY()})`}
          onClick={onLine}
        >
          Line {cursor.line}, column {cursor.column}
        </button>
        <button type="button" className="code-pill" title={`Find (${FIND_KEY()})`} onClick={onFind}>
          Find
        </button>
        <Pill label={`Comment on line ${cursor.line}`} short="Comment" onClick={onComment} />
        {reader && (
          <Pill
            label={`Ask ${agentDisplayName(reader)} about this file`}
            short={`Ask ${agentDisplayName(reader)}`}
            disabled={asking}
            onClick={onAsk}
          />
        )}
        <button
          type="button"
          className="code-round code-keys-open"
          aria-label="Keys"
          title="Keys"
          onClick={onKeys}
        >
          ?
        </button>
      </div>
      <span className="code-save">
        <span className="code-state" role="status">
          {file.saving ? 'Saving…' : unsaved ? 'Not saved' : ''}
        </span>
        {(unsaved || !readOnly) && (
          <button
            type="button"
            className="code-pill"
            data-first={unsaved ? '' : undefined}
            title={unsaved ? `Save (${SAVE_KEY()})` : `Everything is saved (${SAVE_KEY()})`}
            disabled={readOnly || !canSave(file)}
            onClick={onSave}
          >
            Save
          </button>
        )}
      </span>
    </div>
  )
}

/** Says all of it where there is room, and always to a screen reader. `label` begins with `short`. */
function Pill({
  label,
  short,
  disabled,
  onClick,
}: {
  label: string
  short: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className="code-pill"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {short}
      <span className="code-long">{label.slice(short.length)}</span>
    </button>
  )
}
