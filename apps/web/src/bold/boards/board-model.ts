import {
  BoardTextSchema,
  type Board,
  type BoardAuthor,
  type BoardChange,
  type BoardChangeRequest,
  type BoardChangeResult,
  type BoardNewItem,
  type StoredBoardChange,
} from '@score/contract'
import { newId } from '../../data/ids.ts'
import { connected, copyOf, draw, type BoardCopy } from './board-copy.ts'
import type { Point } from './board-geometry.ts'
import { refreshed, type Question } from './board-questions.ts'
import {
  forgotten,
  hiddenOf,
  noted,
  numbered,
  runDrew,
  undosAsked,
  type Act,
  type DrawnRun,
} from './undo-list.ts'

// What one browser knows of a board (RT.U2-4): the server's copy, one's own changes that the copy doesn't hold yet, the text
// being typed and the card being dragged. Pure: every function gives a new model. What is drawn of it is in board-view.ts.

/** One's own change, from the act until the server's copy holds it. */
export interface Waiting {
  changeId: string
  /** A text's `baseRev` means nothing while `after` is set. */
  change: BoardChange
  /** Of a text: one's own change that sets the text before it. Its number becomes the `baseRev`. */
  after?: string | undefined
  /** Of a text: the card as it was, so that the text has a place when the card is gone. */
  card?: BoardNewItem | undefined
  /** Of an `add`: its text was typed, so it may not go with the card. */
  typed?: boolean | undefined
  /** It was sent, so it stays as it is: the same id with another change would get the first one's answer. */
  sent?: boolean | undefined
  /** The undos that were asked for before it: it leaves once they are answered, for it may build on what they bring back. */
  behind?: readonly string[] | undefined
  /** The number it got. It waits only for the copy to get there. */
  seq?: number | undefined
}

export interface Draft {
  id: string
  text: string
  /** The text, and what set it, when the person began. */
  before: string
  baseRev: number
  after?: string | undefined
  card: BoardNewItem
}

/** Cards that are being moved, each with its place now; or one that is made larger or smaller: what isn't named stays. */
export type Drag = { places: ReadonlyMap<string, Point> } | Pull
export type Pull = { id: string; w: number } & Partial<Record<'x' | 'y' | 'h', number>>

export interface BoardModel {
  server: BoardCopy
  waiting: readonly Waiting[]
  questions: readonly Question[]
  draft: Draft | null
  drag: Drag | null
  /** Who deleted which card, for "builder deleted this card". */
  deletedBy: ReadonlyMap<string, BoardAuthor>
  /** One's own last acts, for Undo. */
  acts: readonly Act[]
  runs: readonly DrawnRun[]
  /** The last thing that didn't work, as a sentence. */
  notice: string | null
}

export const modelOf = (
  board: Pick<Board, 'seq' | 'items' | 'links'>,
  kept: Partial<Pick<BoardModel, 'waiting' | 'questions' | 'draft' | 'acts'>> = {},
): BoardModel =>
  loaded(
    {
      server: { seq: 0, items: new Map(), links: new Map() },
      ...{ waiting: [], questions: [], draft: null, acts: [], ...kept },
      ...{ drag: null, deletedBy: new Map(), runs: [], notice: null },
    },
    board,
  )

/** The whole board anew. One's own changes stay until the server's copy holds them. */
export function loaded(
  model: BoardModel,
  board: Pick<Board, 'seq' | 'items' | 'links'>,
): BoardModel {
  const server = copyOf(board)
  // A number the board hasn't got: it is asked for again, which gives the same answer or, on a board that was put back from
  // a copy, a new one.
  const waiting = model.waiting.map((one) =>
    one.seq !== undefined && one.seq > server.seq ? { ...one, seq: undefined } : one,
  )
  return {
    ...model,
    server,
    waiting: waiting.filter(({ seq }) => seq === undefined),
    acts: numbered(forgotten(model.acts, server.seq), waiting, server),
    questions: model.questions.flatMap((one) => refreshed(one, server, null) ?? []),
  }
}

