import {
  McpServerSchema,
  type CreateProgramRequest,
  type McpServer,
  type PutProgramRequest,
} from '@score/contract'
import { apiFetch } from '../../data/api.ts'

// Connectors that are programs on this computer (contract section 24). Plain functions: a value or a password must not be
// in any cache.

const send = async (method: string, path: string, body: unknown): Promise<McpServer> =>
  McpServerSchema.parse(
    await apiFetch(`mcp-servers/${path}`, { method, body: JSON.stringify(body) }),
  )
const pathOf = (id: string) => `${encodeURIComponent(id)}/program`

export const addProgram = (body: CreateProgramRequest) => send('POST', 'programs', body)
export const changeProgram = (id: string, body: PutProgramRequest) => send('PUT', pathOf(id), body)
/** Fetching can take minutes. */
export const fetchProgram = (id: string, digest: string) =>
  send('POST', `${pathOf(id)}/fetch`, { digest })
/** `keep`: what an earlier version stored stays. */
export const approveProgram = (id: string, digest: string, password: string, keep = false) =>
  send('POST', `${pathOf(id)}/approve`, { digest, password, ...(keep && { keep }) })
