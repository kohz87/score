import type { TaskSummary } from '@score/contract'
import { useRef, useState } from 'react'
import { dropRefusal, placeOf, type BoardPlace } from './bold-tasks-model.ts'

/**
 * The card being dragged, and why it couldn't stay where it was let go. A column that takes no drop never gets a drop
 * event, so the last column under the pointer is remembered and asked about when the drag ends.
 */
export function useBoardDrag() {
  const [task, setTask] = useState<TaskSummary | null>(null)
  const [refused, setRefused] = useState<{ id: string; from: BoardPlace; why: string } | null>(null)
  const over = useRef<BoardPlace | null>(null)
  return {
    task,
    start(next: TaskSummary) {
      over.current = null
      setRefused(null)
      setTask(next)
    },
    /** The pointer is over this column, or over none. */
    hover(place: BoardPlace | null) {
      over.current = place
    },
    end() {
      const why = task && over.current ? dropRefusal(task, over.current) : null
      if (task && why) setRefused({ id: task.id, from: placeOf(task), why })
      over.current = null
      setTask(null)
    },
    /** Said on the card until the next drag, or until the task moves. */
    refusalOf: (item: TaskSummary) =>
      refused?.id === item.id && refused.from === placeOf(item) ? refused.why : null,
  }
}
export type BoardDrag = ReturnType<typeof useBoardDrag>
