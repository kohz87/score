import type { Approval, Job } from '@score/contract'
import { useTaskDetail } from './task-queries.ts'

/**
 * What a request is for, beside who asks: the task it belongs to (RT.U5-6), else the job. The task is asked for by its id, as
 * the bell has no messages of the chat and so doesn't know the job there.
 */
export function RequestTask({ approval, job }: { approval: Approval; job: Job | undefined }) {
  const ref = approval.refs.find((one) => one.kind === 'task')
  const task = useTaskDetail(ref?.kind === 'task' ? ref.taskId : null).data
  if (task)
    return (
      <span className="bold-request-job">
        Task {task.key}: {task.title}
      </span>
    )
  return job ? <span className="bold-request-job">{job.title}</span> : null
}
