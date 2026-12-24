import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { ProviderKeys } from '../auth/provider-keys.ts'
import { guardedFetch, GuardedFetchError } from '../net/guarded-fetch.ts'
import type { PinnedDeps } from '../net/pinned-client.ts'
import { pinnedFetch } from '../net/pinned-fetch.ts'
import { registerKnownSecret } from '../redact.ts'

// The Bot API of Telegram (10.5), and the only file that has the bot's token in its hands (RT.U5-2 d, e). The token is a part
// of every address, so nothing leaves here that could hold one: an error is a kind and a number, never a text of the network
// or of Telegram.

const ORIGIN = 'https://api.telegram.org'
/** What the token is sealed for. No connection can have this id: a colon isn't allowed in one. */
export const TELEGRAM_KEY_AT = { id: 'messages:telegram', origin: ORIGIN } as const
/** As @BotFather gives it: the bot's number, a colon, and the secret. */
export const isBotToken = (text: string) => /^\d{1,16}:[A-Za-z0-9_-]{30,200}$/.test(text)

/** Telegram's own limits. */
export const TEXT_MAX = 4096
export const DOWNLOAD_MAX = 20 * 1024 * 1024
export const UPLOAD_MAX = 50 * 1024 * 1024

const ANSWER_MAX = 8 * 1024 * 1024
const PATIENCE_MS = 20_000
/** A big file on a slow line. */
const FILE_MS = 5 * 60_000

/**
 * `unreached`: no answer, or none that can be read. `busy`: too many requests, or trouble at Telegram's side; try again.
 * `refused`: any other 4xx. `too_large`: more than Score takes.
 */
export type TelegramProblem = 'unreached' | 'busy' | 'refused' | 'too_large'
export class TelegramError extends Error {
  override readonly name = 'TelegramError'
  readonly kind: TelegramProblem
  readonly status: number | null
  readonly retryAfterMs: number | null
  constructor(
    kind: TelegramProblem,
    status: number | null = null,
    retryAfterMs: number | null = null,
  ) {
    super(`Telegram: ${kind}${status === null ? '' : ` (${status})`}`)
    this.kind = kind
    this.status = status
    this.retryAfterMs = retryAfterMs
  }
}

export interface Button {
  text: string
  /** 1 to 64 bytes. */
  data: string
}
/** `offset` and `length` in UTF-16 units, as a JS string counts. */
export interface Entity {
  type: 'pre' | 'bold'
  offset: number
  length: number
}
export interface TextToSend {
  text: string
  entities?: Entity[] | undefined
  /** One row of buttons each. */
  buttons?: Button[][] | undefined
  /** The message there that this one answers. */
  replyTo?: number | undefined
}

const Envelope = z.object({ ok: z.literal(true), result: z.unknown() })
const Refusal = z.object({
  parameters: z
    .object({ retry_after: z.number().positive().optional().catch(undefined) })
    .optional(),
})
const Me = z.object({
  id: z.int().positive(),
  is_bot: z.literal(true),
  username: z.string().regex(/^[A-Za-z0-9_]{1,64}$/),
  first_name: z.string(),
})
const Sent = z.object({ message_id: z.int() })
const Webhook = z.object({ url: z.string() })
const FileInfo = z.object({ file_path: z.string() })
/** The path goes into an address: plain names only. */
const isPlainPath = (path: string) =>
  /^[\w-][\w.-]*(?:\/[\w-][\w.-]*)*$/.test(path) && !path.includes('..')

const UPDATES = ['message', 'edited_message', 'callback_query']
const noPreview = { link_preview_options: { is_disabled: true } }
const keyboard = (buttons: Button[][] | undefined) =>
  buttons && {
    reply_markup: {
      inline_keyboard: buttons.map((row) =>
        row.map(({ text, data }) => ({ text, callback_data: data })),
      ),
    },
  }

export type Telegram = ReturnType<typeof telegramAt>

/** Where the token is. */
export type TokenStore = Pick<ProviderKeys, 'keyFor'>
/** The bot of the stored token, or null when it can't be read. The one place that asks for it whole (invariant R2-2a). */
export function telegramOf(keys: TokenStore, keySealed: string, net?: PinnedDeps): Telegram | null {
  const token = keys.keyFor({ ...TELEGRAM_KEY_AT, keySealed })
  return token === null || !isBotToken(token) ? null : telegramAt(token, net)
}

