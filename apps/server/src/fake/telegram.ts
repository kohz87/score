import { Duplex } from 'node:stream'
import type { PinnedDeps } from '../net/pinned-client.ts'
import { PinnedError } from '../net/pinned-error.ts'

// A made-up Telegram inside this process (RT.U5-2), for fake mode and tests: it keeps updates until they are confirmed, holds a
// long poll open, and refuses what the real one says it refuses. No connection is opened, and the real address is never asked.

const HOST = 'api.telegram.org'
const PUBLIC = '93.184.215.14'
/** A token of the right shape that is nobody's. */
export const MADE_UP_TOKEN = '100200300:made-up-token-of-nobody_0123456789ab'
export const MADE_UP_BOT = { id: 100200300, username: 'example_score_bot', first_name: 'My Score' }

export interface MadeUpPerson {
  id: number
  name: string
}
export interface MadeUpFile {
  name: string
  type?: string
  /** Base64. */
  data: string
}
/** What the bot sent, as the person sees it. */
export interface SentByBot {
  id: number
  chat: number
  text: string
  buttons: { text: string; data: string }[]
  /** The text that is set off, as code is. */
  pre: string | null
  file: string | null
  replyTo: number | null
  edited: boolean
  at: number
}
export interface Asked {
  method: string
  path: string
  params: Record<string, unknown>
}
/** `status` with `body`, or a connection that breaks (before the answer, or after Telegram did what was asked) or hangs. */
export type Fault =
  | { status: number; body?: unknown; headers?: Record<string, string> }
  | 'refused'
  | 'lost'
  | 'hangs'

class Line extends Duplex {
  readonly remoteAddress = PUBLIC
  #came = Buffer.alloc(0)
  readonly #answer: (path: string, body: Buffer, line: Line) => Promise<Buffer | null>
  constructor(answer: (path: string, body: Buffer, line: Line) => Promise<Buffer | null>) {
    super()
    this.#answer = answer
  }
  override _read(): void {}
  override _write(chunk: Buffer, _: string, done: () => void): void {
    this.#came = Buffer.concat([this.#came, chunk])
    done()
    const end = this.#came.indexOf('\r\n\r\n')
    if (end < 0) return
    const head = this.#came.subarray(0, end).toString('latin1')
    const length = Number(/^content-length: *(\d+)/im.exec(head)?.[1] ?? 0)
    const body = this.#came.subarray(end + 4)
    if (body.length < length) return
    this.#came = Buffer.alloc(0)
    void this.#answer(head.split(' ')[1] ?? '', body, this).then((answer) => {
      if (this.destroyed) return
      if (answer === null) this.destroy(new Error('Closed'))
      else this.push(answer)
    })
  }
}

const written = (status: number, body: Buffer, headers: Record<string, string> = {}): Buffer => {
  const lines = Object.entries({ 'content-length': String(body.length), ...headers })
  const head = lines.map(([name, value]) => `${name}: ${value}\r\n`).join('')
  return Buffer.concat([Buffer.from(`HTTP/1.1 ${status} Said\r\n${head}\r\n`), body])
}
const json = (value: unknown) => Buffer.from(JSON.stringify(value))

export class MadeUpTelegram {
  token = MADE_UP_TOKEN
  webhook = ''
  /** Asked before each answer: something else to say, or nothing special. */
  before: (asked: Asked) => Fault | undefined = () => undefined
  readonly asked: Asked[] = []
  readonly sent: SentByBot[] = []
  readonly pressesAnswered: string[] = []
  readonly #files = new Map<string, Buffer>()
  #updates: { update_id: number; [kind: string]: unknown }[] = []
  #nextUpdate: number
  #nextMessage = 1
  #waiting = new Set<() => void>()
  readonly #clock: () => number
  constructor({ clock = Date.now, firstUpdate = 5000 } = {}) {
    this.#clock = clock
    this.#nextUpdate = firstUpdate
  }

