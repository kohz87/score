import type { AgentSummary } from '@score/contract'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { newId } from '../../data/ids.ts'
import { useMediaQuery } from '../../data/use-media.ts'
import { AskToDraw } from './AskToDraw.tsx'
import { clipOf, fits, freshClip, middleOf, noteOf, TEXT_CUT, TOO_MANY } from './board-clip.ts'
import type { Clip, Pasted } from './board-clip.ts'
import { linkNear, newCard, pulled, ZOOM, zoomed } from './board-geometry.ts'
import type { DrawnKind, Point } from './board-geometry.ts'
import { addedTogether, deletedTogether, placedAround } from './board-group.ts'
import {
  acted,
  begun,
  chosen,
  connectedBy,
  dropped,
  ended,
  givenUp,
  typing,
} from './board-model.ts'
import { BoardCanvas, CANVAS } from './BoardCanvas.tsx'
import { BoardStatus } from './BoardStatus.tsx'
import { BoardTools, EXPORT_BUTTON, KEYS_BUTTON } from './BoardTools.tsx'
import { middleOfSight, sightOf } from './board-sight.ts'
import { ImageChooser } from './BoardUploads.tsx'
import { joinedWords } from './board-words.ts'
import { CardMenu } from './CardMenu.tsx'
import type { ItemActs } from './BoardItemView.tsx'
import { ExportDialog } from './ExportDialog.tsx'
import { KeysDialog } from './KeysDialog.tsx'
import { canUndo, unsentOf } from './undo-list.ts'
import { useBoardChoice } from './use-board-choice.ts'
import { useBoardClipboard } from './use-board-clipboard.ts'
import { useBoardDrop } from './use-board-drop.ts'
import { useBoardImages } from './use-board-images.ts'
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
  const chooser = useRef<HTMLInputElement>(null)
  const choice = useBoardChoice(view, say)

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
  function add(kind: DrawnKind, write = false) {
    const card = newCard(kind, newId(), sightOf(scroller.current, zoom))
    session.act((now) => {
      const next = acted(now, { type: 'add', item: card })
      return write ? begun(next, card) : next
    })
    choice.choose(card.id)
  }
  const taken = () => view?.byId.values() ?? []
  const middle = () => middleOfSight(scroller.current, zoom)
  const notice = (words: string) => session.act((now) => ({ ...now, notice: words }))
  function addClip(clip: Clip, at: Point) {
    if (!fits(clip)) return notice(TOO_MANY)
    const fresh = freshClip(clip, at, taken())
    session.act((now) => addedTogether(now, fresh))
    choice.chooseThese(fresh.cards.map(({ id }) => id))
  }
  function paste(pasted: Pasted, at: Point | null) {
    if (pasted.kind === 'files') return addImages(pasted.files, at)
    if (pasted.kind === 'cards') return addClip(pasted.clip, at ?? middle())
    const note = noteOf(pasted.text)
    if (!note) return
    const [card] = placedAround([note.card], at ?? middle(), taken())
    session.act((now) => ({
      ...acted(now, { type: 'add', item: card! }),
      notice: note.cut ? TEXT_CUT : null,
    }))
    choice.choose(card!.id)
    say('Pasted as a sticky.')
  }
  function duplicate() {
    if (!view || !choice.ids.size) return
    const clip = clipOf(view, choice.ids)
    const { x, y } = middleOf(clip)
    addClip(clip, { x: x + 20, y: y + 20 })
  }
  const images = useBoardImages({
    ...{ taken, notice, say },
    sight: () => sightOf(scroller.current, zoom),
    add(card) {
      session.act((now) => acted(now, { type: 'add', item: card }))
      choice.imageCame(card.id)
    },
  })
  function addImages(files: File[], at: Point | null) {
    choice.awaitImages()
    void images.take(files, () => at ?? middle())
  }
  function edit(id: string) {
    const card = view?.byId.get(id)
    if (!card || connecting) return
    choice.choose(id)
    session.act((now) => begun(now, card))
  }
  function remove() {
    const { ids, link } = choice
    session.act((now) =>
      link === null ? deletedTogether(now, ids) : acted(now, { type: 'disconnect', id: link }),
    )
    choice.choose(null)
    say(`${ids.size > 1 ? `${ids.size} cards deleted` : 'Deleted'}. Undo with Control Z.`)
    // The button that did it, and the menu, are off now.
    scroller.current?.focus({ preventScroll: true })
  }
  const undo = () => session.undo(() => say('Undone.'))

  const editing = Boolean(model?.draft)
  const dialog = menu !== null || exporting || listing !== null
  const canPaste = phase === 'ready' && !connecting
  const clipboard = useBoardClipboard({
    ...{ view, zoom, scroller, say, notice, paste, cut: remove },
    ids: choice.ids,
    ready: canPaste && !editing && !dialog,
  })
  const over = useBoardDrop({
    ...{ zoom, scroller },
    onFiles: (files, at) => canPaste && addImages(files, at),
  })
  const chosenCard = choice.card
  const keys = useBoardKeys({
    ...{ view, zoom, scroller, say, edit, pick, undo, remove, duplicate },
    chosen: choice.last,
    ...{ several: choice.several, keeps: choice.keeps, keep: choice.keep },
    chooseAll: () => choice.chooseThese(view?.items.map(({ item }) => item.id) ?? []),
    addImages: () => chooser.current?.click(),
    resize: (id, by) => session.nudge(id, { w: by }, () => say('Size changed.')),
    state: {
      ...{ editing, dialog },
      connecting: connecting && (from === null ? 'first' : 'second'),
    },
    choose: choice.choose,
    reach: choice.reach,
    move: (id, by) => session.nudge(id, by, () => say('Moved.')),
    connect() {
      setConnecting({ from: chosenCard })
      say(chosenCard ? 'Now choose the target.' : 'Choose the first card.')
    },
    leaveConnect() {
      setConnecting(null)
      say('Not connected.')
    },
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
    onDown(id, at, shift) {
      if (!connecting) {
        if (shift && id !== null) {
          choice.toggle(id)
          return true
        }
        // A frame lets the connections through; no other card does.
        const open = id === null || view?.byId.get(id)?.kind === 'frame'
        const link = view && open ? linkNear(view.links, view.byId, at) : null
        choice.choose(link ?? id)
        return link !== null
      }
      if (id !== null) pick(id)
      return true
    },
    onDrag: (id, to) => session.act((now) => ({ ...now, drag: { id, ...to } })),
    onPull(id, from, by) {
      const image = view?.byId.get(id)?.image
      if (!image) return
      const { x, y } = from
      session.act((now) => ({ ...now, drag: { id, x, y, w: pulled(image, from, by) } }))
    },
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
        canDelete={choice.last !== null}
        canUndo={canUndo(model) || model.draft !== null}
        zoom={zoom}
        onAdd={(kind) => add(kind)}
        onImage={() => chooser.current?.click()}
        onConnect={() => setConnecting(connecting ? null : { from: null })}
        onDelete={remove}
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
            ids={choice.ids}
            card={chosenCard}
            link={choice.link}
            from={from}
            menu={menu?.id ?? null}
            uploads={images.list}
            onAgain={images.again}
            onDrop={images.drop}
            over={over}
            scroller={scroller}
            acts={acts}
            keys={keys}
            onPointerDown={onPointerDown}
            onEdit={edit}
            onMenu={(id, byKey) => {
              if (connecting) return
              // The menu of one of several is for all of them.
              if (!choice.ids.has(id)) choice.choose(id)
              setMenu({ id, byKey })
            }}
            onChoose={(id, keep) => session.act((now) => chosen(now, id, keep))}
          />
          {view.items.length === 0 && model.questions.length === 0 && !images.list.length && (
            <p className="board-empty">
              Nothing here yet. Add a sticky, paste an image, or ask an agent to draw.
            </p>
          )}
          {menu !== null && choice.ids.has(menu.id) && (
            <CardMenu
              key={menu.id}
              cardId={menu.id}
              count={choice.ids.size}
              image={view.byId.get(menu.id)?.image !== undefined}
              back={menu.byKey ? scroller : undefined}
              onEdit={() => edit(menu.id)}
              onLayer={(to) => {
                session.act((now) => acted(now, { type: 'layer', id: menu.id, to }))
                say(to === 'front' ? 'Brought to the front.' : 'Sent to the back.')
              }}
              onCopy={clipboard.copy}
              onPaste={() => {
                const { x, y, w, h } = view.byId.get(menu.id)!
                void clipboard.paste({ x: x + w / 2 + 40, y: y + h / 2 + 40 })
              }}
              onDuplicate={duplicate}
              onDelete={remove}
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
      <ImageChooser field={chooser} onFiles={(files) => addImages(files, null)} />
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
