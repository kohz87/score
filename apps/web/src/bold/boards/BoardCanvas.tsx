import type { AgentSummary } from '@score/contract'
import { useMemo, type MouseEvent, type PointerEvent, type RefObject } from 'react'
import { canvasSize, type Box } from './board-geometry.ts'
import type { BoardModel } from './board-model.ts'
import type { BoardView } from './board-view.ts'
import { BoardItemView, type ItemActs } from './BoardItemView.tsx'
import { BoardLines } from './BoardLines.tsx'
import { BoardQuestion } from './BoardQuestion.tsx'

/** Room for a question below its card, so that the canvas can be scrolled to all of it. */
const ASKS = { w: 300, h: 320 }

export function BoardCanvas({
  model,
  view,
  agents,
  zoom,
  selected,
  from,
  menu,
  scroller,
  acts,
  onPointerDown,
  onEdit,
  onMenu,
  onChoose,
}: {
  model: BoardModel
  view: BoardView
  agents: readonly AgentSummary[]
  zoom: number
  selected: string | null
  from: string | null
  menu: string | null
  scroller: RefObject<HTMLDivElement | null>
  acts: ItemActs
  onPointerDown: (event: PointerEvent<HTMLElement>) => void
  onEdit: (id: string) => void
  onMenu: (id: string) => void
  onChoose: (id: string, keep: 'mine' | 'theirs') => void
}) {
  const byAgent = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents])
  const questions = model.questions.map((question) => {
    // The card may have been moved since; one that is gone is shown where it was.
    const card = view.byId.get(question.id) ?? question.card
    return { question, card, gone: !view.byId.has(question.id) }
  })
  const boxes: Box[] = [
    ...view.items.map(({ item }) => item),
    ...questions.map(({ card }) => ({ x: card.x, y: card.y + card.h, ...ASKS })),
  ]
  const size = canvasSize(boxes)
  const cardOf = (event: MouseEvent) => {
    const target = event.target as Element
    if (target.closest('textarea, button, .board-question')) return undefined
    return target.closest<HTMLElement>('[data-board-item]')?.dataset.boardItem
  }
  return (
    <div
      ref={scroller}
      className="board-canvas"
      data-canvas=""
      onPointerDown={onPointerDown}
      onDoubleClick={(event) => {
        const id = cardOf(event)
        if (id) onEdit(id)
      }}
      onContextMenu={(event) => {
        const id = cardOf(event)
        if (!id) return
        event.preventDefault()
        onMenu(id)
      }}
    >
      {/* A scaled box keeps its old size for the scroller, so an outer one has the size it is seen in. */}
      <div className="board-sized" style={{ width: size.w * zoom, height: size.h * zoom }}>
        <div
          className="board-inner"
          style={{ width: size.w, height: size.h, transform: `scale(${zoom})` }}
        >
          <BoardLines links={view.links} byId={view.byId} size={size} />
          {view.items.map(({ item, rank }) => (
            <BoardItemView
              key={item.id}
              item={item}
              rank={rank}
              agent={item.by.kind === 'agent' ? byAgent.get(item.by.id) : undefined}
              selected={selected === item.id}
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
                at={{ x: card.x, y: card.y + card.h + 8 }}
                onChoose={onChoose}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
