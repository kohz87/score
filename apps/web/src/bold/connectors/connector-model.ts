import {
  CreateMcpServerRequestSchema,
  PatchMcpServerRequestSchema,
  type CreateMcpServerRequest,
  type McpServer,
  type McpTool,
  type McpToolLevel,
  type PatchMcpServerRequest,
  type ToolServer,
} from '@score/contract'
import { idFromName } from '../providers/providers-model.ts'
import { HERE } from './program-model.ts'

// Score's own connectors as the page says them (RT.R3-16, prototype V.connectors). No text here calls a tool safe: a level
// says whether a person is asked, nothing more.

export const LEVELS: Readonly<Record<McpToolLevel, string>> = {
  run: 'Runs without asking',
  ask: 'Asks first',
  off: 'Off',
}

export const toolsLine = (tools: readonly McpTool[]) => {
  const here = tools.filter((tool) => !tool.gone)
  if (here.length === 0) return 'No tools listed yet'
  const changed = here.filter((tool) => tool.changed).length
  const count = `${here.length} ${here.length === 1 ? 'tool' : 'tools'}`
  return changed > 0 ? `${count} · ${changed} changed` : count
}

export type ConnectorState = { text: string; tone: 'ok' | 'warn' | 'bad' | 'quiet' }
/** The chip on a card. Score learns a server's tools only from a test, so a list means it answered then, not now. */
export function connectorState(server: McpServer): ConnectorState {
  const { program } = server
  if (program?.state === 'fetch') return { text: 'Fetch it first', tone: 'warn' }
  if (program?.state === 'approve') return { text: 'Waits for your approval', tone: 'warn' }
  if (program?.state === 'broken' || program?.problem) return { text: 'Not working', tone: 'bad' }
  if (server.signIn?.state === 'needed') return { text: 'Sign in', tone: 'warn' }
  if (server.signIn?.state === 'again') return { text: 'Sign in again', tone: 'warn' }
  if (server.signIn?.trouble) return { text: 'Sign-in refused', tone: 'warn' }
  const here = server.tools.filter((tool) => !tool.gone)
  if (here.length === 0) return { text: 'Not tested', tone: 'quiet' }
  const changed = here.some((tool) => tool.changed)
  return changed ? { text: 'Tools changed', tone: 'warn' } : { text: 'Tested', tone: 'ok' }
}
export const hermesState = ({ status }: ToolServer): ConnectorState =>
  status === 'ok'
    ? { text: 'Working', tone: 'ok' }
    : status === 'needs_signin'
      ? { text: 'Sign in again', tone: 'warn' }
      : { text: 'Not working', tone: 'bad' }
export const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : url)
/** Where it is, on its card. */
export const placeOf = ({ url, program }: McpServer) => (program ? HERE : hostOf(url))

/** What stands under a tool's name besides its description. */
export function toolNote(tool: McpTool): string | null {
  if (tool.gone) return 'The server no longer lists it.'
  if (tool.changed) return 'Changed since you allowed it: asks again'
  return tool.saysReadOnly === null ? null : serverSays(tool)
}
const serverSays = (tool: McpTool) =>
  tool.saysReadOnly === null
    ? 'The server doesn’t say whether it only reads.'
    : tool.saysReadOnly
      ? 'The server says it only reads. Score can’t check that.'
      : 'The server says it can change things.'

/**
 * The tools that a person may let run together, those the server calls reading first. One it says can change things is never
 * among them: that one is chosen by itself.
 */
export const readingTools = (tools: readonly McpTool[]): McpTool[] =>
  tools
    .filter((tool) => !tool.gone && tool.level !== 'run' && tool.saysReadOnly !== false)
    .sort((a, b) => Number(b.saysReadOnly === true) - Number(a.saysReadOnly === true))
/** What the server says of one, there: also of a tool that changed. */
export const readingNote = (tool: McpTool): string =>
  tool.changed ? `Changed since you allowed it. ${serverSays(tool)}` : serverSays(tool)

export type ConnectorDraft = { name: string; url: string; local: boolean; token: string }
export const draftOf = (server?: McpServer): ConnectorDraft => ({
  name: server?.label ?? '',
  url: server?.url ?? '',
  local: server?.local ?? false,
  token: '',
})

const originOf = (url: string) => {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}
/** Another origin deletes the stored token, so the form says it before Save. */
export const losesToken = (server: McpServer, draft: ConnectorDraft) =>
  originOf(draft.url.trim()) !== originOf(server.url)

/** Any other address, as the server compares them: every tool goes back to "Asks first" and its grants end. */
export const resetsTools = (server: McpServer, draft: ConnectorDraft) => {
  const url = draft.url.trim()
  return URL.canParse(url) && new URL(url).href !== new URL(server.url).href
}

const needs = (draft: ConnectorDraft) => draft.token !== '' || draft.local
export const createNeedsPassword = needs

/** Null while something is missing; the server says the rest. */
export function createRequest(
  draft: ConnectorDraft,
  password: string,
): CreateMcpServerRequest | null {
  const label = draft.name.trim()
  const parsed = CreateMcpServerRequestSchema.safeParse({
    id: idFromName(label),
    label,
    url: draft.url.trim(),
    local: draft.local,
    auth: draft.token === '' ? 'none' : 'bearer',
    ...(draft.token === '' ? {} : { secret: draft.token }),
    ...(needs(draft) ? { password } : {}),
  })
  return parsed.success ? parsed.data : null
}

/** Only what changed. A token keeps the way the server takes it; the first one is a bearer token. */
export function connectorChange(server: McpServer, draft: ConnectorDraft): PatchMcpServerRequest {
  const label = draft.name.trim()
  const url = draft.url.trim()
  return {
    ...(label === server.label ? {} : { label }),
    ...(url === server.url ? {} : { url }),
    ...(draft.local === server.local ? {} : { local: draft.local }),
    ...(draft.token === ''
      ? {}
      : server.auth === 'header' && !losesToken(server, draft)
        ? { secret: draft.token }
        : { auth: 'bearer' as const, secret: draft.token }),
  }
}
export const changeNeedsPassword = (change: PatchMcpServerRequest) =>
  change.url !== undefined || change.secret !== undefined || change.local === true
export function changeRequest(
  change: PatchMcpServerRequest,
  password: string,
): PatchMcpServerRequest | null {
  const body = changeNeedsPassword(change) ? { ...change, password } : change
  return PatchMcpServerRequestSchema.safeParse(body).data ?? null
}
