import type { TaskDetail, TaskPatchRequest } from '@score/contract'

// Two windows on one task (decision 229): what the person didn't touch follows the task, what they wrote stays theirs, and
// what both changed is said before it is saved.

/** `check`: the person looks at the result; of a task that Hermes keeps it is always false. */
export type EditForm = { title: string; body: string; assignee: string; check: boolean }
const FIELDS = ['title', 'body', 'assignee', 'check'] as const
const NAMES = {
  ...{ title: 'its title', body: 'its description', assignee: 'who does it' },
  check: 'whether you look at the result',
}

export const editFormOf = ({ title, body, assignee, check }: TaskDetail): EditForm => ({
  ...{ title, body, assignee: assignee ?? '', check: check ?? false },
})

/** Only what the person changed. */
export function editPatch(form: EditForm, base: EditForm): TaskPatchRequest {
  const title = form.title.trim()
  return {
    ...(title !== base.title ? { title } : {}),
    ...(form.body !== base.body ? { body: form.body } : {}),
    ...(form.assignee && form.assignee !== base.assignee ? { assignee: form.assignee } : {}),
    ...(form.check !== base.check ? { check: form.check } : {}),
  }
}

/** `both`: what the person and somebody else changed to different things, in words. */
export function mergeEdit(
  form: EditForm,
  base: EditForm,
  fresh: EditForm,
): { form: EditForm; both: string[] } {
  const next = { ...form }
  const both: string[] = []
  for (const field of FIELDS) {
    if (form[field] === base[field]) Object.assign(next, { [field]: fresh[field] })
    else if (fresh[field] !== base[field] && fresh[field] !== form[field]) both.push(NAMES[field])
  }
  return { form: next, both }
}