  readonly net: PinnedDeps = {
    ownAddresses: () => [],
    lookup: (name) =>
      name === HOST
        ? Promise.resolve([{ address: PUBLIC }])
        : Promise.reject(new PinnedError('network')),
    connect: () => Promise.resolve(new Line((path, body, line) => this.#answer(path, body, line))),
    secure: (socket) => Promise.resolve(socket),
  }

  /** Updates that weren't confirmed yet. One without a number can't be. */
  get kept(): number {
    return this.#updates.filter(({ update_id: id }) => typeof id === 'number').length
  }
  /** Any update, a broken one too. */
  bring(update: Record<string, unknown>, id = this.#nextUpdate): number {
    this.#nextUpdate = Math.max(this.#nextUpdate, id) + 1
    this.#updates.push({ update_id: id, ...update })
    for (const wake of this.#waiting) wake()
    return id
  }
  /** `more`: any other field of a message there. */
  write(
    from: MadeUpPerson,
    text: string | null,
    {
      file,
      photo = false,
      more = {},
    }: { file?: MadeUpFile; photo?: boolean; more?: Record<string, unknown> } = {},
  ): number {
    const id = this.#nextMessage++
    const bytes = file ? Buffer.from(file.data, 'base64') : null
    const fileId = `file_${id}`
    if (bytes) this.#files.set(fileId, bytes)
    const kept = { file_id: fileId, file_size: bytes?.length }
    this.bring({
      message: {
        message_id: id,
        date: Math.floor(this.#clock() / 1000),
        from: { id: from.id, is_bot: false, first_name: from.name },
        chat: { id: from.id, type: 'private', first_name: from.name },
        ...(text === null ? {} : { [file ? 'caption' : 'text']: text }),
        ...(file && photo ? { photo: [{ ...kept, width: 640, height: 480 }] } : {}),
        ...(file && !photo
          ? { document: { ...kept, file_name: file.name, mime_type: file.type } }
          : {}),
        ...more,
      },
    })
    return id
  }
  press(from: MadeUpPerson, message: number, data: string): void {
    this.bring({
      callback_query: {
        id: `press_${this.#nextUpdate}`,
        from: { id: from.id, is_bot: false, first_name: from.name },
        message: { message_id: message, date: 0, chat: { id: from.id, type: 'private' } },
        data,
      },
    })
  }

  async #answer(path: string, body: Buffer, line: Line): Promise<Buffer | null> {
    const [, token, method = ''] = /^\/(?:file\/)?bot([^/]+)\/(.*)$/.exec(path) ?? []
    const isFile = path.startsWith('/file/')
    const params = isFile || method === 'sendDocument' ? formOf(body) : parsed(body)
    const asked = { method: isFile ? 'file' : method, path, params }
    this.asked.push(asked)
    const fault = this.before(asked)
    if (fault === 'refused') return null
    if (fault === 'hangs') return new Promise<never>(() => undefined)
    if (fault && fault !== 'lost')
      return written(
        fault.status,
        fault.body === undefined ? json({}) : json(fault.body),
        fault.headers,
      )
    if (token !== this.token) return no(401, 'Unauthorized')
    if (isFile) {
      const bytes = this.#files.get(method.replace(/^documents\//, ''))
      return bytes ? written(200, bytes) : no(404, 'Not Found')
    }
    const answer = await this.#do(method, params, line)
    return fault === 'lost' ? null : answer
  }

  async #do(method: string, params: Record<string, unknown>, line: Line): Promise<Buffer> {
    const chat = Number(params['chat_id'])
    const text = String(params['text'] ?? '')
    switch (method) {
      case 'getMe':
        return ok({ ...MADE_UP_BOT, is_bot: true, can_join_groups: true })
      case 'getWebhookInfo':
        return ok({ url: this.webhook, pending_update_count: 0 })
      case 'getUpdates':
        return this.#updatesFor(params, line)
      case 'getFile':
        return ok({
          file_id: params['file_id'],
          file_path: `documents/${String(params['file_id'])}`,
        })
      case 'answerCallbackQuery':
        this.pressesAnswered.push(text)
        return ok(true)
      case 'sendChatAction':
        return ok(true)
      case 'sendDocument':
        return this.#keep(chat, '', params, String(params['file']))
      case 'sendMessage':
        if (text.trim() === '' || text.length > 4096) return no(400, 'Bad Request: message text')
        return this.#keep(chat, text, params, null)
      case 'editMessageText': {
        const there = this.sent.find(({ id }) => id === params['message_id'])
        if (!there || there.text === text) return no(400, 'Bad Request: message is not modified')
        Object.assign(there, { text, edited: true, buttons: buttonsOf(params) })
        return ok({ message_id: there.id })
      }
    }
    return no(404, 'Not Found')
  }

  #keep(chat: number, text: string, params: Record<string, unknown>, file: string | null): Buffer {
    const id = this.#nextMessage++
    const marks = (params['entities'] ?? []) as { type: string; offset: number; length: number }[]
    const pre = marks.find(({ type }) => type === 'pre')
    const reply = params['reply_parameters'] as { message_id: number } | undefined
    this.sent.push({
      ...{ id, chat, text, file, edited: false, at: this.#clock() },
      buttons: buttonsOf(params),
      pre: pre ? text.slice(pre.offset, pre.offset + pre.length) : null,
      replyTo: reply?.message_id ?? null,
    })
    return ok({ message_id: id })
  }

  async #updatesFor(params: Record<string, unknown>, line: Line): Promise<Buffer> {
    if (this.webhook) return no(409, 'Conflict')
    const { offset, limit = 100, timeout = 0 } = params as Record<string, number | undefined>
    if (offset !== undefined)
      this.#updates = this.#updates.filter(({ update_id: id }) => id >= offset)
    if (this.#updates.length === 0 && timeout > 0)
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer)
          this.#waiting.delete(done)
          resolve()
        }
        const timer = setTimeout(done, timeout * 1000)
        timer.unref()
        this.#waiting.add(done)
        line.once('close', done)
      })
    return ok(this.#updates.slice(0, limit))
  }
}

const ok = (result: unknown) => written(200, json({ ok: true, result }))
const no = (status: number, description: string) =>
  written(status, json({ ok: false, error_code: status, description }))

function parsed(body: Buffer): Record<string, unknown> {
  try {
    return JSON.parse(body.toString('utf8')) as Record<string, unknown>
  } catch {
    return {}
  }
}
/** Of an upload only whom it is for and what the file is called. */
function formOf(body: Buffer): Record<string, unknown> {
  const text = body.toString('utf8')
  return {
    chat_id: Number(/name="chat_id"\r\n\r\n(\d+)/.exec(text)?.[1]),
    file: /filename="([^"]*)"/.exec(text)?.[1] ?? '',
  }
}
function buttonsOf(params: Record<string, unknown>): SentByBot['buttons'] {
  const markup = params['reply_markup'] as
    { inline_keyboard: { text: string; callback_data: string }[][] } | undefined
  return (markup?.inline_keyboard ?? [])
    .flat()
    .map(({ text, callback_data: data }) => ({ text, data }))
}
