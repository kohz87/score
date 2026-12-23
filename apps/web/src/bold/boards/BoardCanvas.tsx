import type { AgentSummary } from '@score/contract'
import {
  useId,
  useMemo,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from 'react'
import { canvasSize, type Box } from './board-geometry.ts'
import type { BoardModel } from './board-model.ts'
import type { BoardView } from './board-view.ts'
import { cardWords, KEYS_HELP } from './board-words.ts'
import { BoardGrips } from './BoardGrips.tsx'
import { BoardItemView, type ItemActs } from './BoardItemView.tsx'
import { BoardLines } from './BoardLines.tsx'
import { BoardQuestion } from './BoardQuestion.tsx'
import { BoardUploads } from './BoardUploads.tsx'
import type { Upload } from './board-uploads.ts'

/** Where the focus goes back to when a dialog that a key opened closes. */
export const CANVAS = 'board-canvas'

/** The name of an image stands below its picture. */
const CAPTION = 24
/** Room for a question below its card, so that the canvas can be scrolled to all of it. */
const ASKS = { w: 300, h: 320 }

export function BoardCanvas({
  model,
  view,
  agents,
  zoom,
  ids,
  card,
  link,
  from,
  menu,
  grips,
  uploads,
  onAgain,
  onDrop,
  over,
  marked,
  scroller,
  acts,
  keys,
  onPointerDown,
  onEdit,
  onMenu,
  onChoose,
}: {
  model: BoardModel
  view: BoardView
  agents: readonly AgentSummary[]
  zoom: number
  /** The chosen cards; `card`: the only one; `link`: the connection instead. */
  ids: ReadonlySet<string>
  card: string | null
  link: string | null
  from: string | null
  menu: string | null
  /** The card can be made larger and smaller. */
  grips: boolean
  uploads: readonly Upload[]
  onAgain: (key: string) => void
  onDrop: (key: string) => void
  /** Files are held over it. */
  over: boolean
  /** The frame that is being drawn to choose what it covers. */
  marked: Box | null
  scroller: RefObject<HTMLDivElement | null>
  acts: ItemActs
  keys: { onKeyDown: (event: KeyboardEvent<HTMLElement>) => void; onBlur: () => void }
  onPointerDown: (event: PointerEvent<HTMLElement>) => void
  onEdit: (id: string) => void
  onMenu: (id: string, byKey: boolean) => void
  onChoose: (id: string, keep: 'mine' | 'theirs') => void
}) {
  const byAgent = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents])
  const { links, byId } = view
  const wordsOf = useMemo(() => cardWords({ links, byId }), [links, byId])
  const help = useId()
  const questions = model.questions.map((question) => {
    // The card may have been moved since; one that is gone is shown where it was.
    const card = view.byId.get(question.id) ?? question.card
    return { question, card, gone: !view.byId.has(question.id) }
  })
  const boxes: Box[] = [
    ...view.items.map(({ item }) => item),
    ...uploads.map(({ box }) => box),
    ...questions.map(({ card }) => ({ x: card.x, y: card.y + card.h, ...ASKS })),
  ]
  const size = canvasSize(boxes)
  const chosen = card === null ? undefined : byId.get(card)
  const cardOf = (event: MouseEvent) => {
    const target = event.target as Element
    if (target.closest('textarea, button, .board-question, .board-upload')) return undefined
    const at = target.closest<HTMLElement>('[data-board-item], [data-board-grip]')?.dataset
    return at?.boardItem ?? at?.gripOf
  }
  return (
    <div
      ref={scroller}
      id={CANVAS}
      className="board-canvas"
      data-canvas=""
      data-over={over || undefined}
      // One stop of the page's Tab order. The focus stays here while keys go from card to card, so that a card that somebody
      // deletes takes no focus with it; what is reached is said in the live region of the page.
      role="application"
      aria-label="Board"
      aria-describedby={help}
      tabIndex={0}
      onKeyDown={keys.onKeyDown}
      onBlur={keys.onBlur}
      onPointerDown={onPointerDown}
      onDoubleClick={(event) => {
        const id = cardOf(event)
        if (id) onEdit(id)
      }}
      onContextMenu={(event) => {
        // The menu key and Shift+F10 come here too, for the canvas itself.
        const byKey = event.target === event.currentTarget && event.button !== 2
        const id = byKey ? card : cardOf(event)
        if (!id) return
        event.preventDefault()
        onMenu(id, byKey)
      }}
    >
      <span id={help} hidden>
        {KEYS_HELP}
      </span>
      {/* A scaled box keeps its old size for the scroller, so an outer one has the size it is seen in. */}
      <div className="board-sized" style={{ width: size.w * zoom, height: size.h * zoom }}>
        <div
          className="board-inner"
          style={
            {
              ...{ width: size.w, height: size.h, transform: `scale(${zoom})` },
              '--board-zoom': zoom,
            } as CSSProperties
          }
        >
          <BoardLines links={view.links} byId={view.byId} size={size} selected={link} />
          {view.items.map(({ item, rank }) => (
            <BoardItemView
              key={item.id}
              item={item}
              words={wordsOf(item)}
              rank={rank}
              agent={item.by.kind === 'agent' ? byAgent.get(item.by.id) : undefined}
              selected={ids.has(item.id)}
              from={from === item.id}
              menuOpen={menu === item.id}
              editing={model.draft?.id === item.id ? model.draft.text : null}
              acts={acts}
            />
          ))}
          {questions.map(({ question, card, gone }) => (
            <div key={question.id}>
              {gone && (
                <div
                  className="board-item board-ghost"
                  data-kind={card.kind}
                  aria-hidden="true"
                  style={{ left: card.x, top: card.y, width: card.w, height: card.h }}
                >
                  <div className="board-text" dir="auto">
                    {question.mine}
                  </div>
                </div>
              )}
              <BoardQuestion
                question={question}
                at={{ x: card.x, y: card.y + card.h + 8 + (card.image ? CAPTION : 0) }}
                onChoose={onChoose}
              />
            </div>
          ))}
          {chosen && grips && <BoardGrips id={chosen.id} box={chosen} zoom={zoom} />}
          {marked && (
            <div
              className="board-marked"
              aria-hidden="true"
              style={{ left: marked.x, top: marked.y, width: marked.w, height: marked.h }}
            />
          )}
          <BoardUploads list={uploads} onAgain={onAgain} onDrop={onDrop} />
        </div>
      </div>
    </div>
  )
}
