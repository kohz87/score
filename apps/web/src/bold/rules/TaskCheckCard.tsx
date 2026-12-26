import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { SettingSwitch } from '../SettingRow.tsx'
import { putTaskSettings, taskSettingsQuery } from '../task-settings-queries.ts'

/** Settings › Rules: whether a task that is done waits for the person's look, unless the task says it itself. */
export function TaskCheckCard() {
  const queryClient = useQueryClient()
  const settings = useQuery(taskSettingsQuery)
  const save = useMutation({
    mutationFn: putTaskSettings,
    onSuccess: (saved) => queryClient.setQueryData(taskSettingsQuery.queryKey, saved),
  })
  if (!settings.data) return null
  const on = save.isPending ? save.variables.check : settings.data.check
  return (
    <section className="card setrows" aria-labelledby="task-check">
      <h2 id="task-check">When a task is done</h2>
      <SettingSwitch
        name="I want to check every result"
        hint="It then waits in Needs you until you say it looks good. You can also choose it for one task."
        on={on}
        onChange={(check) => save.mutate({ check })}
      />
      {save.isError && (
        <p className="small" role="alert">
          Couldn’t save this. Try again.
        </p>
      )}
    </section>
  )
}
