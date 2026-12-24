import { z } from 'zod'
import { storable } from './texts.ts'

// What goes along with a message that a person writes in Code (contract section 30, RT.U4-13): the folder on their screen, the
// file that is open in it, and the lines they chose. It stands apart from `code.ts` because a message holds it.

/** `agent:<id>`, the agent's own folder, or `project:<id>`, a shared one. In an address it is encoded. */
export const FolderRefSchema = z
  .string()
  .max(220)
  .regex(/^(?:agent|project):[^\p{Cc}]+$/u)
export type FolderRef = z.infer<typeof FolderRefSchema>

/** So many of the chosen lines are given to the agent, and so many characters of them. */
export const CODE_LINES_MAX = 200
export const CODE_LINES_MAX_CHARS = 32_000

const line = z.int().positive()
const inOrder = ({ from, to }: { from: number; to: number }) => from <= to
const path = z.string().min(1).max(4096)

/** The part of the person's message. The chosen text isn't in it: only the agent is given that. */
export const CodeAboutPartSchema = z.object({
  kind: z.literal('code'),
  /** As it was on the screen. */
  folder: FolderRefSchema,
  name: z.string().min(1),
  /** The same folder as the agent has it: its own, or a project it is in. There the turn works. */
  worksIn: FolderRefSchema,
  path: path.nullable(),
  lines: z.object({ from: line, to: line }).refine(inOrder).nullable(),
})
export type CodeAboutPart = z.infer<typeof CodeAboutPartSchema>

/** `code` of `POST /api/rooms/:roomId/messages`. */
export const CodeAboutRequestSchema = z
  .strictObject({
    folder: FolderRefSchema,
    /** Its real path as the page knows it: another one by now is `409 workspace_changed`. */
    root: z.string().min(1).max(4096),
    path: path.refine((value) => storable(value) === value, 'This path can’t be read.').nullable(),
    lines: z
      .strictObject({
        from: line,
        to: line,
        /** As they stood on the screen, the first `CODE_LINES_MAX` of them. */
        text: z
          .string()
          .overwrite(storable)
          .max(CODE_LINES_MAX_CHARS)
          .refine((text) => text.split('\n').length <= CODE_LINES_MAX, 'These are too many lines.'),
      })
      .refine(inOrder)
      .nullable(),
  })
  .refine(({ path, lines }) => lines === null || path !== null, 'Lines are of a file.')
export type CodeAboutRequest = z.infer<typeof CodeAboutRequestSchema>
