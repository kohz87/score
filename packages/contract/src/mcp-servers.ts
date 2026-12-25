import { z } from 'zod'
import { AnsweredQuestionSchema } from './approval-lists.ts'
import { ConnectorProgramSchema } from './connector-program.ts'
import { ConnectorSignInSchema } from './connector-sign-in.ts'
import { McpServerIdSchema } from './mcp-server-id.ts'
import { AgentIdSchema } from './types.ts'

// Outside MCP servers of Score's own agents, over http (RT-runtime.md 7.5; contract section 24) or as a program of this
// computer (RT.R3-11, `connector-program.ts`). A secret is only ever in
// a request; an answer says whether there is one.

export { McpServerIdSchema }
export const McpAuthSchema = z.enum(['none', 'bearer', 'header'])
export type McpAuth = z.infer<typeof McpAuthSchema>
/** Whether a tool runs without asking, asks first, or isn't there for the agents. */
export const McpToolLevelSchema = z.enum(['run', 'ask', 'off'])
export type McpToolLevel = z.infer<typeof McpToolLevelSchema>

const Label = z.string().min(1).max(80)
const Url = z.url({ protocol: /^https?$/ }).max(500)
const HeaderName = z
  .string()
  .regex(/^[A-Za-z0-9-]+$/)
  .max(64)
const Secret = z
  .string()
  .regex(/^[\x20-\x7e]+$/)
  .min(8)
  .max(4096)
const Password = z.string().min(1).max(1024)
const Digest = z.string().regex(/^[a-f0-9]{64}$/)

export const McpToolSchema = z.object({
  name: z.string(),
  description: z.string(),
  /** Of name, description and schema: another one is another tool. */
  digest: Digest,
  level: McpToolLevelSchema,
  /** It changed after the person let it run without asking, so it asks again. */
  changed: z.boolean(),
  /** The server no longer lists it. */
  gone: z.boolean(),
  /** The server's own word, shown and never trusted; null: it says nothing. */
  saysReadOnly: z.boolean().nullable(),
})
export type McpTool = z.infer<typeof McpToolSchema>

export const McpServerSchema = z.object({
  id: McpServerIdSchema,
  label: Label,
  /** `program://…` for a program: a name for exactly what a person approved. No request can hold one. */
  url: z.url({ protocol: /^(?:https?|program)$/ }).max(500),
  local: z.boolean(),
  auth: McpAuthSchema,
  headerName: HeaderName.nullable(),
  hasSecret: z.boolean(),
  /** The agents that may use it. */
  agentIds: z.array(AgentIdSchema),
  tools: z.array(McpToolSchema),
  /** What its server asks and the person answered for good. Left out by an older server. */
  answered: z.array(AnsweredQuestionSchema).optional(),
  /** Null: it takes no sign-in in the browser, as far as Score knows. Left out by an older server. */
  signIn: ConnectorSignInSchema.optional(),
  /** Left out: it has an address. */
  program: ConnectorProgramSchema.optional(),
})
export type McpServer = z.infer<typeof McpServerSchema>
export const McpServersResponseSchema = z.object({ items: z.array(McpServerSchema) })
export type McpServersResponse = z.infer<typeof McpServersResponseSchema>

export const CreateMcpServerRequestSchema = z
  .strictObject({
    id: McpServerIdSchema,
    label: Label,
    url: Url,
    local: z.boolean(),
    auth: McpAuthSchema,
    headerName: HeaderName.optional(),
    secret: Secret.optional(),
    /** Needed with a secret, and for `local: true`: that opens addresses inside this computer and its network. */
    password: Password.optional(),
  })
  .refine((body) => (body.auth === 'header') === (body.headerName !== undefined), {
    path: ['headerName'],
  })
  .refine((body) => (body.auth === 'none') === (body.secret === undefined), { path: ['secret'] })
  .refine((body) => (body.secret === undefined && !body.local) || body.password !== undefined, {
    path: ['password'],
  })
export type CreateMcpServerRequest = z.infer<typeof CreateMcpServerRequestSchema>

export const PatchMcpServerRequestSchema = z
  .strictObject({
    label: Label.optional(),
    url: Url.optional(),
    local: z.boolean().optional(),
    auth: McpAuthSchema.optional(),
    headerName: HeaderName.optional(),
    secret: Secret.optional(),
    /** Needed with `url`, `secret` or `local: true`, also when nothing would change. */
    password: Password.optional(),
  })
  // The password alone changes nothing.
  .refine((body) =>
    Object.entries(body).some(([field, value]) => field !== 'password' && value !== undefined),
  )
  .refine(
    (body) =>
      (body.secret === undefined && body.url === undefined && body.local !== true) ||
      body.password !== undefined,
    { path: ['password'] },
  )
export type PatchMcpServerRequest = z.infer<typeof PatchMcpServerRequestSchema>

/** Connects, reads the list of tools and stores it. */
export const TestMcpServerRequestSchema = z.strictObject({})
export type TestMcpServerRequest = z.infer<typeof TestMcpServerRequestSchema>

export const PutMcpServerAgentsRequestSchema = z.strictObject({
  agentIds: z.array(AgentIdSchema).max(500),
})
export type PutMcpServerAgentsRequest = z.infer<typeof PutMcpServerAgentsRequestSchema>

export const PutMcpToolLevelRequestSchema = z
  .strictObject({
    level: McpToolLevelSchema,
    /** Of the tool the person looked at: a tool that changed since then keeps its level. */
    digest: Digest,
    /** Needed for `run`. */
    password: Password.optional(),
  })
  .refine((body) => body.level !== 'run' || body.password !== undefined, { path: ['password'] })
export type PutMcpToolLevelRequest = z.infer<typeof PutMcpToolLevelRequestSchema>

/** Lets the tools a person chose run without asking, all of them or none, with the password once (RT.U3-16). */
export const RunMcpToolsRequestSchema = z.strictObject({
  /** Each with the digest of the tool the person looked at. */
  tools: z
    .array(z.strictObject({ name: z.string().min(1).max(128), digest: Digest }))
    .min(1)
    .max(500),
  password: Password,
})
export type RunMcpToolsRequest = z.infer<typeof RunMcpToolsRequestSchema>
