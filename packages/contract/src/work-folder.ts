import { z } from 'zod'

/**
 * Another folder than an agent's own in which it worked (decision 265): by the hash of its real path, or `of:<message id>`, the
 * folder of the turn that wrote that message. Only a name: the server looks it up among the folders it knows for that agent
 * and never takes a path. Left out: the agent's own folder.
 */
export const WorkFolderSchema = z
  .string()
  .max(300)
  .regex(/^(?:[0-9a-f]{64}|of:.+)$/)
export type WorkFolder = z.infer<typeof WorkFolderSchema>
/** The folder of the turn that wrote a message. */
export const folderOfMessage = (messageId: string): WorkFolder => `of:${messageId}`
/** The message of such a name; the name itself when it is none. */
export const messageOfFolder = (folder: WorkFolder): string => folder.replace(/^of:/, '')

/** Where a PDF/DOCX/XLSX was saved for an addressed agent: in its own folder, or in `folder` when it works there. */
export const SavedFileSchema = z.object({
  path: z.string().min(1),
  folder: WorkFolderSchema.optional(),
})

/** A picture of the person's message. For coding agents it is a file too (decision 271): where, or why there is none. */
export const ImagePartSchema = z.object({
  kind: z.literal('image'),
  mediaId: z.string().min(1),
  saved: z.array(SavedFileSchema.extend({ agentId: z.string().min(1) })).optional(),
  missed: z
    .array(
      z.object({ agentId: z.string().min(1), name: z.string().max(200), why: z.string().max(300) }),
    )
    .optional(),
})
