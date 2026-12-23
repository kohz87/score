import type {
  BoardAuthor,
  BoardChange,
  BoardUndoRequest,
  BoardUndoResponse,
  StoredBoardChange,
} from '@score/contract'
import type { BoardCopy } from './board-copy.ts'

// Undo of the scripted server (board-test-server.ts), written from contract section 28: only one's own change, only once, and only
// while nobody has worked on the same thing since. Not part of the app.

type Back = Partial<Pick<StoredBoardChange, 'owner' | 'layer' | 'within'>>
export interface Undoing {
  history: readonly StoredBoardChange[]
  /** The board as it was before each change. */
  before: readonly BoardCopy[]
  now(): BoardCopy
  store(
    change: BoardChange,
    by: BoardAuthor,
    back: Back & { changeId: string; undoes: number },
  ): void
}

const idOf = (change: BoardChange) => (change.type === 'add' ? change.item.id : change.id)
/** What a change sets, as far as an undo cares: the size of an image is its own thing, that of any other card goes with its place. */
const setBy = (change: BoardChange, isImage: boolean): string[] => {
  if (change.type !== 'size') return [change.type]
  const places = !isImage || change.x !== undefined || change.y !== undefined
  return [...(places ? ['move'] : []), ...(isImage ? ['size'] : [])]
}
const same = (a: BoardAuthor, b: BoardAuthor) => a.kind === b.kind && a.id === b.id

export function undoOn(
  board: Undoing,
  request: BoardUndoRequest,
  by: BoardAuthor,
): BoardUndoResponse {
  const undone: number[] = []
  const stayed: BoardUndoResponse['stayed'] = []
  const taken = () => new Set(board.history.map(({ undoes }) => undoes))
  const targets =
    'seqs' in request
      ? [...new Set(request.seqs)].sort((a, b) => b - a)
      : 'seq' in request
        ? [request.seq]
        : board.history
            .filter(({ runId, seq }) => runId === request.runId && !taken().has(seq))
            .map(({ seq }) => seq)
            .reverse()
  let nth = 0
  const store = (change: BoardChange, undoes: number, back: Back = {}) => {
    nth += 1
    const changeId = nth === 1 ? request.changeId : `${request.changeId}.${nth}`
    board.store(change, by, { ...back, changeId, undoes })
  }
  for (const seq of targets) {
    const reason = undoOne(board, seq, 'runId' in request ? null : by, by, store)
    if (reason === null) undone.push(seq)
    else stayed.push({ seq, reason })
  }
  return { seq: board.now().seq, undone, stayed }
}

function undoOne(
  { history, before, now }: Undoing,
  seq: number,
  maker: BoardAuthor | null,
  caller: BoardAuthor,
  store: (change: BoardChange, undoes: number, back?: Back) => void,
): string | null {
  const row = history[seq - 1]
  if (!row) return 'There is no such change on this board.'
  if (maker && !same(row.by, maker)) return 'Only the one who made a change can take it back.'
  const undone = new Set(history.map(({ undoes }) => undoes))
  if (undone.has(seq)) return 'This was taken back already.'
  if (row.undoes !== null) return 'An undo can’t be taken back.'
  const { change } = row
  const { items, links } = now()
  const old = before[seq - 1]!
  /** What counts since: neither undos nor what they took back. */
  const since = history.slice(seq).filter((one) => one.undoes === null && !undone.has(one.seq))
  const changedBy = (who: BoardAuthor) =>
    `${who.name} ${same(who, caller) && who.kind === 'person' ? 'have' : 'has'} changed this card since.`
  const id = idOf(change)
  switch (change.type) {
    case 'add': {
      if (!items.has(id)) return 'This card was deleted since.'
      const other = since.findLast(
        (one) =>
          !same(one.by, row.by) &&
          (idOf(one.change) === id ||
            (one.change.type === 'connect' && [one.change.from, one.change.to].includes(id))),
      )
      if (other) return changedBy(other.by)
      store({ type: 'delete', id }, seq)
      return null
    }
    case 'move':
    case 'size':
    case 'text':
    case 'layer': {
      const item = items.get(id)
      if (!item) return 'This card was deleted since.'
      const isImage = item.image !== undefined
      const other = since.findLast(
        (one) =>
          idOf(one.change) === id &&
          setBy(one.change, isImage).some((thing) => setBy(change, isImage).includes(thing)),
      )
      if (other) return changedBy(other.by)
      const { x, y, w, h, text, layer, within } = old.items.get(id)!
      if (change.type === 'move') store({ type: 'move', id, x, y }, seq)
      else if (change.type === 'size') {
        const places = setBy(change, isImage).includes('move') && { x, y }
        store({ type: 'size', id, w, ...(!isImage && { h }), ...places }, seq)
      } else if (change.type === 'text')
        store({ type: 'text', id, text, baseRev: item.textRev }, seq)
      else
        store({ ...change, to: change.to === 'front' ? 'back' : 'front' }, seq, { layer, within })
      return null
    }
    case 'delete': {
      const { textRev, layer, within, by: owner, ...item } = old.items.get(id)!
      void textRev
      store({ type: 'add', item }, seq, { owner, layer, within })
      for (const { by: linked, ...link } of old.links.values())
        if (
          (link.from === id || link.to === id) &&
          now().items.has(link.from) &&
          now().items.has(link.to)
        )
          store({ type: 'connect', ...link }, seq, { owner: linked })
      return null
    }
    case 'connect':
      if (!links.has(id)) return 'This connection was removed since.'
      store({ type: 'disconnect', id }, seq)
      return null
    case 'disconnect': {
      const { by: owner, ...link } = old.links.get(id)!
      if (!items.has(link.from) || !items.has(link.to))
        return 'A card at one end of this connection was deleted since.'
      for (const { from, to } of links.values())
        if (from === link.from && to === link.to)
          return 'These two cards were connected again since.'
      store({ type: 'connect', ...link }, seq, { owner })
      return null
    }
  }
}
