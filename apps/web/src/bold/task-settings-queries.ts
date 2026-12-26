import { TaskSettingsSchema, type TaskSettings } from '@score/contract'
import { queryOptions } from '@tanstack/react-query'
import { apiFetch } from '../data/api.ts'

/** Whether the person looks at results before they count as done, for tasks that don't say it themselves (RT.U5-6). */
export const taskSettingsQuery = queryOptions({
  queryKey: ['settings', 'tasks'],
  queryFn: async ({ signal }) =>
    TaskSettingsSchema.parse(await apiFetch('settings/tasks', { signal })),
  retry: false,
})
export async function putTaskSettings(settings: TaskSettings): Promise<TaskSettings> {
  return TaskSettingsSchema.parse(
    await apiFetch('settings/tasks', { method: 'PUT', body: JSON.stringify(settings) }),
  )
}
