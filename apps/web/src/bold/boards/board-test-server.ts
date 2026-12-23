import {
  boardLayerOf,
  boardWithinOf,
  type Board,
  type BoardAuthor,
  type BoardChange,
  type BoardChangeRequest,
  type BoardChangeResult,
  type BoardChanges,
  type BoardNewItem,
  type BoardUndoRequest,
  type BoardUndoResponse,
  type StoredBoardChange,
} from '@score/contract'
import { connected, copyOf, draw, YOU, type BoardCopy } from './board-copy.ts'
import { undoOn } from './board-test-undo.ts'

// A server of boards for tests (unit tests here and e2e/v2-boards-page.spec.ts), written from contract section 28: numbers
// without gaps, the first answer for an id that comes again, conflicts, cards that are gone. Not part of the app.

export const agentOf = (id: string): BoardAuthor => ({ kind: 'agent', id, name: id })

let made = 0
/** An id that is a UUID, and the same in every run. */
export const testId = (): string => `00000000-0000-4000-8000-${String(++made).padStart(12, '0')}`

export const testCard = (over: Partial<BoardNewItem> = {}): BoardNewItem => ({
  ...{ id: testId(), kind: 'sticky', x: 60, y: 90, w: 180, h: 80, colour: '#ffd666' },
  text: 'Draft notes',
  ...over,
})

/** A picture of 1,600 × 900; the scripted servers ask nobody whether its file is there. */
export const testImage = (over: Partial<BoardNewItem> = {}): BoardNewItem =>
  testCard({
    ...{ kind: 'image', w: 480, h: 270, text: 'Floor plan', colour: '#2a2f39' },
    ...{ image: { mediaId: '00000000-0000-4000-a000-000000000001', w: 1_600, h: 900 }, ...over },
  })

export class TestBoard {
  copy: BoardCopy = { seq: 0, items: new Map(), links: new Map() }
  history: StoredBoardChange[] = []
  /** The board before each change of the history. */
  private before: BoardCopy[] = []
  private undos = new Map<string, BoardUndoResponse>()
  private answers = new Map<string, BoardChangeResult>()
  /** Who wrote the text a card has now. */
  private textBy = new Map<string, BoardAuthor>()
  /** How many cards it holds; one more is refused. */
  most = 2_000
  /** Told of each change, once and in turn. */
  onChange: (change: StoredBoardChange) => void = () => {}

  constructor(
    readonly id = 'board-1',
    public name = 'Release 2.4 plan',
  ) {}

  send(requests: readonly BoardChangeRequest[], by: BoardAuthor = YOU) {
    const results = requests.map(({ changeId, change }) => {
      const known = this.answers.get(changeId)
      if (known) return known
      const result = this.apply(changeId, change, by)
      this.answers.set(changeId, result)
      return result
    })
    return { seq: this.copy.seq, results }
  }
  /** One change of somebody else, in a run when it is an agent that was asked to draw. */
  act(
    change: BoardChange,
    by: BoardAuthor = agentOf('builder'),
    runId: string | null = null,
  ): BoardChangeResult {
    this.runId = runId
    const [result] = this.send([{ changeId: testId(), change }], by).results
    this.runId = null
    return result!
  }
  private runId: string | null = null

  undo(request: BoardUndoRequest, by: BoardAuthor = YOU): BoardUndoResponse {
    const known = this.undos.get(request.changeId)
    if (known) return { ...known, seq: this.copy.seq }
    const { history, before } = this
    const answer = undoOn(
      {
        ...{ history, before, now: () => this.copy },
        store: (change, who, { changeId, ...back }) => this.store(changeId, change, who, back),
      },
      request,
      by,
    )
    this.undos.set(request.changeId, answer)
    return answer
  }

  since(seq: number): BoardChanges {
    const reset = seq > this.copy.seq || this.copy.seq - seq > 500
    return { seq: this.copy.seq, reset, changes: reset ? [] : this.history.slice(seq) }
  }
  read(): Board {
    const { seq, items, links } = this.copy
    return {
      ...{ id: this.id, name: this.name, seq },
      ...{ items: [...items.values()], links: [...links.values()] },
    }
  }

  private apply(changeId: string, change: BoardChange, by: BoardAuthor): BoardChangeResult {
    const { items, links } = this.copy
    const gone = { status: 'gone' } as const
    if (change.type === 'connect') {
      if (!items.has(change.from) || !items.has(change.to)) return gone
      if (connected(links.values(), change.from, change.to)) {
        const first = this.history.findLast(
          ({ change: old }) =>
            old.type === 'connect' && old.from === change.from && old.to === change.to,
        )!
        return { status: 'applied', seq: first.seq }
      }
    } else if (change.type === 'disconnect') {
      if (!links.has(change.id)) return gone
    } else if (change.type !== 'add') {
      const item = items.get(change.id)
      if (!item) return gone
      if (change.type === 'text' && change.baseRev !== item.textRev)
        return {
          ...{ status: 'conflict', current: item.text, currentRev: item.textRev },
          by: this.textBy.get(item.id) ?? item.by,
        }
    }
    if (change.type === 'add' && items.size >= this.most)
      return { status: 'refused', reason: 'This board is full.' }
    return { status: 'applied', seq: this.store(changeId, change, by) }
  }

  private store(
    changeId: string,
    change: BoardChange,
    by: BoardAuthor,
    back?: Partial<StoredBoardChange>,
  ): number {
    const seq = this.copy.seq + 1
    const stored: StoredBoardChange = {
      ...{
        boardId: this.id,
        seq,
        changeId,
        change,
        by,
        owner: null,
        layer: boardLayerOf(change, seq),
      },
      ...{ runId: this.runId, at: '2026-12-23T08:00:00.000Z', undoes: null },
      ...(back ?? { within: boardWithinOf(change, this.copy.items.values()) }),
    }
    this.before.push(this.copy)
    const next = copyOf(this.read())
    draw(next.items as Map<string, never>, next.links as Map<string, never>, change, stored)
    this.copy = { ...next, seq }
    if (change.type === 'text') this.textBy.set(change.id, by)
    this.history.push(stored)
    this.onChange(stored)
    return seq
  }
}
