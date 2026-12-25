import type { AgentSummary, TaskDetail } from '@score/contract'
import { useId, useState } from 'react'
import { ApiError } from '../data/api.ts'
import { agentDisplayName } from './bold-agents.ts'
import { failureText, workers } from './bold-task-edit-model.ts'
import { taskNote, taskRefusal } from './direct-only.ts'
import { patchTask, readTask, useTaskRefresh } from './room/task-queries.ts'
import { editFormOf, editPatch, mergeEdit, type EditForm } from './task-start/merge-edit.ts'

/** The panel's edit form: title, description and who does it; only what changed is sent, and nothing is written over
 *  that somebody else changed meanwhile. */
export function TaskEditForm({
  detail,
  agents,
  onDone,
}: {
  detail: TaskDetail
  agents: AgentSummary[]
  onDone: () => void
}) {
  const ids = { title: useId(), body: useId(), who: useId() }
  // The task as the person read it: what they change is told apart from what changed meanwhile.
  const [base, setBase] = useState(detail)
  const [form, setForm] = useState(() => editFormOf(detail))
  const change = (patch: Partial<EditForm>) => setForm((old) => ({ ...old, ...patch }))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const refresh = useTaskRefresh()
  const choices = workers(agents)

  async function save() {
    if (busy) return
    if (!form.title.trim()) {
      setError('A task needs a title.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      let [mine, read] = [form, base]
      // Somebody may change it again while this is sent; after a few times the person is told instead.
      for (let tries = 0; ; tries += 1) {
        const patch = editPatch(mine, editFormOf(read))
        if (Object.keys(patch).length === 0) break
        try {
          await patchTask(detail.id, { ...patch, seen: read.updatedAt })
          break
        } catch (failure) {
          if (!(failure instanceof ApiError) || failure.code !== 'task_changed' || tries > 2)
            throw failure
          const fresh = await readTask(detail.id)
          const merged = mergeEdit(mine, editFormOf(read), editFormOf(fresh))
          ;[mine, read] = [merged.form, fresh]
          setForm(mine)
          setBase(read)
          if (merged.both.length) {
            setError(
              `Somebody changed ${merged.both.join(' and ')} meanwhile. What you wrote still stands here. Save again to keep yours.`,
            )
            return
          }
        }
      }
      onDone()
    } catch (failure) {
      setError(failureText(failure, 'save these changes'))
    } finally {
      setBusy(false)
      refresh()
    }
  }

  return (
    <form
      className="bold-tb-edit"
      aria-label="Edit task"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <label htmlFor={ids.title} className="bold-tb-label">
        Title
      </label>
      <input
        id={ids.title}
        className="bold-tb-field bold-tb-field--title"
        value={form.title}
        maxLength={1000}
        onChange={(event) => change({ title: event.target.value })}
      />
      <label htmlFor={ids.body} className="bold-tb-label">
        Description
      </label>
      <textarea
        id={ids.body}
        className="bold-tb-field bold-tb-field--area"
        rows={5}
        value={form.body}
        maxLength={32000}
        onChange={(event) => change({ body: event.target.value })}
      />
      <label htmlFor={ids.who} className="bold-tb-label">
        Doing it
      </label>
      <select
        id={ids.who}
        className="bold-tb-field"
        value={form.assignee}
        onChange={(event) => change({ assignee: event.target.value })}
      >
        {!detail.assignee && <option value="">Nobody yet</option>}
        {choices.map((agent) => (
          <option
            key={agent.id}
            value={agent.id}
            disabled={agent.id !== detail.assignee && taskRefusal(agent) !== null}
          >
            {agentDisplayName(agent)}
            {taskNote(agent)}
          </option>
        ))}
      </select>
      {detail.by === 'score' && (
        <label className="bold-tb-check">
          <input
            type="checkbox"
            checked={form.check}
            onChange={(event) => change({ check: event.target.checked })}
          />
          I want to check the result
        </label>
      )}
      {error && (
        <p className="bold-request-error" role="alert">
          {error}
        </p>
      )}
      <span className="bold-tb-actions">
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save changes'}
        </button>
        <button type="button" className="btn ghost" disabled={busy} onClick={onDone}>
          Cancel
        </button>
      </span>
    </form>
  )
}
