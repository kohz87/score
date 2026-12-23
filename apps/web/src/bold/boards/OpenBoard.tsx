import type { AgentSummary, BoardItemKind } from '@score/contract'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { newId } from '../../data/ids.ts'
import { useMediaQuery } from '../../data/use-media.ts'
import { AskToDraw } from './AskToDraw.tsx'
import { linkNear, newCard, ZOOM, zoomed } from './board-geometry.ts'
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
import { BoardCanvas, CANVAS } from './BoardCanvas.tsx'
import { BoardStatus } from './BoardStatus.tsx'
import { BoardTools, EXPORT_BUTTON, KEYS_BUTTON } from './BoardTools.tsx'
import { joinedWords } from './board-words.ts'
import { CardMenu } from './CardMenu.tsx'
import type { ItemActs } from './BoardItemView.tsx'
import { ExportDialog } from './ExportDialog.tsx'
import { KeysDialog } from './KeysDialog.tsx'
import { canUndo, unsentOf } from './undo-list.ts'
import { useBoardKeys } from './use-board-keys.ts'
import { NO_LIST } from '../bold-shell-model.ts'
import { focusBack } from '../move-from-hermes/MoveFrame.tsx'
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
  const [menu, setMenu] = useState<{ id: string; byKey: boolean } | null>(null)
  const [exporting, setExporting] = useState(false)
  /** The list of the keys is open; the focus goes back to where it was opened. */
  const [listing, setListing] = useState<typeof KEYS_BUTTON | typeof CANVAS | null>(null)
  const noPanel = useMediaQuery(NO_LIST)
  /** For a screen reader; the same words said twice are heard twice. */
  const [said, setSaid] = useState({ words: '', nth: 0 })
  const say = useCallback((words: string) => setSaid(({ nth }) => ({ words, nth: nth + 1 })), [])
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
      onLeave(saved) {
        scroller.current?.focus({ preventScroll: true })
        say(saved ? 'Text saved.' : 'Text left as it was.')
      },
      onMenu: (id) => setMenu({ id, byKey: false }),
    }),
    [session, say],
  )

  // Somebody may have deleted what was chosen.
  const chosenCard = selected !== null && view?.byId.has(selected) ? selected : null
  const chosenLink = view?.links.find(({ id }) => id === selected)?.id ?? null
  const from = connecting?.from && view?.byId.has(connecting.from) ? connecting.from : null

  /** A card as one end of the new connection. */
  function pick(id: string) {
    if (id === from || !view) return
    if (from === null) {
      setConnecting({ from: id })
      return say('Now choose the target.')
    }
    session.act((now) => connectedBy(now, from, id))
    setConnecting(null)
    say(joinedWords(view, from, id))
  }
  function add(kind: BoardItemKind, write = false) {
    const area = scroller.current
    const card = newCard(kind, newId(), {
      x: (area?.scrollLeft ?? 0) / zoom,
      y: (area?.scrollTop ?? 0) / zoom,
      w: (area?.clientWidth ?? 0) / zoom,
      h: (area?.clientHeight ?? 0) / zoom,
    })
    session.act((now) => {
      const next = acted(now, { type: 'add', item: card })
      return write ? begun(next, card) : next
    })
    setSelected(card.id)
  }
  function edit(id: string) {
    const card = view?.byId.get(id)
    if (!card || connecting) return
    setSelected(id)
    session.act((now) => begun(now, card))
  }
  function remove(id: string) {
    session.act((now) =>
      view?.byId.has(id) ? deleted(now, id) : acted(now, { type: 'disconnect', id }),
    )
    setSelected(null)
    say('Deleted. Undo with Control Z.')
    // The button that did it, and the menu, are off now.
    scroller.current?.focus({ preventScroll: true })
  }
  const undo = () => session.undo(() => say('Undone.'))

  const keys = useBoardKeys({
    ...{ view, zoom, scroller, say, edit, pick, undo },
    chosen: chosenCard ?? chosenLink,
    state: {
      editing: Boolean(model?.draft),
      dialog: menu !== null || exporting || listing !== null,
      connecting: connecting && (from === null ? 'first' : 'second'),
    },
    choose: setSelected,
    move: (id, by) => session.nudge(id, by, () => say('Moved.')),
    connect() {
      setConnecting({ from: chosenCard })
      say(chosenCard ? 'Now choose the target.' : 'Choose the first card.')
    },
    leaveConnect() {
      setConnecting(null)
      say('Not connected.')
    },
    remove: () => remove((chosenCard ?? chosenLink)!),
    menu: (id) => setMenu({ id, byKey: true }),
    add: (kind) => add(kind, true),
    zoomTo(to) {
      const next = to === 'whole' ? 1 : zoomed(zoom, to === 'in' ? ZOOM.step : -ZOOM.step)
      setZoom(next)
      say(`${Math.round(next * 100)}%`)
    },
    help: () => setListing(CANVAS),
  })

  const onPointerDown = useBoardPointer({
    zoom,
    scroller,
    placeOf: (id) => view?.byId.get(id),
    onDown(id, at) {
      if (!connecting) {
        // A frame lets the connections through; no other card does.
        const open = id === null || view?.byId.get(id)?.kind === 'frame'
        const link = view && open ? linkNear(view.links, view.byId, at) : null
        setSelected(link ?? id)
        return link !== null
      }
      if (id !== null) pick(id)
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

  const drawn = model.runs
    .filter(({ undoId }) => undoId === undefined)
    .map(({ runId, by }) => (
      <button
        key={runId}
        type="button"
        className={noPanel ? 'board-tool' : 'btn ghost'}
        onClick={() => {
          session.undoRun(runId, () => say('Undone.'))
          // The button goes now.
          scroller.current?.focus({ preventScroll: true })
        }}
      >
        Undo what {by.name} drew
      </button>
    ))
  return (
    <>
      <BoardTools
        connecting={connecting && (from === null ? 'first' : 'second')}
        canDelete={(chosenCard ?? chosenLink) !== null}
        canUndo={canUndo(model) || model.draft !== null}
        zoom={zoom}
        onAdd={(kind) => add(kind)}
        onConnect={() => setConnecting(connecting ? null : { from: null })}
        onDelete={() => remove((chosenCard ?? chosenLink)!)}
        onUndo={undo}
        onZoom={setZoom}
        onKeys={() => setListing(KEYS_BUTTON)}
        onExport={() => setExporting(true)}
      >
        {noPanel && drawn.length > 0 && <span className="board-drawn">{drawn}</span>}
      </BoardTools>
      <div className="board-cols">
        <div className="board-work">
          <BoardCanvas
            model={model}
            view={view}
            agents={agents}
            zoom={zoom}
            selected={chosenCard ?? chosenLink}
            from={from}
            menu={menu?.id ?? null}
            scroller={scroller}
            acts={acts}
            keys={keys}
            onPointerDown={onPointerDown}
            onEdit={edit}
            onMenu={(id, byKey) => {
              if (connecting) return
              setSelected(id)
              setMenu({ id, byKey })
            }}
            onChoose={(id, keep) => session.act((now) => chosen(now, id, keep))}
          />
          {view.items.length === 0 && model.questions.length === 0 && (
            <p className="board-empty">Nothing here yet. Add a sticky, or ask an agent to draw.</p>
          )}
          {menu !== null && menu.id === chosenCard && (
            <CardMenu
              key={menu.id}
              cardId={menu.id}
              back={menu.byKey ? scroller : undefined}
              onEdit={() => edit(menu.id)}
              onLayer={(to) => {
                session.act((now) => acted(now, { type: 'layer', id: menu.id, to }))
                say(to === 'front' ? 'Brought to the front.' : 'Sent to the back.')
              }}
              onDelete={() => remove(menu.id)}
              onClose={closeMenu}
            />
          )}
          <BoardStatus
            connected={connected}
            waiting={unsentOf(model)}
            error={error}
            notice={model.notice}
            onNotice={() => session.act((now) => ({ ...now, notice: null }))}
          />
        </div>
        <AskToDraw board={{ id: boardId, name }}>{drawn}</AskToDraw>
      </div>
      <p className="bold-sr-only" role="status">
        <span key={said.nth}>{said.words}</span>
      </p>
      {listing && (
        <KeysDialog
          onClose={() => {
            setListing(null)
            focusBack(listing)
          }}
        />
      )}
      {exporting && (
        <ExportDialog
          name={name}
          view={view}
          onClose={() => {
            setExporting(false)
            focusBack(EXPORT_BUTTON)
          }}
        />
      )}
    </>
  )
}
