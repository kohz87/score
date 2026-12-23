import type { AgentSummary, BoardItemKind } from '@score/contract'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { newId } from '../../data/ids.ts'
import { AskToDraw } from './AskToDraw.tsx'
import { newCard } from './board-geometry.ts'
import {
  acted,
  begun,
  chosen,
  connectedBy,
  deleted,
  dropped,
  ended,
  givenUp,
  typing,
} from './board-model.ts'
import { BoardCanvas } from './BoardCanvas.tsx'
import { BoardStatus } from './BoardStatus.tsx'
import { BoardTools } from './BoardTools.tsx'
import { CardMenu } from './CardMenu.tsx'
import type { ItemActs } from './BoardItemView.tsx'
import { useBoard } from './use-board.ts'
import { useBoardPointer } from './use-board-pointer.ts'

/** One board: tools, canvas and the panel beside it. Its `key` is the board's id. */
export function OpenBoard({
  boardId,
  name,
  agents,
}: {
  boardId: string
  name: string
  agents: readonly AgentSummary[]
}) {
  const { phase, error, model, view, session, connected } = useBoard(boardId)
  const [zoom, setZoom] = useState(1)
  const [selected, setSelected] = useState<string | null>(null)
  const [connecting, setConnecting] = useState<{ from: string | null } | null>(null)
  const [menu, setMenu] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)

  // What is at the canvas' corner stays there when the zoom changes.
  const shown = useRef(zoom)
  useLayoutEffect(() => {
    const area = scroller.current
    if (area && shown.current !== zoom) {
      area.scrollLeft *= zoom / shown.current
      area.scrollTop *= zoom / shown.current
    }
    shown.current = zoom
  }, [zoom])

  const closeMenu = useCallback(() => setMenu(null), [])
  const acts = useMemo<ItemActs>(
    () => ({
      onText: (text) => session.act((now) => typing(now, text)),
      onSave: () => session.act(ended),
      onGiveUp: () => session.act(givenUp),
      onMenu: setMenu,
    }),
    [session],
  )

  // Somebody may have deleted what was chosen.
  const chosenCard = selected !== null && view?.byId.has(selected) ? selected : null
  const from = connecting?.from && view?.byId.has(connecting.from) ? connecting.from : null

  const onPointerDown = useBoardPointer({
    zoom,
    scroller,
    placeOf: (id) => view?.byId.get(id),
    onDown(id) {
      if (!connecting) {
        setSelected(id)
        return false
      }
      if (id === null || id === from) return true
      if (from === null) setConnecting({ from: id })
      else {
        session.act((now) => connectedBy(now, from, id))
        setConnecting(null)
      }
      return true
    },
    onDrag: (id, to) => session.act((now) => ({ ...now, drag: { id, ...to } })),
    onDrop: (_, start) => session.act((now) => dropped(now, start)),
    onCancel: () => session.act((now) => ({ ...now, drag: null })),
  })

  if (phase === 'deleted') {
    const texts = [
      ...(model?.questions.map(({ mine }) => mine) ?? []),
      ...(model?.waiting.flatMap(({ change, typed }) =>
        change.type === 'text'
          ? [change.text]
          : change.type === 'add' && typed
            ? [change.item.text]
            : [],
      ) ?? []),
      ...(model?.draft ? [model.draft.text] : []),
    ]
    return (
      <div className="board-note" role="status">
        <p>This board was deleted. Choose another one above.</p>
        {texts.length > 0 && (
          <>
            <p>What you typed and wasn’t saved:</p>
            {texts.map((text, at) => (
              <p key={at} className="board-unsaved" dir="auto">
                {text}
              </p>
            ))}
          </>
        )}
      </div>
    )
  }
  if (!model || !view)
    return (
      <div className="board-note">
        {phase === 'failed' ? (
          <LoadProblem error={error} what="this board" onRetry={session.retry} />
        ) : (
          <p role="status">Loading the board…</p>
        )}
      </div>
    )

  const add = (kind: BoardItemKind) => {
    const area = scroller.current
    const card = newCard(kind, newId(), {
      x: (area?.scrollLeft ?? 0) / zoom,
      y: (area?.scrollTop ?? 0) / zoom,
      w: (area?.clientWidth ?? 0) / zoom,
      h: (area?.clientHeight ?? 0) / zoom,
    })
    session.act((now) => acted(now, { type: 'add', item: card }))
    setSelected(card.id)
  }
  const edit = (id: string) => {
    const card = view.byId.get(id)
    if (!card || connecting) return
    setSelected(id)
    session.act((now) => begun(now, card))
  }
  const remove = (id: string) => {
    session.act((now) => deleted(now, id))
    setSelected(null)
  }
  return (
    <>
      <BoardTools
        connecting={connecting && (from === null ? 'first' : 'second')}
        canDelete={chosenCard !== null}
        zoom={zoom}
        onAdd={add}
        onConnect={() => setConnecting(connecting ? null : { from: null })}
        onDelete={() => chosenCard && remove(chosenCard)}
        onZoom={setZoom}
      />
      <div className="board-cols">
        <div className="board-work">
          <BoardCanvas
            model={model}
            view={view}
            agents={agents}
            zoom={zoom}
            selected={chosenCard}
            from={from}
            menu={menu}
            scroller={scroller}
            acts={acts}
            onPointerDown={onPointerDown}
            onEdit={edit}
            onMenu={(id) => {
              if (connecting) return
              setSelected(id)
              setMenu(id)
            }}
            onChoose={(id, keep) => session.act((now) => chosen(now, id, keep))}
          />
          {view.items.length === 0 && model.questions.length === 0 && (
            <p className="board-empty">Nothing here yet. Add a sticky, or ask an agent to draw.</p>
          )}
          {menu !== null && menu === chosenCard && (
            <CardMenu
              key={menu}
              cardId={menu}
              onEdit={() => edit(menu)}
              onLayer={(to) => session.act((now) => acted(now, { type: 'layer', id: menu, to }))}
              onDelete={() => remove(menu)}
              onClose={closeMenu}
            />
          )}
          <BoardStatus
            connected={connected}
            waiting={model.waiting.length}
            error={error}
            notice={model.notice}
            onNotice={() => session.act((now) => ({ ...now, notice: null }))}
          />
        </div>
        <AskToDraw board={{ id: boardId, name }} />
      </div>
    </>
  )
}
