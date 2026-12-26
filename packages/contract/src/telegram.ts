import { z } from 'zod'
import { AgentIdSchema } from './types.ts'

// RT.U5-2: the card "Telegram" in Settings › Connections (contract section 32).

/** What goes there besides the answers to what the person wrote there. Each one holds the ones before it. */
export const TelegramSendSchema = z.enum(['answers', 'waiting', 'done'])
export type TelegramSend = z.infer<typeof TelegramSendSchema>

/** A Telegram account: the number decides, the name is only shown. */
export const TelegramPersonSchema = z.object({ id: z.int().positive(), name: z.string() })
export type TelegramPerson = z.infer<typeof TelegramPersonSchema>

export const TelegramSettingSchema = z.object({
  /** Null: no bot is connected, and everything below is at its beginning. */
  bot: z.object({ username: z.string(), name: z.string() }).nullable(),
  last4: z.string().nullable(),
  /** There is a token and it can't be read any more. */
  keyLost: z.boolean(),
  /**
   * Why Score has stopped: another program gets the bot's messages (`webhook`), Telegram refuses the token or the asking
   * (`refused`), or the person blocked the bot (`blocked`). `unreached`: Score goes on trying.
   */
  trouble: z.enum(['webhook', 'refused', 'blocked', 'unreached']).nullable(),
  /** Who may write. Null: nobody. */
  person: TelegramPersonSchema.nullable(),
  /** Sent the code and waits for the person's yes on the card. */
  asks: TelegramPersonSchema.nullable(),
  /** Until when the last code counts; the code itself was in the answer that made it. */
  codeUntil: z.iso.datetime().nullable(),
  /** While that code counts, somebody pressed Start without the link. The bot says nothing to them; the card does. */
  bareStart: z.boolean(),
  /** The chat that was picked. */
  roomId: z.string().nullable(),
  /** Where a message goes now: the picked chat, else the main agent's. Null: nowhere yet. */
  goesTo: z.string().nullable(),
  chats: z.array(z.object({ roomId: z.string(), name: z.string(), agent: z.boolean() })),
  send: TelegramSendSchema,
  approvals: z.boolean(),
  /** Whether agents may write to the person because they asked for it (decision 231). */
  agentsWrite: z.boolean(),
  /** Every agent of the team, and whether it is one of those. At first that is the main agent alone. */
  writers: z.array(z.object({ agentId: z.string(), name: z.string(), may: z.boolean() })),
  /** Messages from anybody else or from groups. They were not read. */
  strangers: z.int().nonnegative(),
  /** Messages that wait to be dealt with or sent. */
  queued: z.int().nonnegative(),
})
export type TelegramSetting = z.infer<typeof TelegramSettingSchema>

export const PutTelegramRequestSchema = z
  .object({
    roomId: z.string().min(1).max(256).nullable().optional(),
    send: TelegramSendSchema.optional(),
    agentsWrite: z.boolean().optional(),
    writer: z.object({ agentId: AgentIdSchema, may: z.boolean() }).strict().optional(),
  })
  .strict()
export type PutTelegramRequest = z.infer<typeof PutTelegramRequestSchema>

/** The one time the code is shown. */
export const TelegramCodeSchema = z.object({
  url: z.url(),
  code: z.string().regex(/^[A-Za-z0-9_-]{22,64}$/),
  until: z.iso.datetime(),
})
export type TelegramCode = z.infer<typeof TelegramCodeSchema>

const password = z.string().min(1).max(1024)
/** `userId`: the one that was on the card when the person said yes. */
export const LinkTelegramRequestSchema = z.object({ userId: z.int().positive(), password }).strict()
/** Turning it on takes the password; off needs none. */
export const TelegramApprovalsRequestSchema = z.discriminatedUnion('on', [
  z.object({ on: z.literal(true), password }).strict(),
  z.object({ on: z.literal(false) }).strict(),
])
export type TelegramApprovalsRequest = z.infer<typeof TelegramApprovalsRequestSchema>

/** What an agent also wrote to the person's Telegram (decision 231). Nothing leaves without this beside it. */
export const TO_TELEGRAM = {
  waits: 'Waits for Telegram',
  sent: 'Sent to Telegram',
  ended: 'Not sent to Telegram',
  unknown: 'May not have reached Telegram',
} as const
