import type { BoardAuthor, BoardUndoRequest, BoardUndoResponse } from '@score/contract'
import type { BoardCopy } from './board-copy.ts'
import type { BoardModel, Waiting } from './board-model.ts'

// What this browser can take back (RT.U2-5): one's own last acts on a board, by the numbers they got, and what an agent has just
// drawn. Pure. The server undoes; here is only decided what it is asked.

/** One's own act, oldest first in the list. */
export interface Act {
  changeId: string
  /** Its number, once it is known. */
  seq?: number | undefined
  /** Of a connection: its id. The server answers a second connection of two cards with the number of the first, which may be somebody else's. */
  link?: string | undefined
  /** It is to be taken back: the id under which that is asked. */
  undoId?: string | undefined
}
/** What an agent drew in one run, while its button is there. */
export interface DrawnRun {
  runId: string
  by: BoardAuthor
  /** Its last change. */
  seq: number
  undoId?: string | undefined
}

export const ACTS_KEPT = 30

/** `instead`: an act that never left and is part of this one now. */
export function noted(acts: readonly Act[], act: Act, instead?: string): Act[] {
  const list = [...acts.filter(({ changeId }) => changeId !== instead), act]
  const open = list.filter(({ undoId }) => undoId === undefined)
  return open.length > ACTS_KEPT ? list.filter((one) => one !== open[0]) : list
}

/** After each answer and event: the numbers that came, without the acts that changed nothing. `waiting` as it was before the copy's own were taken out. */
export function numbered(
  acts: readonly Act[],
  waiting: readonly Waiting[],
  { seq: known, links }: Pick<BoardCopy, 'seq' | 'links'>,
): readonly Act[] {
  if (acts.every(({ seq }) => seq !== undefined)) return acts
  const waits = new Map(waiting.map((one) => [one.changeId, one]))
  return acts.flatMap((act) => {
    if (act.seq !== undefined) return [act]
    const one = waits.get(act.changeId)
    if (!one) return []
    const { seq } = one
    if (seq === undefined) return [act]
    if (act.link === undefined) return [{ ...act, seq }]
    if (seq > known) return [act]
    return links.has(act.link) ? [{ ...act, seq }] : []
  })
}

/** For a board that was loaded: a number it hasn't got yet is asked for again, or belongs to a board that was put back from a copy. */
export const forgotten = (acts: readonly Act[], known: number): Act[] =>
  acts.map((act) => (act.seq !== undefined && act.seq > known ? { ...act, seq: undefined } : act))

/** The own changes that are taken back already but still on their way: they aren't drawn. */
export const hiddenOf = ({ acts }: Pick<BoardModel, 'acts'>): ReadonlySet<string> =>
  new Set(acts.flatMap(({ changeId, undoId }) => (undoId === undefined ? [] : [changeId])))

export const canUndo = ({ acts }: Pick<BoardModel, 'acts'>): boolean =>
  acts.some(({ undoId }) => undoId === undefined)

/** Takes back one's own last act: here when it never left, and otherwise by asking the server under this id. */
export function takenBack(model: BoardModel, undoId: string): BoardModel {
  const act = model.acts.findLast((one) => one.undoId === undefined)
  if (!act) return model
  const { changeId } = act
  const never = model.waiting.some((one) => one.changeId === changeId && !one.sent)
  return {
    ...model,
    notice: null,
    waiting: never ? model.waiting.filter((one) => one.changeId !== changeId) : model.waiting,
    acts: never
      ? model.acts.filter((one) => one !== act)
      : model.acts.map((one) => (one === act ? { ...act, undoId } : one)),
  }
}

export const runTakenBack = (model: BoardModel, runId: string, undoId: string): BoardModel => ({
  ...model,
  notice: null,
  runs: model.runs.map((run) =>
    run.runId === runId && run.undoId === undefined ? { ...run, undoId } : run,
  ),
})

/** What to ask for next: newest first, as it was wished. An act without a number holds up the others, for they may stand under it. */
export function nextUndo({
  acts,
  runs,
}: Pick<BoardModel, 'acts' | 'runs'>): BoardUndoRequest | null {
  const act = acts.findLast(({ undoId }) => undoId !== undefined)
  if (act) return act.seq === undefined ? null : { changeId: act.undoId!, seq: act.seq }
  const run = runs.find(({ undoId }) => undoId !== undefined)
  return run ? { changeId: run.undoId!, runId: run.runId } : null
}

const changes = (count: number) => (count === 1 ? '1 change' : `${count} changes`)
/** What stayed, as a sentence; null when all of it was taken back. */
function noticeOf(request: BoardUndoRequest, { undone, stayed }: BoardUndoResponse): string | null {
  const reason = stayed[0]?.reason
  if ('seq' in request) return reason ?? null
  if (reason === undefined) return undone.length ? null : 'There was nothing left to take back.'
  return `Taken back: ${changes(undone.length)}. Not taken back: ${changes(stayed.length)}. ${reason}`
}

/** The answer, or the sentence that refuses it. The act leaves the list either way. */
export function undoAnswered(
  model: BoardModel,
  request: BoardUndoRequest,
  answer: BoardUndoResponse | string,
): BoardModel {
  const others = <T extends { undoId?: string | undefined }>(list: readonly T[]) =>
    list.filter(({ undoId }) => undoId !== request.changeId)
  const notice = typeof answer === 'string' ? answer : noticeOf(request, answer)
  return {
    ...model,
    ...{ acts: others(model.acts), runs: others(model.runs) },
    notice: notice ?? model.notice,
  }
}

export function runDrew(
  runs: readonly DrawnRun[],
  runId: string,
  by: BoardAuthor,
  seq: number,
): DrawnRun[] {
  const { undoId } = runs.find((run) => run.runId === runId) ?? {}
  return [...runs.filter((run) => run.runId !== runId), { runId, by, seq, undoId }]
}

/** How much of one's own isn't on the server yet, as a person counts it. */
export function unsentOf(model: BoardModel): number {
  const hidden = hiddenOf(model)
  const asked = model.runs.filter(({ undoId }) => undoId !== undefined).length
  return model.waiting.filter(({ changeId }) => !hidden.has(changeId)).length + hidden.size + asked
}
