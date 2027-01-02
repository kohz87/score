import type { DrawnKind } from '@score/contract'
import './drawn-block.css'

const WORDS: Record<DrawnKind, string> = { page: 'Page', drawing: 'Drawing', diagram: 'Diagram' }
/** Whose work it is, in Score's own words. */
export const madeBy = (kind: DrawnKind, agent: string | null | undefined): string =>
  agent ? `${WORDS[kind]} by ${agent}` : 'From a reply'

/**
 * What stands above a page, a drawing or a diagram of an agent. Its title is the agent's own and could say anything, also what looks
 * like a question of Score: so whose it is always stands before it, and is always to be seen.
 */
export function DrawnLabel({
  kind,
  agent,
  title,
  className = 'chat-code-label',
}: {
  kind: DrawnKind
  /** Null: nobody knows who it is. */
  agent: string | null | undefined
  title: string
  className?: string
}) {
  const by = madeBy(kind, agent)
  const own = title === WORDS[kind] ? '' : title
  return (
    <span className={`${className} chat-drawn-label`} title={own ? `${by} · ${own}` : by}>
      <bdi className="chat-drawn-by">{by}</bdi>
      {own && (
        <bdi className="chat-drawn-title">
          {' · '}
          {own}
        </bdi>
      )}
    </span>
  )
}
