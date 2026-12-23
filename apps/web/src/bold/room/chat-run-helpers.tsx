import type { Job, Message, StreamEvent } from '@score/contract'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, render } from '@testing-library/react'
import { vi } from 'vitest'
import { createQueryClient, StreamContext } from '../../data/query-client.ts'
import { createStreamQueryRegistry, immediateFrameScheduler } from '../../data/resync.ts'
import type { StreamClient, StreamControl } from '../../data/stream.ts'
import { isNewer } from '../../routes/chat/page-bound.ts'
import { changeCachedJob } from './room-queries.ts'
import { jsonResponse, makeJob, makeMessage } from './room-test-utils.tsx'
import { useChatRun } from './use-chat-run.tsx'

// Browser tabs with one chat open, against a made-up server that pages, forgets and restores as the real one does.

type Stored = { message: Message; gone: null | 'itself' | 'topic' }
type Data = Record<string, unknown>

export function chatServer() {
  const all: Stored[] = []
  const log: StreamEvent[] = []
  const topics = new Set(['main', 'side'])
  const tabs = new Set<(event: StreamEvent) => void>()
  let held: (() => void)[] | null = null
  let forgets = false
  const live = () =>
    all
      .filter((one) => !one.gone)
      .map((one) => one.message)
      .sort((a, b) => (isNewer(a, b) ? 1 : -1))
  const tell = (type: string, data: Data) => {
    const event = { seq: log.length + 1, ts: '', type, data } as unknown as StreamEvent
    log.push(event)
    tabs.forEach((tab) => tab(event))
  }
  const pick = (k: number) => {
    const here = live()
    return all.find((one) => one.message === here[k % Math.max(here.length, 1)])
  }
  return {
    live,
    log,
    tabs,
    jobs: () =>
      [...topics].map((id) => {
        const messageCount = live().filter((message) => message.jobId === id).length
        return makeJob({ id, isDefault: id === 'main', messageCount })
      }),
    say(many: number, author: Message['author'] = { kind: 'agent', agentId: 'builder' }) {
      for (let i = 0; i < many; i++) {
        const n = all.length
        const message = makeMessage({
          // Ids that don't follow the time, and several messages of one moment.
          id: `m${(n * 7919) % 100_003}`,
          author,
          jobId: n % 4 === 0 && topics.has('side') ? 'side' : 'main',
          parts: [{ kind: 'text', text: `${n}` }],
          createdAt: new Date(Date.UTC(2026, 0, 1) + Math.floor(n / 3) * 1000).toISOString(),
        })
        all.push({ message, gone: null })
        tell('message.created', message)
      }
    },
    edit(k: number) {
      const one = pick(k)
      if (!one) return
      const parts: Message['parts'] = [{ kind: 'text', text: `edited ${log.length}` }]
      one.message = { ...one.message, parts }
      tell('message.updated', { roomId: 'room-1', messageId: one.message.id, parts })
    },
    remove(k: number) {
      const one = pick(k)
      if (!one) return
      one.gone = 'itself'
      tell('message.deleted', { roomId: 'room-1', messageId: one.message.id })
    },
    /** Deletes the side topic with its messages, or takes that back; true when it is back. */
    topic() {
      const back = !topics.delete('side')
      if (back) topics.add('side')
      for (const one of all)
        if (one.message.jobId === 'side' && one.gone !== 'itself') one.gone = back ? null : 'topic'
      if (back) tell('job.upserted', makeJob({ id: 'side' }) as unknown as Data)
      else tell('job.deleted', { id: 'side', roomId: 'room-1' })
      return back
    },
    /** From now on it can't read from a message on: as when that message is gone for good. */
    forget: () => void (forgets = true),
    forgot: () => forgets,
    hold: () => void (held ??= []),
    async release() {
      const waiting = held ?? []
      held = null
      waiting.forEach((answer) => answer())
      await Promise.resolve()
    },
    async answer(input: RequestInfo | URL): Promise<Response> {
      const query = new URL(String(input), 'http://x').searchParams
      const [before, from] = [query.get('before')?.slice(3), query.get('from')]
      if (from && forgets) {
        const error = { code: 'bad_request', message: 'Unknown message.' }
        return Response.json({ error }, { status: 400 })
      }
      const find = (id: string | null | undefined) =>
        all.find((one) => one.message.id === id)?.message
      const [end, place] = [find(before), find(from)]
      const items = live().filter((one) => !end || isNewer(end, one))
      const older = items.filter((one) => !place || isNewer(place, one))
      const cut = from ? items.slice(older.length) : older.slice(-Number(query.get('limit')))
      const shown = from ? cut.slice(0, 500) : cut
      const first = from ? place! : shown[0]
      const more = first && items.some((one) => isNewer(first, one))
      const body = {
        ...{
          asOfSeq: log.length,
          items: shown.reverse(),
          nextCursor: more ? `id:${first.id}` : null,
        },
        ...(cut.length > shown.length ? { later: true } : {}),
      }
      if (held) await new Promise<void>((resolve) => held!.push(resolve))
      return jsonResponse(body)
    },
  }
}
export type ChatServer = ReturnType<typeof chatServer>

