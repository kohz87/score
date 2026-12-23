import type { BoardItemKind } from '@score/contract'
import { useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react'
import { edgePoint, reached, scrolledTo, tabOrder, type Box, type Point } from './board-geometry.ts'
import { keyAct, type KeyState } from './board-keys.ts'
import type { BoardView } from './board-view.ts'
import { cardWords, linkWords } from './board-words.ts'

export interface BoardKeys {
  view: BoardView | null
  zoom: number
  scroller: RefObject<HTMLElement | null>
  state: Omit<KeyState, 'leaving' | 'empty' | 'chosen'>
  /** The card or the connection that is chosen. */
  chosen: string | null
  choose(id: string | null): void
  say(words: string): void
  move(id: string, by: Point): void
  edit(id: string): void
  /** The chosen card is one end of the new connection. */
  pick(id: string): void
  connect(): void
  leaveConnect(): void
  remove(): void
  menu(id: string): void
  undo(): void
  add(kind: BoardItemKind): void
  zoomTo(to: 'in' | 'out' | 'whole'): void
  /** The list of the keys. */
  help(): void
}

/** The keys of the canvas, for its `onKeyDown` and `onBlur`: they work only while it has the focus itself. */
export function useBoardKeys(board: BoardKeys) {
  const { view, zoom, scroller, chosen } = board
  const leaving = useRef(false)
  /** What a key has chosen or moved comes into sight once it is drawn. */
  const follow = useRef(false)
  useLayoutEffect(() => {
    if (!follow.current) return
    follow.current = false
    const [area, box] = [scroller.current, chosen !== null && view ? boxOf(view, chosen) : null]
    if (!area || !box) return
    const scaled = { x: box.x * zoom, y: box.y * zoom, w: box.w * zoom, h: box.h * zoom }
    const sight = {
      x: area.scrollLeft,
      y: area.scrollTop,
      w: area.clientWidth,
      h: area.clientHeight,
    }
    const { x, y } = scrolledTo(sight, scaled)
    area.scrollLeft = x
    area.scrollTop = y
  })

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!view || event.target !== event.currentTarget || event.nativeEvent.isComposing) return
    const { key, shiftKey: shift, altKey: alt, repeat: again } = event
    if (key === 'Shift') return
    const item = chosen !== null && view.byId.has(chosen)
    const act = keyAct(
      { key, shift, alt, again, control: event.ctrlKey || event.metaKey },
      {
        ...board.state,
        chosen: chosen === null ? null : item ? 'item' : 'link',
        ...{ empty: view.items.length === 0, leaving: leaving.current },
      },
    )
    if (!act) return
    event.preventDefault()
    leaving.current = false
    switch (act.does) {
      case 'reach': {
        // A new connection begins and ends at cards.
        const links = board.state.connecting ? [] : view.links
        const items = view.items.map((seen) => seen.item)
        const next = reached(tabOrder(items, links), chosen, act.by)
        if (next === null) return
        follow.current = true
        board.choose(next)
        const card = view.byId.get(next)
        const link = view.links.find(({ id }) => id === next)
        board.say(card ? cardWords(view)(card) : link ? linkWords(link, view) : '')
        return
      }
      case 'move':
        follow.current = true
        return board.move(chosen!, act)
      case 'edit':
        return board.edit(chosen!)
      case 'pick':
        return board.pick(chosen!)
      case 'menu':
        return board.menu(chosen!)
      case 'connect':
        return board.connect()
      case 'leave connect':
        return board.leaveConnect()
      case 'let go':
        leaving.current = true
        board.choose(null)
        return board.say('Nothing is chosen. Tab leaves the board.')
      case 'delete':
        return board.remove()
      case 'undo':
        return board.undo()
      case 'add':
        follow.current = true
        return board.add(act.kind)
      case 'zoom':
        return board.zoomTo(act.to)
      case 'help':
        return board.help()
    }
  }
  return {
    onKeyDown,
    onBlur() {
      leaving.current = false
    },
  }
}

function boxOf({ byId, links }: BoardView, id: string): Box | null {
  const card = byId.get(id)
  if (card) return card
  const link = links.find((one) => one.id === id)
  const [from, to] = [link && byId.get(link.from), link && byId.get(link.to)]
  if (!from || !to) return null
  const [a, b] = [edgePoint(from, to), edgePoint(to, from)]
  return {
    ...{ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) },
    ...{ w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) },
  }
}