export function telegramAt(token: string, net?: PinnedDeps) {
  registerKnownSecret(token)
  // The secret half too: a text that cuts the number off still holds what matters.
  registerKnownSecret(token.slice(token.indexOf(':') + 1))

  const ask = async (
    path: string,
    init: RequestInit,
    signal: AbortSignal,
    { firstByteMs = PATIENCE_MS, totalMs = 60_000, maxBytes = ANSWER_MAX } = {},
  ): Promise<{ status: number; bytes: Buffer }> => {
    const fetch = guardedFetch(
      { origin: ORIGIN, maxBytes, firstByteMs, idleMs: PATIENCE_MS, totalMs },
      pinnedFetch({ origin: ORIGIN, maxBytes, allow: 'public' }, net),
    )
    try {
      const response = await fetch(`${ORIGIN}${path}`, { ...init, signal })
      return { status: response.status, bytes: Buffer.from(await response.arrayBuffer()) }
    } catch (error) {
      if (signal.aborted) throw signal.reason
      const large = error instanceof GuardedFetchError && error.code === 'too_large'
      throw new TelegramError(large ? 'too_large' : 'unreached')
    }
  }
  const read = <T>(
    schema: z.ZodType<T>,
    { status, bytes }: { status: number; bytes: Buffer },
  ): T => {
    const said = parsed(bytes)
    if (status >= 400) {
      const after = Refusal.safeParse(said).data?.parameters?.retry_after
      throw new TelegramError(
        status === 429 || status >= 500 ? 'busy' : 'refused',
        status,
        after === undefined ? null : after * 1000,
      )
    }
    const answer = Envelope.safeParse(said)
    const result = answer.success ? schema.safeParse(answer.data.result) : null
    if (!result?.success) throw new TelegramError('unreached', status)
    return result.data
  }
  const call = async <T>(
    method: string,
    schema: z.ZodType<T>,
    params: Record<string, unknown>,
    signal: AbortSignal,
    limits?: Parameters<typeof ask>[3],
  ): Promise<T> =>
    read(
      schema,
      await ask(
        `/bot${token}/${method}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(params),
        },
        signal,
        limits,
      ),
    )
  const text = ({ text, entities, buttons, replyTo }: TextToSend) => ({
    text,
    ...noPreview,
    ...(entities?.length ? { entities } : {}),
    ...keyboard(buttons),
    ...(replyTo === undefined
      ? {}
      : { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } }),
  })

  return {
    async me(signal: AbortSignal) {
      const { id, username, first_name: name } = await call('getMe', Me, {}, signal)
      return { id, username, name }
    },
    /** Another program gets the bot's messages at an address of its own. Score only says so. */
    hasWebhook: async (signal: AbortSignal) =>
      (await call('getWebhookInfo', Webhook, {}, signal)).url !== '',
    /** What came, as it is: `updates.ts` reads it. `offset` tells Telegram that everything before it was taken. */
    updates: (
      { offset, waitS, limit }: { offset: number | null; waitS: number; limit: number },
      signal: AbortSignal,
    ) =>
      call(
        'getUpdates',
        z.array(z.unknown()),
        {
          ...{ timeout: waitS, limit, allowed_updates: UPDATES },
          ...(offset === null ? {} : { offset }),
        },
        signal,
        { firstByteMs: waitS * 1000 + PATIENCE_MS, totalMs: waitS * 1000 + 60_000 },
      ),
    send: async (chat: number, message: TextToSend, signal: AbortSignal) =>
      (await call('sendMessage', Sent, { chat_id: chat, ...text(message) }, signal)).message_id,
    /** Without buttons, those it had are gone. */
    edit: async (chat: number, id: number, message: TextToSend, signal: AbortSignal) => {
      const to = { chat_id: chat, message_id: id }
      await call('editMessageText', z.unknown(), { ...to, ...text(message) }, signal)
    },
    answerPress: async (pressId: string, said: string, signal: AbortSignal) => {
      const answer = { callback_query_id: pressId, ...(said ? { text: said.slice(0, 200) } : {}) }
      await call('answerCallbackQuery', z.unknown(), answer, signal)
    },
    typing: async (chat: number, signal: AbortSignal) => {
      await call('sendChatAction', z.unknown(), { chat_id: chat, action: 'typing' }, signal)
    },
    async download(fileId: string, signal: AbortSignal): Promise<Buffer> {
      const { file_path: path } = await call('getFile', FileInfo, { file_id: fileId }, signal)
      if (!isPlainPath(path)) throw new TelegramError('refused')
      const answer = await ask(`/file/bot${token}/${path}`, { method: 'GET' }, signal, {
        maxBytes: DOWNLOAD_MAX,
        totalMs: FILE_MS,
      })
      if (answer.status !== 200) read(z.never(), answer)
      return answer.bytes
    },
    async sendFile(chat: number, file: { name: string; bytes: Uint8Array }, signal: AbortSignal) {
      const form = formOf(chat, file)
      const answer = await ask(
        `/bot${token}/sendDocument`,
        { method: 'POST', headers: { 'content-type': form.type }, body: form.body },
        signal,
        { firstByteMs: FILE_MS, totalMs: FILE_MS },
      )
      return read(Sent, answer).message_id
    },
  }
}

function formOf(chat: number, { name, bytes }: { name: string; bytes: Uint8Array }) {
  const boundary = `part-${randomBytes(16).toString('hex')}`
  const field = (named: string) =>
    `--${boundary}\r\nContent-Disposition: form-data; name="${named}"`
  // Nothing in a name may end the line it stands in.
  const plain = name.replace(/[\p{Cc}"\\]/gu, '_')
  const head = `${field('chat_id')}\r\n\r\n${chat}\r\n${field('document')}; filename="${plain}"\r\nContent-Type: application/octet-stream\r\n\r\n`
  return {
    type: `multipart/form-data; boundary=${boundary}`,
    body: new Uint8Array(
      Buffer.concat([Buffer.from(head), bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]),
    ),
  }
}

function parsed(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8'))
  } catch {
    return undefined
  }
}