/** `gap`: a change is missing before these, so the browser asks for the ones after its number. */
export function received(
  model: BoardModel,
  changes: readonly StoredBoardChange[],
): { model: BoardModel; gap: boolean } {
  const items = new Map(model.server.items)
  const links = new Map(model.server.links)
  const deletedBy = new Map(model.deletedBy)
  let next = model
  let { seq } = model.server
  let gap = false
  for (const stored of changes) {
    if (stored.seq <= seq) continue
    if (stored.seq > seq + 1) {
      gap = true
      break
    }
    seq = stored.seq
    const { change, by } = stored
    draw(items, links, change, stored)
    if (change.type === 'delete') deletedBy.set(change.id, by)
    const id = change.type === 'add' ? change.item.id : 'id' in change ? change.id : ''
    if (next.questions.some((question) => question.id === id))
      next = {
        ...next,
        questions: next.questions.flatMap((question) =>
          question.id === id ? (refreshed(question, { items }, by) ?? []) : [question],
        ),
      }
    if (by.kind === 'agent' && stored.runId !== null && stored.undoes === null)
      next = { ...next, runs: runDrew(next.runs, stored.runId, by, seq) }
    next = settled(next, stored.changeId, seq)
  }
  if (seq === model.server.seq) return { model, gap }
  return {
    model: {
      ...next,
      ...{ server: { seq, items, links }, deletedBy },
      waiting: next.waiting.filter((one) => one.seq === undefined || one.seq > seq),
      acts: numbered(next.acts, next.waiting, { seq, links }),
    },
    gap,
  }
}

/** One's own change has a number: what was typed on top of it can be sent now. */
function settled(model: BoardModel, changeId: string, seq: number): BoardModel {
  const { draft } = model
  if (!model.waiting.some((one) => one.changeId === changeId) && draft?.after !== changeId)
    return model
  return {
    ...model,
    waiting: model.waiting.map((one) => {
      if (one.changeId === changeId) return { ...one, seq }
      if (one.after !== changeId || one.change.type !== 'text') return one
      return { ...one, after: undefined, change: { ...one.change, baseRev: seq } }
    }),
    draft: draft?.after === changeId ? { ...draft, after: undefined, baseRev: seq } : draft,
  }
}

const NOT_ADDED = 'This card couldn’t be added.'

/** The server's answer to one of the changes. */
export function answered(
  model: BoardModel,
  changeId: string,
  result: BoardChangeResult,
): BoardModel {
  if (result.status === 'applied') {
    const next = settled(model, changeId, result.seq)
    const { seq } = next.server
    return {
      ...next,
      waiting: next.waiting.filter((one) => one.seq === undefined || one.seq > seq),
      acts: numbered(next.acts, next.waiting, next.server),
    }
  }
  const one = model.waiting.find((waiting) => waiting.changeId === changeId)
  if (!one) return model
  const { change } = one
  // A text that was typed on top of this one shares its fate.
  const above = model.waiting.find((waiting) => waiting.after === changeId)
  const { draft } = model
  const waiting = model.waiting.filter((other) => other !== one && other !== above)
  // What the person has taken back already asks and says nothing.
  const hidden = model.acts.some((act) => act.changeId === changeId && act.undoId !== undefined)
  const next: BoardModel = {
    ...model,
    waiting,
    acts: numbered(model.acts, waiting, model.server),
    draft:
      draft?.after === changeId
        ? {
            ...draft,
            after: undefined,
            baseRev: change.type === 'text' ? change.baseRev : draft.baseRev,
          }
        : draft,
  }
  // What the card asks about already was typed after this one, too.
  const cardId = change.type === 'add' ? change.item.id : change.id
  const later =
    model.questions.find(({ id }) => id === cardId)?.mine ??
    (above?.change.type === 'text' ? above.change.text : undefined)
  if (change.type === 'text') {
    if (hidden && later === undefined) return next
    const card = one.card!
    const mine = later ?? change.text
    if (result.status === 'conflict') {
      const { current: theirs, currentRev: rev, by } = result
      return asked(next, { kind: 'conflict', id: change.id, mine, theirs, rev, by, card })
    }
    if (result.status === 'gone')
      return asked(next, {
        ...{ kind: 'gone', id: change.id, mine, card },
        by: model.deletedBy.get(change.id) ?? null,
      })
    return asked(next, { kind: 'refused', id: change.id, mine, reason: result.reason, card })
  }
  if (change.type === 'add') {
    const reason = result.status === 'refused' ? result.reason : NOT_ADDED
    // Whoever is typing in it goes on: the card stays until they have chosen.
    const now = draft?.id === change.item.id ? draft.text : undefined
    const mine = now ?? later ?? (one.typed && !hidden ? change.item.text : undefined)
    return mine === undefined
      ? hidden
        ? next
        : { ...next, notice: reason }
      : asked(next, { kind: 'refused', id: change.item.id, mine, reason, card: change.item })
  }
  if (hidden) return next
  if (result.status === 'refused') return { ...next, notice: result.reason }
  // A card that is gone is seen to be gone; an arrow that doesn't come needs a word.
  return change.type === 'connect'
    ? // Not when the card never came, and that has been said.
      {
        ...next,
        notice: next.notice ?? 'One of the two cards was deleted, so they weren’t connected.',
      }
    : next
}

