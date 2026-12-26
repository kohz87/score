import { z } from 'zod'
import { AgentIdSchema } from './types.ts'

// Contract § Workspaces (3.20.0): shared, named folders that agents are assigned to. A room may be set to one.
export const WorkspaceIdSchema = z.string().min(1).max(200)
export const WorkspaceNameSchema = z.string().trim().min(1).max(80)

export const SharedWorkspaceSchema = z.object({
  id: WorkspaceIdSchema,
  name: WorkspaceNameSchema,
  /** The resolved folder, as it passed the root policy when it was added. */
  path: z.string().min(1).max(4096),
  agentIds: z.array(AgentIdSchema),
  roomIds: z.array(z.string().min(1)),
})
export type SharedWorkspace = z.infer<typeof SharedWorkspaceSchema>

export const SharedWorkspaceListSchema = z.object({ workspaces: z.array(SharedWorkspaceSchema) })
export type SharedWorkspaceList = z.infer<typeof SharedWorkspaceListSchema>

export const SharedWorkspaceCreateRequestSchema = z.object({
  name: WorkspaceNameSchema,
  path: z.string().trim().min(1).max(4096),
  /** Make the folder (mode 0700) first when it doesn't exist; its parent must pass the same policy. */
  create: z.boolean().optional(),
})
export type SharedWorkspaceCreateRequest = z.infer<typeof SharedWorkspaceCreateRequestSchema>

export const SharedWorkspaceUpdateRequestSchema = z
  .object({
    name: WorkspaceNameSchema.optional(),
    agentIds: z.array(AgentIdSchema).max(500).optional(),
  })
  .refine((body) => body.name !== undefined || body.agentIds !== undefined, 'Nothing to change.')
export type SharedWorkspaceUpdateRequest = z.infer<typeof SharedWorkspaceUpdateRequestSchema>

export const RoomWorkspaceRequestSchema = z.object({ workspaceId: WorkspaceIdSchema.nullable() })
export type RoomWorkspaceRequest = z.infer<typeof RoomWorkspaceRequestSchema>

export const UseAsFolderRequestSchema = z.object({ agentId: AgentIdSchema })
export type UseAsFolderRequest = z.infer<typeof UseAsFolderRequestSchema>

/** `GET /api/settings/workspaces` (RT.R1b): the folder new agents' own workspaces are made in, and what set it. */
export const WorkspaceBaseSchema = z.object({
  base: z.string(),
  source: z.enum(['environment', 'setting', 'default']),
})
export type WorkspaceBase = z.infer<typeof WorkspaceBaseSchema>
export const WorkspaceBaseRequestSchema = z.strictObject({
  base: z.string().trim().min(1).max(4096),
})

/** RT.U5-6, `GET /api/workspaces/outside`: files that came from the web, mail or other people, and what is known of each. */
export const OutsideFolderSchema = z.object({
  folder: z.string().min(1),
  files: z.array(
    z.object({
      /** From the folder; '' for all of it, where it has too many files to look through. */
      path: z.string(),
      source: z.enum(['strangers', 'web']),
      /** Since when; the file may be older than that. */
      at: z.string(),
      /** `written`: by a tool of Score's; `changed`: while work with such words went on there. */
      how: z.enum(['written', 'changed']),
    }),
  ),
  /** How many files more there are. */
  more: z.int().min(0),
  /** Work with such words goes on there now: until it ends all of the folder counts. */
  working: z.boolean(),
  /** Goes back with "This folder is fine"; null: no file is known. */
  seen: z.string().nullable(),
})
export type OutsideFolder = z.infer<typeof OutsideFolderSchema>
export const OutsideFoldersSchema = z.object({ folders: z.array(OutsideFolderSchema) })
export type OutsideFolders = z.infer<typeof OutsideFoldersSchema>
/** `POST /api/workspaces/outside/clear`. */
export const ClearFolderRequestSchema = z.strictObject({
  folder: z.string().min(1).max(4096),
  seen: z.string().min(1).max(64),
})
export type ClearFolderRequest = z.infer<typeof ClearFolderRequestSchema>
