import { OfferedShapes, type AgentStyle, type AgentSummary } from '@score/contract'
import { useId } from 'react'
import { AgentGlyph } from '../components/AgentGlyph.tsx'
import { drawnShape } from '../components/agent-shapes.ts'
import { shapeLabel } from '../routes/team/AgentAppearanceFields.tsx'
import { colourChoices } from './bold-add-agent.ts'

/** The look: the nine shapes Score offers, and colours, with those already on the team faded. */
export function Appearance({
  agents,
  value,
  onChange,
}: {
  agents: AgentSummary[]
  value: AgentStyle
  onChange: (style: AgentStyle) => void
}) {
  const colours = colourChoices(agents)
  const group = useId()
  return (
    <div className="bold-add-look">
      <span className="lab">Look</span>
      <div className="bold-add-shapes" role="radiogroup" aria-label="Shape">
        {OfferedShapes.map((shape) => {
          const selected = drawnShape(value.shape) === shape
          const label = shapeLabel(shape)
          return (
            <label key={shape} className={selected ? 'on' : undefined}>
              <input
                type="radio"
                name={`${group}-shape`}
                value={shape}
                checked={selected}
                aria-label={label}
                onChange={() => onChange({ ...value, shape })}
              />
              <AgentGlyph
                agent={{ id: `shape-${shape}`, name: label, style: { ...value, shape } }}
                size="sm"
                bare
                decorative
              />
            </label>
          )
        })}
      </div>
      <div className="bold-add-colours" role="radiogroup" aria-label="Colour">
        {colours.map(({ colour, takenBy }) => {
          const selected = value.color.toLowerCase() === colour
          return (
            <label
              key={colour}
              className={selected ? 'on' : undefined}
              style={{ backgroundColor: colour }}
            >
              <input
                type="radio"
                name={`${group}-colour`}
                value={colour}
                checked={selected}
                aria-label={`Colour ${colour}${takenBy ? `, used by ${takenBy}` : ''}`}
                data-colour={colour}
                disabled={takenBy !== null}
                onChange={() => onChange({ ...value, color: colour })}
              />
            </label>
          )
        })}
      </div>
    </div>
  )
}
