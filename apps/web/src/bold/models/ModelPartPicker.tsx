import type { ChatModel } from '@score/contract'
import { PALETTE_MODELS } from './model-model.ts'
import { ownModelText } from './model-menu.ts'
import type { ModelChoices } from './use-model-choices.ts'

/** A board's list is searched in its own field, so it shows more of them at once. */
export const BOARD_MODELS = 30

/**
 * The Model part of the tag's menu (mock-up 27-model-main): the agent's aliases and models, then "Back to its own". The
 * same list as the `/model` palette, as radio items so the keyboard works as it does for the Effort part.
 */
export function ModelPartPicker({
  name,
  choices,
  current,
  onBoard = false,
  onChoose,
}: {
  name: string
  choices: ModelChoices
  current: ChatModel | null
  /** In the bar of a board (RT.U3-15): its own comes first, and there are no slash commands. */
  onBoard?: boolean
  /** A model or alias (a listed model with its provider), or null for back to the agent's own. */
  onChoose: (value: string | null, provider?: string) => void
}) {
  const shown = choices.models.slice(0, onBoard ? BOARD_MODELS : PALETTE_MODELS)
  const more = choices.models.length - shown.length
  const rows = [...choices.aliases, ...shown]
  const checked = (value: string) =>
    current !== null && (current.label === value || current.model === value)
  const own = (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={current === null}
      onClick={() => onChoose(null)}
    >
      {onBoard ? <span>As the agent has it</span> : <code>/model default</code>}
      <small>
        {onBoard ? ownModelText(choices) : `Back to ${name}’s own (${ownModelText(choices)})`}
      </small>
    </button>
  )
  return (
    <div className="bold-effort-menu" role="menu" aria-label={`Model for ${name}`}>
      {onBoard ? (
        own
      ) : (
        <div className="bold-effort-menu-head">
          Model for <b>{name}</b> in this chat · its own is <b>{ownModelText(choices)}</b>
        </div>
      )}
      {rows.map((row) => (
        <button
          key={`${row.value}:${row.detail}`}
          type="button"
          role="menuitemradio"
          aria-checked={checked(row.value)}
          onClick={() => onChoose(row.value, row.provider)}
        >
          {onBoard ? <span>{row.label}</span> : <code>/model {row.value}</code>}
          <small>{row.detail}</small>
        </button>
      ))}
      {more > 0 && (
        <div className="bold-composer-menu-more">
          + {more} more: {onBoard ? 'search to narrow' : 'type /model to narrow'}
        </div>
      )}
      {!onBoard && own}
    </div>
  )
}
