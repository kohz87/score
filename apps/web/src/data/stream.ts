import {
  parseStreamFrame,
  StreamEventSchema,
  StreamEnvelopeSchema,
  type StreamControlFrame,
  type StreamEvent,
} from '@score/contract'
import { readApproval } from './unread-approvals.ts'

export type StreamStatus = 'connecting' | 'open' | 'reconnecting'
export type StreamControl = {
  frame: StreamControlFrame
  resync: boolean
  epochChanged: boolean
  /** The very first hello: snapshots fetched before it may predate the stream's head. */
  first: boolean
}
export type StreamSource = {
  subscribe: (listener: (event: StreamEvent) => void) => () => void
  onControl: (listener: (control: StreamControl) => void) => () => void
}

type EventSourceLike = {
  addEventListener: (type: string, listener: EventListener) => void
  close: () => void
  readonly readyState?: number
}
/** What an EventSource says after the server answered with something other than a stream (a lost line stays 0). */
const REFUSED = 2
type StreamClientOptions = {
  /** The server refused the stream, which it does to a browser that isn't paired (RT.U1-30). It is tried again as ever. */
  onRefused?: () => void
  url?: string
  EventSourceImpl?: new (url: string) => EventSourceLike
  random?: () => number
  setTimeout?: (callback: () => void, delay: number) => unknown
  clearTimeout?: (timer: unknown) => void
}

/** The seq of an approval event this build can't read, which is then counted; null for any other bad frame. */
function unreadApproval(frame: MessageEvent<string>): number | null {
  try {
    const { type, seq, data } = StreamEnvelopeSchema.parse(JSON.parse(frame.data))
    if (type !== 'approval.requested' && type !== 'approval.updated') return null
    return frame.lastEventId === String(seq) && readApproval(data) === null ? seq : null
  } catch {
    return null
  }
}

