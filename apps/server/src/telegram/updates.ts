import { z } from 'zod'

// One update of Telegram, read by itself (RT.U5-2 e): what a schema doesn't know is ignored, and one that can't be read is
// only broken; it never holds up the next.

const Person = z.object({
  id: z.int().positive(),
  is_bot: z.boolean(),
  first_name: z.string().catch(''),
  last_name: z.string().optional().catch(undefined),
  username: z.string().optional().catch(undefined),
})
const Chat = z.object({ id: z.int(), type: z.string() })
const FileRef = z.object({
  file_id: z.string().min(1).max(1024),
  file_size: z.number().nonnegative().optional().catch(undefined),
})
const MessageSchema = z.object({
  message_id: z.int().positive(),
  // Up to the year 2100: a greater one is no date.
  date: z.int().nonnegative().max(4_102_444_800),
  from: Person.optional(),
  chat: Chat,
  text: z.string().optional(),
  caption: z.string().optional(),
  media_group_id: z.string().max(256).optional(),
  photo: z.array(FileRef.extend({ width: z.number(), height: z.number() })).optional(),
  document: FileRef.extend({
    file_name: z.string().optional().catch(undefined),
    mime_type: z.string().optional().catch(undefined),
  }).optional(),
  // Only that they are there, and what a quote says.
  forward_origin: z.unknown().optional(),
  external_reply: z.unknown().optional(),
  via_bot: z.unknown().optional(),
  quote: z.object({ text: z.string() }).optional(),
  reply_to_message: z.object({ message_id: z.int() }).optional().catch(undefined),
})
type RawMessage = z.infer<typeof MessageSchema>
const PressSchema = z.object({
  id: z.string().min(1).max(256),
  from: Person,
  message: z.object({ message_id: z.int(), chat: Chat }),
  data: z.string().max(64),
})
const UpdateSchema = z.object({
  // The number after it has to be one that can be stored and read again.
  update_id: z
    .int()
    .nonnegative()
    .max(Number.MAX_SAFE_INTEGER - 1),
  message: z.unknown().optional(),
  edited_message: z.unknown().optional(),
  callback_query: z.unknown().optional(),
})

export const IncomingSchema = z.object({
  kind: z.literal('message'),
  /** The person's own words. */
  text: z.string(),
  /** What others wrote and the person passed on. */
  strangers: z.string(),
  /** Forwarded, or sent through another bot: its files are others' too. */
  passedOn: z.boolean(),
  files: z.array(
    z.object({
      fileId: z.string(),
      name: z.string(),
      type: z.string().optional(),
      size: z.number().nullable(),
      photo: z.boolean(),
    }),
  ),
  /** A voice message, a sticker, a poll and the like. */
  unread: z.boolean(),
  replyTo: z.number().nullable(),
})
export type Incoming = z.infer<typeof IncomingSchema>
export const PressedSchema = z.object({
  kind: z.literal('press'),
  pressId: z.string(),
  data: z.string(),
})
export type Pressed = z.infer<typeof PressedSchema>

/** `who`: the sender's number, only when it is a person in their private chat with the bot. */
interface From {
  who: number | null
  name: string
  telegramId: number
}
export type Update =
  | ({ id: number; what: Incoming | Pressed; sentAt: number | null; album: string | null } & From)
  | ({ id: number; what: 'edited' } & From)
  | { id: number; what: 'other' }
  | { id: number | null; what: 'broken' }

const nameOf = ({ first_name: first, last_name: last, username }: z.infer<typeof Person>) => {
  // Letters without a look would leave an empty place where the name should be.
  const name = [first, last]
    .filter(Boolean)
    .join(' ')
    .replace(/[\p{C}\p{DI}\u2800]/gu, '')
    .replace(/[\p{Z}\s]+/gu, ' ')
    .trim()
    .slice(0, 100)
    .toWellFormed()
  return [name, username && `@${username}`].filter(Boolean).join(' ') || 'No name'
}
/** A private chat has the number of the person in it. A bot and a group are nobody. */
const whoOf = (from: z.infer<typeof Person> | undefined, chat: z.infer<typeof Chat>) =>
  from && !from.is_bot && chat.type === 'private' && chat.id === from.id ? from.id : null

export function readUpdate(value: unknown): Update {
  const outer = UpdateSchema.safeParse(value)
  if (!outer.success) return { id: null, what: 'broken' }
  const { update_id: id, message, edited_message: edited, callback_query: pressed } = outer.data
  if (pressed !== undefined) {
    const press = PressSchema.safeParse(pressed)
    // A press under a message of another chat than the person's own can't come from a button of ours.
    if (!press.success) return { id, what: 'broken' }
    const { from, data, id: pressId, message: under } = press.data
    return {
      ...{ id, what: { kind: 'press', pressId, data }, sentAt: null, album: null },
      ...{ who: whoOf(from, under.chat), name: nameOf(from), telegramId: under.message_id },
    }
  }
  const raw = message ?? edited
  if (raw === undefined) return { id, what: 'other' }
  const read = MessageSchema.safeParse(raw)
  if (!read.success) return { id, what: 'broken' }
  const { from, chat, message_id: telegramId, date, media_group_id: album = null } = read.data
  const sender = { who: whoOf(from, chat), name: from ? nameOf(from) : '', telegramId }
  if (message === undefined) return { id, what: 'edited', ...sender }
  return { id, what: incomingOf(read.data), sentAt: date * 1000, album, ...sender }
}

function incomingOf(message: RawMessage): Incoming {
  const {
    photo,
    document,
    forward_origin: forwarded,
    via_bot: bot,
    external_reply: other,
  } = message
  const words = message.text ?? message.caption ?? ''
  const passedOn = forwarded !== undefined || bot !== undefined
  // The last size is the largest one.
  const picture = photo?.at(-1)
  const files = [
    ...(picture
      ? [
          {
            ...{ fileId: picture.file_id, name: 'photo.jpg', type: 'image/jpeg', photo: true },
            size: picture.file_size ?? null,
          },
        ]
      : []),
    ...(document
      ? [
          {
            ...{ fileId: document.file_id, name: document.file_name ?? 'file', photo: false },
            ...(document.mime_type ? { type: document.mime_type } : {}),
            size: document.file_size ?? null,
          },
        ]
      : []),
  ]
  return {
    kind: 'message',
    text: passedOn ? '' : words,
    strangers: [message.quote?.text, passedOn ? words : ''].filter(Boolean).join('\n\n'),
    passedOn,
    files,
    // Only what Score has no eyes for comes with a caption and without a file it knows: a video, a voice message, music. An
    // outside reply without a quote adds nothing that Score could read; the person's own words still count.
    unread:
      files.length === 0 &&
      (message.caption !== undefined || (words === '' && other === undefined)),
    replyTo: message.reply_to_message?.message_id ?? null,
  }
}
