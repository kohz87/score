import { z } from 'zod'
import { TaskWhenSchema } from './task-start.ts'
import { AgentIdSchema } from './types.ts'

// 3.27.0 (owner: "i cannot create, edit or remove tasks?", mock-up approved): the Tasks page makes and edits tasks again.
// Remove is Archive (`POST /api/tasks/:taskId/actions { action: 'archive' }`): there is no hard delete.
const TaskText = z.string().refine((value) => !value.includes('\0'), 'No null characters.')

/** `POST /api/tasks`: a new task (the same as `/assign @agent <title>` in a chat). */
export const TaskCreateRequestSchema = z
  .object({
    title: TaskText.pipe(z.string().trim().min(1).max(1000)),
    body: TaskText.pipe(z.string().max(32000)).optional(),
    assignee: AgentIdSchema.optional(),
    /** The chat the task belongs to (kept by Score); omitted = none. */
    roomId: z.string().min(1).max(64).optional(),
    /** `now`: it goes straight to Working (`start`); `later` (default): Planned. */
    start: z.enum(['now', 'later']).optional(),
    /** RT.U5-6: look at the result before it counts as done. Absent: what Settings says. */
    check: z.boolean().optional(),
    /** RT.R5: the tasks it waits for, each once. */
    dependsOn: z
      .array(z.string().min(1).max(256))
      .max(20)
      .refine((ids) => new Set(ids).size === ids.length, 'Name each task once.')
      .optional(),
    /** Decision 229: when it starts, in place of `start` and `dependsOn`. */
    when: TaskWhenSchema.optional(),
  })
  .strict()
  .refine(
    (req) => req.when === undefined || (req.start === undefined && req.dependsOn === undefined),
    'Say once when it starts.',
  )
export type TaskCreateRequest = z.infer<typeof TaskCreateRequestSchema>

/** `PATCH /api/tasks/:taskId`: change the title, the description, who does it or when it starts. */
export const TaskPatchRequestSchema = z
  .object({
    title: TaskText.pipe(z.string().trim().min(1).max(1000)).optional(),
    body: TaskText.pipe(z.string().max(32000)).optional(),
    assignee: AgentIdSchema.optional(),
    /** RT.U5-6: only for a task Score keeps. */
    check: z.boolean().optional(),
    /** Decision 229; only of a task Score keeps that hasn't begun. */
    when: TaskWhenSchema.optional(),
    /** The task's `updatedAt` as the person read it; one that says something else since isn't changed (`409 task_changed`). */
    seen: z.iso.datetime().optional(),
  })
  .strict()
  .refine((req) => Object.keys(req).some((key) => key !== 'seen'), 'Change at least one thing.')
export type TaskPatchRequest = z.infer<typeof TaskPatchRequestSchema>

/** RT.U5-6, `GET`/`PUT /api/settings/tasks`: whether the person looks at results before they count as done, unless a task says it. */
export const TaskSettingsSchema = z.strictObject({ check: z.boolean() })
export type TaskSettings = z.infer<typeof TaskSettingsSchema>

/**
 * RT.U1-40: actions that only a task Score keeps knows. `stop` ends its work; `reopen` and `restart` open it again. `start_now`
 * (decision 229) starts one that waits for a time or for other tasks, without them. RT.U5-6: `answer` answers its question and lets
 * it go on, `leave` takes it out of Needs you, `opened` says that its result was seen.
 */
export const TASK_OWN_ACTIONS = ['reopen', 'restart', 'stop', 'start_now', 'answer', 'leave', 'opened'] as const // prettier-ignore
export type TaskOwnAction = (typeof TASK_OWN_ACTIONS)[number]