/** Puts the question on the screen, unless the copy has answered it already. */
function asked(model: BoardModel, question: Question): BoardModel {
  const now = refreshed(question, model.server, null)
  const others = model.questions.filter(({ id }) => id !== question.id)
  return { ...model, questions: now ? [...others, now] : others }
}

type Done = Exclude<BoardChange, { type: 'text' }>
const waits = (model: BoardModel): Pick<Waiting, 'behind'> => {
  const behind = undosAsked(model)
  return behind.length ? { behind } : {}
}
const linkOf = (change: BoardChange) => (change.type === 'connect' ? change.id : undefined)

/** One's own act. It is on the screen at once. */
export function acted(
  model: BoardModel,
  change: Done,
  more: Pick<Waiting, 'typed'> = {},
): BoardModel {
  const mine: Waiting = { changeId: newId(), change, ...waits(model), ...more }
  const steps = new Set(model.acts.flatMap((act) => (act.step === undefined ? [] : act.changeId)))
  // Several moves of a card without a connection are one; but not with a move of several cards, nor across a new size, which may
  // have set the place too. Each new size is an act of its own, as it is when the connection is quick.
  const at =
    change.type === 'move'
      ? model.waiting.findIndex(
          (one, nth) =>
            !one.sent &&
            !steps.has(one.changeId) &&
            one.change.type === 'move' &&
            one.change.id === change.id &&
            !model.waiting
              .slice(nth)
              .some((later) => later.change.type === 'size' && later.change.id === change.id),
        )
      : -1
  const act: Act = { changeId: mine.changeId, link: linkOf(change) }
  return {
    ...model,
    ...{ notice: null, waiting: put(model.waiting, at, mine) },
    acts: noted(model.acts, [act], model.waiting[at]?.changeId),
  }
}

/** Many changes as one act, which one Undo takes back. */
export function actedTogether(model: BoardModel, changes: readonly Done[]): BoardModel {
  if (!changes.length) return model
  const step = newId()
  const behind = waits(model)
  const mine = changes.map((change): Waiting => ({ changeId: newId(), change, ...behind }))
  const acts = mine.map(({ changeId, change }): Act => ({ changeId, link: linkOf(change), step }))
  return {
    ...model,
    ...{ notice: null, waiting: [...model.waiting, ...mine], acts: noted(model.acts, acts) },
  }
}

const put = (list: readonly Waiting[], at: number, one: Waiting): Waiting[] =>
  at < 0 ? [...list, one] : list.with(at, one)

/** A connection, unless there is one from this card to that one already. */
export function connectedBy(model: BoardModel, from: string, to: string): BoardModel {
  // One that is being taken back doesn't count.
  const hidden = hiddenOf(model)
  const going = new Set(model.acts.flatMap((act) => (hidden.has(act.changeId) ? act.link : [])))
  const mine = model.waiting.flatMap(({ change }) => (change.type === 'connect' ? [change] : []))
  const links = [...model.server.links.values(), ...mine].filter(({ id }) => !going.has(id))
  if (from === to || connected(links, from, to)) return model
  return acted(model, { type: 'connect', id: newId(), from, to })
}

