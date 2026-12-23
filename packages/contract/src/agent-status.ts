import { z } from 'zod'

export const AgentStatusSchema = z.enum([
  'idle',
  'working',
  'waiting',
  'paused',
  'offline',
  'up-next',
])
export type AgentStatus = z.infer<typeof AgentStatusSchema>
