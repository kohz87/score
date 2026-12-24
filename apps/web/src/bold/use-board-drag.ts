import type { TaskSummary } from '@score/contract'
import { useRef, useState, type RefObject } from 'react'
import {
  dropHint,
  dropRefusal,
  moveTo,
  placeOf,
  placeTitle,
  type BoardPlace,
  type TaskMove,
} from './bold-tasks-model.ts'
import { useCardLift } from './use-card-lift.ts'
import type { TaskMover } from './use-task-mover.ts'

/** What a column says to the card that is held: it takes it, or why not. Null: the card is from there. */
export type DropWord = { move: TaskMove; says: string } | { move: null; says: string } | null

/** `now`: the task as it stands, which may have changed since it was picked up as `was`; undefined: it left the board. */
export function dropWord(
  was: TaskSummary,
  now: TaskSummary | undefined,
  place: BoardPlace,
  moving = false,
): DropWord {
  const no = (says: string) => ({ move: null, says })
  if (!now) return no('It is no longer on the board.')
  if (placeOf(now) === place) return null
  if (placeOf(now) !== placeOf(was))
    return no(`It went to ${placeTitle(placeOf(now))} while you held it.`)
  if (moving) return no('It is being moved already.')
  const move = moveTo(now, place)
  return move ? { move, says: dropHint(move) } : no(dropRefusal(now, place)!)
}

/** The card being held, what each column says to it, and why it couldn't stay where it was let go. */
export function useBoardDrag(
  board: RefObject<HTMLElement | null>,
  tasks: readonly TaskSummary[],
  mover: TaskMover,
) {
  const [held, setHeld] = useState<{ task: TaskSummary; over: BoardPlace | null } | null>(null)
  /** As it was picked up; a very quick drop comes before the page is drawn again. */
  const was = useRef<TaskSummary | undefined>(undefined)
  const [refused, setRefused] = useState<{ id: string; from: BoardPlace; why: string } | null>(null)
  const find = (id: string) => tasks.find((task) => task.id === id)
  const wordOf = (picked: TaskSummary, place: BoardPlace) => {
    const now = find(picked.id)
    return dropWord(picked, now, place, now !== undefined && mover.moving(now))
  }
  const lift = useCardLift(board, {
    onLift(id) {
      const task = (was.current = find(id))
      setRefused(null)
      setHeld(task ? { task, over: null } : null)
    },
    onOver: (column) =>
      setHeld((now) => (now ? { ...now, over: column as BoardPlace | null } : now)),
    onDrop(id, column) {
      setHeld(null)
      const now = find(id)
      if (!was.current || column === null) return
      const word = wordOf(was.current, column as BoardPlace)
      if (word?.move && now) mover.choose(now, word.move)
      else if (word && now) setRefused({ id, from: placeOf(now), why: word.says })
    },
    onCancel: () => setHeld(null),
  })
  return {
    ...lift,
    task: held?.task ?? null,
    over: held?.over ?? null,
    wordOf: (place: BoardPlace): DropWord => (held ? wordOf(held.task, place) : null),
    /** Said on the card until the next drag, or until the task moves. */
    refusalOf: (item: TaskSummary) =>
      refused?.id === item.id && refused.from === placeOf(item) ? refused.why : null,
  }
}
export type BoardDrag = ReturnType<typeof useBoardDrag>
