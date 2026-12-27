import { z } from 'zod'

// The stream of Score's own app (decision 232). The promise of `phone-app.ts` holds here too: add, never take away.

const at = z.iso.datetime()
const id = z.string().min(1).max(256)

/**
 * The stream: `id:` is the number to resume from. `changed` names what to read again. `text` is what an agent has just written.
 * `notice` is a notification. `reset`: too much has happened; read everything again and go on from `seq`.
 */
export const AppChangedSchema = z.object({
  /** `screen`: an agent began to work on its screen, or isn't any more. `note`: `id` is its path; a note that moved is told by both. */
  what: z.enum(['chat', 'chats', 'waiting', 'task', 'agent', 'home', 'screen', 'note']),
  id: z.string().min(1).max(1024).nullable(),
})
export const AppTextSchema = z.object({ chatId: id, messageId: id, append: z.string() })
/** `other`: a pause, code, a workflow, a report, a connector or the fence, which are answered in Score. */
const AppAboutSchema = z.object({
  what: z.enum(['approval', 'question', 'task', 'chat', 'other']),
  id,
})
export const AppNoticeSchema = z.object({
  /** The same notice has the same id, also after a resume. */
  id,
  /** `told`: an agent wrote to the person because they asked for it (decision 231). It has no switch of its own. */
  kind: z.enum(['waits', 'done', 'message', 'told']),
  title: z.string(),
  /** Null: the person hides details. */
  text: z.string().nullable(),
  about: AppAboutSchema,
  /** Quiet hours: show it without a sound. */
  quiet: z.boolean(),
  at,
  /** Of a question with a few short answers, of which one is chosen. Not there while the person hides details. */
  answers: z.array(z.string()).optional(),
  /** `text` isn't all of it. Then there are no `answers`, and nothing should be answered before it was opened and read. */
  cut: z.literal(true).optional(),
})
export type AppNotice = z.infer<typeof AppNoticeSchema>
/**
 * `standing`: every notice of the kind `waits` that is still so. Any other of that kind is over, wherever it was answered. The first
 * one comes when the phone has everything up to its `id:`; the next ones when something came or went.
 */
export const AppStandingSchema = z.object({
  items: z.array(z.object({ id, about: AppAboutSchema })),
  /** It is quiet hours now. */
  quiet: z.boolean(),
})
export type AppStanding = z.infer<typeof AppStandingSchema>
export const AppStreamQuerySchema = z
  .object({
    since: z
      .string()
      .regex(/^\d{1,15}$/)
      .transform(Number)
      .optional(),
    epoch: z.string().max(100).optional(),
    /** `1`: notices only, for a phone in the pocket. */
    notices: z.literal('1').optional(),
    /** With `notices`: a sign of life only every so many seconds, so that the phone can sleep, and `standing`. */
    beat: z
      .string()
      .regex(/^\d{2,3}$/)
      .transform(Number)
      .pipe(z.int().min(25).max(600))
      .optional(),
  })
  .strict()
  .refine(({ beat, notices }) => beat === undefined || notices !== undefined, 'Only with notices.')