export function createStreamClient({
  url = '/api/stream',
  onRefused,
  EventSourceImpl = globalThis.EventSource,
  random = Math.random,
  setTimeout: schedule = globalThis.setTimeout,
  clearTimeout: cancel = (timer) => globalThis.clearTimeout(timer as ReturnType<typeof setTimeout>),
}: StreamClientOptions = {}) {
  const listeners = new Set<(event: StreamEvent) => void>()
  const controls = new Set<(control: StreamControl) => void>()
  const statusListeners = new Set<() => void>()
  const unknownTypes = new Set<string>()
  // `look.changed` (contract §16) reaches the app even before the stream's event union lists it.
  const lookListeners = new Set<(data: unknown) => void>()
  let currentStatus: StreamStatus = 'connecting'
  let epoch: string | undefined
  let lastSeq: number | undefined
  let headSeq: number | undefined
  let backoff = 500
  let source: EventSourceLike | undefined
  let timer: unknown
  let closed = false
  /** The page was left, and the browser may keep it for the way back. */
  let left = false

  function setStatus(value: StreamStatus) {
    currentStatus = value
    statusListeners.forEach((listener) => listener())
  }

  function open() {
    let nextUrl = url
    if (epoch !== undefined && lastSeq !== undefined) {
      const [path, query = ''] = url.split('?')
      const params = new URLSearchParams(query)
      params.set('since', String(lastSeq))
      params.set('epoch', epoch)
      nextUrl = `${path}?${params}`
    }
    const connection = new EventSourceImpl(nextUrl)
    source = connection
    const receive: EventListener = (message) => {
      if (closed || source !== connection) return
      const frame = message as MessageEvent<string>
      let parsed: ReturnType<typeof parseStreamFrame>
      try {
        parsed = parseStreamFrame(frame.data)
        if (parsed.kind === 'event' && frame.lastEventId !== String(parsed.event.seq))
          throw new Error('Durable stream id does not match its sequence')
      } catch (error) {
        console.error('Invalid stream frame', error)
        const skipped = unreadApproval(frame)
        if (skipped !== null) lastSeq = Math.max(lastSeq ?? 0, skipped)
        return
      }
      if (parsed.kind === 'unknown') {
        const envelope = StreamEnvelopeSchema.safeParse(JSON.parse(frame.data) as unknown)
        if (envelope.success && frame.lastEventId === String(envelope.data.seq))
          lastSeq = Math.max(lastSeq ?? 0, envelope.data.seq)
        if (parsed.type === 'look.changed' && envelope.success)
          lookListeners.forEach((listener) => listener(envelope.data.data))
        if (!unknownTypes.has(parsed.type)) {
          unknownTypes.add(parsed.type)
          console.debug('Unknown stream event type', parsed.type)
        }
      } else if (parsed.kind === 'event') {
        lastSeq = Math.max(lastSeq ?? 0, Number(frame.lastEventId))
        listeners.forEach((listener) => listener(parsed.event))
      } else {
        const control = parsed.frame
        const epochChanged =
          control.type === 'stream.hello' && epoch !== undefined && epoch !== control.data.epoch
        const first = control.type === 'stream.hello' && epoch === undefined
        if (control.type === 'stream.hello') {
          headSeq = control.data.headSeq
          if (epochChanged || lastSeq === undefined) lastSeq = headSeq
          epoch = control.data.epoch
          backoff = 500
          setStatus('open')
        }
        controls.forEach((listener) =>
          listener({
            frame: control,
            resync: epochChanged || control.type === 'stream.reset',
            epochChanged,
            first,
          }),
        )
        if (control.type === 'stream.reset') lastSeq = headSeq
      }
    }
    const types = [
      'message',
      'stream.hello',
      'stream.reset',
      'look.changed',
      ...StreamEventSchema.options.map((schema) => schema.shape.type.value),
    ]
    types.forEach((type) => connection.addEventListener(type, receive))
    connection.addEventListener('error', () => {
      if (closed || source !== connection) return
      const refused = connection.readyState === REFUSED
      connection.close()
      source = undefined
      setStatus('reconnecting')
      if (refused) onRefused?.()
      const delay = backoff * (0.8 + random() * 0.4)
      backoff = Math.min(backoff * 2, 10000)
      timer = schedule(open, delay)
    })
  }

  /**
   * A browser that keeps a left page keeps its connections too, and has only six for one server: the streams of pages that nobody sees
   * would leave none for the page that is opened next (DT-26). What happened meanwhile comes after the cursor, as after a lost line.
   */
  function leave() {
    left = true
    source?.close()
    source = undefined
    if (timer !== undefined) cancel(timer)
    timer = undefined
  }
  /** Also said of each page that is new. */
  function comeBack() {
    if (!left) return
    left = false
    backoff = 500
    setStatus('reconnecting')
    open()
  }
  globalThis.addEventListener('pagehide', leave)
  globalThis.addEventListener('pageshow', comeBack)

  open()
  return {
    subscribe(listener: (event: StreamEvent) => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    /** The shared look changed on another device: `{ activeTheme, mode }`, to be validated by the caller. */
    onLookChanged(listener: (data: unknown) => void) {
      lookListeners.add(listener)
      return () => {
        lookListeners.delete(listener)
      }
    },
    onControl(listener: (control: StreamControl) => void) {
      controls.add(listener)
      return () => {
        controls.delete(listener)
      }
    },
    status: {
      getSnapshot: () => currentStatus,
      subscribe(listener: () => void) {
        statusListeners.add(listener)
        return () => {
          statusListeners.delete(listener)
        }
      },
    },
    close() {
      closed = true
      globalThis.removeEventListener('pagehide', leave)
      globalThis.removeEventListener('pageshow', comeBack)
      leave()
      listeners.clear()
      controls.clear()
      lookListeners.clear()
      statusListeners.clear()
    },
  }
}
export type StreamClient = ReturnType<typeof createStreamClient>
