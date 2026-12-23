import type { AgentSummary, BoardAuthor, BoardItem } from '@score/contract'
import { memo, useEffect, useRef, type CSSProperties } from 'react'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { UnattributedGlyph } from '../../components/UnattributedGlyph.tsx'
import { isDark } from './board-geometry.ts'
import { BoardPicture } from './BoardPicture.tsx'

export interface ItemActs {
  onText(text: string): void
  /** The field was left: what was typed is saved. */
  onSave(): void
  onGiveUp(): void
  /** The keyboard is done with the field: back to the canvas, which saves what stands in it. */
  onLeave(saved: boolean): void
  onMenu(id: string): void
}

/** Who drew it: the agent with its colour and shape, or "you". An agent that isn't there any more keeps its name. */
export function Author({ by, agent }: { by: BoardAuthor; agent: AgentSummary | undefined }) {
  if (by.kind === 'person') return <span className="board-by">you</span>
  return (
    <span className="board-by">
      {agent ? (
        <AgentGlyph agent={agent} size="xs" bare decorative contrast="high" />
      ) : (
        <UnattributedGlyph size="xs" decorative />
      )}
      <span className="board-by-name">{by.name}</span>
    </span>
  )
}

/** One card. Drawn anew only when something about it changed, for there may be 2,000. */
export const BoardItemView = memo(function BoardItemView({
  item,
  words,
  rank,
  agent,
  selected,
  grip,
  from,
  menuOpen,
  editing,
  acts,
}: {
  item: BoardItem
  /** What a screen reader calls it. */
  words: string
  rank: number
  agent: AgentSummary | undefined
  selected: boolean
  /** Its corner can be pulled: an image, chosen alone. */
  grip: boolean
  /** The first of two cards to be connected. */
  from: boolean
  menuOpen: boolean
  /** The text in the field; null while nobody types here. */
  editing: string | null
  acts: ItemActs
}) {
  const { id, kind, x, y, w, h, colour, text, by, image } = item
  /** The press that closes the open menu isn't one that opens it again. */
  const closes = useRef(false)
  return (
    <div
      role="group"
      aria-label={words}
      className="board-item"
      data-board-item={id}
      data-kind={kind}
      data-dark={(kind !== 'frame' && isDark(colour)) || undefined}
      data-selected={selected || undefined}
      data-from={from || undefined}
      style={
        {
          ...{ left: x, top: y, width: w, height: h, zIndex: rank },
          '--board-colour': colour,
        } as CSSProperties
      }
    >
      {image && <BoardPicture mediaId={image.mediaId} />}
      {grip && <span className="board-grip" data-board-grip="" aria-hidden="true" />}
      {editing !== null ? (
        <TextField
          text={editing}
          label={image ? 'Name of the image' : 'Text of the card'}
          acts={acts}
        />
      ) : (
        !image && (
          <div className="board-text" dir="auto">
            {text}
          </div>
        )
      )}
      <div className="board-foot">
        {image && (
          <span className="board-image-name" dir="auto">
            {text}
          </span>
        )}
        <Author by={by} agent={agent} />
        {selected && (
          <button
            type="button"
            className="board-more"
            id={`board-more-${id}`}
            aria-label="Card menu"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onPointerDown={() => {
              closes.current = menuOpen
            }}
            onClick={() => {
              if (!closes.current) acts.onMenu(id)
              closes.current = false
            }}
          >
            <span aria-hidden="true">⋯</span>
          </button>
        )}
      </div>
    </div>
  )
})

function TextField({ text, label, acts }: { text: string; label: string; acts: ItemActs }) {
  const field = useRef<HTMLTextAreaElement>(null)
  /** Until something is typed, the Enter that opened the field may still be held down. */
  const typed = useRef(false)
  useEffect(() => {
    field.current?.focus({ preventScroll: true })
    field.current?.select()
  }, [])
  return (
    <textarea
      ref={field}
      className="board-text"
      aria-label={label}
      aria-description="Tab saves the text, Escape gives it up."
      dir="auto"
      maxLength={2_000}
      value={text}
      onChange={(event) => {
        typed.current = true
        acts.onText(event.target.value)
      }}
      onBlur={acts.onSave}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        const { key, repeat, ctrlKey, metaKey } = event
        const done = key === 'Tab' || (key === 'Enter' && (ctrlKey || metaKey))
        if (key !== 'Escape' && !done) {
          if (repeat && !typed.current) event.preventDefault()
          return
        }
        event.preventDefault()
        event.stopPropagation()
        if (key === 'Escape') acts.onGiveUp()
        acts.onLeave(key !== 'Escape')
      }}
    />
  )
}