function typedText(
  model: BoardModel,
  { id, text, baseRev, after, card }: Omit<Draft, 'before'>,
): BoardModel {
  const base = model.waiting.findIndex((one) => one.changeId === after)
  const under = model.waiting[base]
  const change = { type: 'text', id, text, baseRev } as const
  // The text under it never left: this one takes its place, and what it stood on.
  if (under && !under.sent && under.change.type === 'text') {
    const { baseRev: first } = under.change
    const mine = { ...under, changeId: newId(), change: { ...change, baseRev: first } }
    return {
      ...model,
      ...{ notice: null, waiting: put(model.waiting, base, mine) },
      acts: noted(model.acts, [{ changeId: mine.changeId }], under.changeId),
    }
  }
  const mine: Waiting = { changeId: newId(), change, after: under && after, card, ...waits(model) }
  return {
    ...model,
    ...{ notice: null, waiting: [...model.waiting, mine] },
    acts: noted(model.acts, [{ changeId: mine.changeId }]),
  }
}

/** Only what a new card may hold: the contract takes nothing else, neither when the card is put back nor from this tab's store. */
export const asNew = (item: BoardNewItem): BoardNewItem => {
  const { id, kind, x, y, w, h, colour, text, image } = item
  return { id, kind, x, y, w, h, colour, text, ...(image && { image }) }
}

/** The person begins to type in a card. Not while it asks something: then there are two texts to choose from. */
export function begun(model: BoardModel, item: BoardNewItem): BoardModel {
  const card = asNew(item)
  if (model.draft || model.questions.some(({ id }) => id === card.id)) return model
  const own = model.waiting.findLast(
    ({ change }) =>
      (change.type === 'text' && change.id === card.id) ||
      (change.type === 'add' && change.item.id === card.id),
  )
  const draft: Draft = {
    ...{ id: card.id, text: card.text, before: card.text, card },
    baseRev: own?.seq ?? model.server.items.get(card.id)?.textRev ?? 1,
    after: own?.seq === undefined ? own?.changeId : undefined,
  }
  return { ...model, draft }
}

export const typing = (model: BoardModel, text: string): BoardModel =>
  model.draft ? { ...model, draft: { ...model.draft, text } } : model

export const givenUp = (model: BoardModel): BoardModel => ({ ...model, draft: null })

/** What was typed becomes a change or, when the card went meanwhile, a question. */
export function ended(model: BoardModel): BoardModel {
  const { draft } = model
  if (!draft) return model
  const next = { ...model, draft: null }
  const text = BoardTextSchema.parse(draft.text)
  if (text === draft.before) return next
  const { id, card } = draft
  const open = model.questions.find((question) => question.id === id)
  if (open) return asked(next, { ...open, mine: text })
  const own = model.waiting.some(({ change }) => change.type === 'add' && change.item.id === id)
  if (!own && !model.server.items.has(id))
    return asked(next, {
      ...{ kind: 'gone', id, mine: text, card },
      by: model.deletedBy.get(id) ?? null,
    })
  return typedText(next, { ...draft, text })
}

/** The person's choice: their own text, or what is there without it. */
export function chosen(model: BoardModel, id: string, keep: 'mine' | 'theirs'): BoardModel {
  const question = model.questions.find((one) => one.id === id)
  if (!question) return model
  const next = { ...model, questions: model.questions.filter((one) => one !== question) }
  if (keep === 'theirs') return next
  const { mine: text, card } = question
  const now = model.server.items.get(id)
  if (question.kind === 'conflict' || now)
    return typedText(next, {
      ...{ id, text, card },
      baseRev: question.kind === 'conflict' ? question.rev : now!.textRev,
    })
  // An id is never used a second time.
  return acted(next, { type: 'add', item: { ...card, id: newId(), text } }, { typed: true })
}

/**
 * What can be sent now, in the order it was done: up to the first text whose `baseRev` isn't known yet, or the first change
 * that was made after an undo which isn't answered yet, for what comes after may build on it.
 */
export function sendable(model: BoardModel, most: number): BoardChangeRequest[] {
  const open = model.waiting.filter(({ seq }) => seq === undefined)
  const asked = new Set(undosAsked(model))
  const stop = open.findIndex(
    ({ after, behind }) => after !== undefined || behind?.some((id) => asked.has(id)),
  )
  return open
    .slice(0, stop < 0 ? most : Math.min(stop, most))
    .map(({ changeId, change }) => ({ changeId, change }))
}

export function marked(model: BoardModel, sent: readonly BoardChangeRequest[]): BoardModel {
  const ids = new Set(sent.map(({ changeId }) => changeId))
  return {
    ...model,
    waiting: model.waiting.map((one) => (ids.has(one.changeId) ? { ...one, sent: true } : one)),
  }
}