type Run = ReturnType<typeof useChatRun>
type Shown = { roomId: string; jobs: Job[]; onRun: (run: Run) => void }
function Chat({ roomId, jobs, onRun }: Shown) {
  const run = useChatRun(roomId, jobs, null)
  onRun(run)
  const { root, readers } = run
  return <div ref={root}>{readers}</div>
}

/** One browser tab. Its stream can be lost; it comes back with what was missed, or with the word that this is not known. */
let opened = 0
export function openTab(server: ChatServer) {
  // Real tabs share nothing. These share the modules, so each has a name of its own for the chat.
  const roomId = `tab-${opened++}`
  const queryClient = createQueryClient()
  const listeners = new Set<(event: StreamEvent) => void>()
  const controls = new Set<(control: StreamControl) => void>()
  const stream = {
    subscribe: (one: (event: StreamEvent) => void) => (
      listeners.add(one),
      () => listeners.delete(one)
    ),
    onControl: (one: (control: StreamControl) => void) => (
      controls.add(one),
      () => controls.delete(one)
    ),
  } as unknown as StreamClient
  const queries = createStreamQueryRegistry(queryClient, stream, immediateFrameScheduler)
  let run!: Run
  let online = true
  let seen = server.log.length
  const ui = () => (
    <QueryClientProvider client={queryClient}>
      <StreamContext value={{ client: stream, queries }}>
        <div className="stream">
          <Chat roomId={roomId} jobs={server.jobs()} onRun={(next) => (run = next)} />
        </div>
      </StreamContext>
    </QueryClientProvider>
  )
  const receive = (event: StreamEvent) => {
    if (!online) return
    seen = event.seq
    const own = { ...event, data: { ...event.data, roomId } } as StreamEvent
    listeners.forEach((listener) => listener(own))
    if (event.type.startsWith('job.')) view.rerender(ui())
  }
  server.tabs.add(receive)
  const view = render(ui())
  const scroller = view.container.querySelector('.stream')!
  Object.defineProperty(scroller, 'scrollHeight', { get: () => 10_000 })
  Object.defineProperty(scroller, 'clientHeight', { get: () => 500 })
  scroller.scrollTop = 9_500
  return {
    run: () => run,
    online: () => online,
    up: () => scroller.scrollTop < 9_000,
    /** Until the next scroll the reader stays there. */
    scroll(top: number) {
      scroller.scrollTop = top
      scroller.dispatchEvent(new Event('scroll'))
    },
    /** The person deletes the side topic in this tab, or takes that back: known here without the stream. */
    topic() {
      const back = server.topic()
      changeCachedJob(queryClient, makeJob({ id: 'side', roomId }), back ? 'upsert' : 'delete')
      view.rerender(ui())
    },
    lose: () => void (online = false),
    back(known: boolean) {
      if (online) return
      online = true
      if (known) server.log.slice(seen).forEach(receive)
      else {
        seen = server.log.length
        view.rerender(ui())
        const control = { frame: {}, resync: true, epochChanged: false, first: false }
        controls.forEach((listener) => listener(control as StreamControl))
      }
    },
    close() {
      server.tabs.delete(receive)
      view.unmount()
      queries.dispose()
      queryClient.clear()
    },
  }
}
export type Tab = ReturnType<typeof openTab>

/** Everything that is on its way arrives, and the chat settles. */
export const settle = (step?: () => unknown) =>
  act(async () => {
    await step?.()
    await vi.advanceTimersByTimeAsync(120)
  })
