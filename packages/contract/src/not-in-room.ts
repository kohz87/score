import { z } from 'zod'

/** What a line from Score under a message is about. */
export const NoticeCodeSchema = z.enum([
  'mention_not_handoff',
  'action_ignored',
  'action_not_sent',
  'no_lead',
  'not_in_room',
  'work_back', // what came of work that was given out in this room
])

/**
 * An agent the person named who isn't in the room (decision 233). `open`: they can be added, and are given the message then
 * (`POST /api/rooms/:roomId/messages/:messageId/add`). `added`: it is done. The rest goes with the message.
 */
export const NotInRoomSchema = z.object({
  agentId: z.string().min(1),
  state: z.enum(['open', 'added']),
  model: z.string().min(1).max(256).optional(),
  /** Of a message with "plan first": who was asked to plan. Another agent joins and gets no turn: it starts from the plan. */
  planner: z.string().min(1).optional(),
})
export type NotInRoom = z.infer<typeof NotInRoomSchema>
/** `POST /api/rooms/:roomId/messages/:messageId/add`: whom to add, one the message named. Answers with the message. */
export const AddMentionedRequestSchema = z.strictObject({ agentId: z.string().min(1) })
export type AddMentionedRequest = z.infer<typeof AddMentionedRequestSchema>
