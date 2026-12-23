import {
  APP_PONG_WITHIN_MS,
  APP_SAVE_EVERY_MS,
  type AppAskResponse,
  type AppData,
  type AppJson,
  type AppMessageOut,
} from '@score/contract'
import {
  checkMessage,
  freshBudget,
  QUESTIONS_WAITING_MAX,
  type Act,
  type StoppedFor,
} from './app-messages.ts'
import { ASK_FAILED, TOO_MANY } from './app-words.ts'

/**
 * The one way into an app and out of it (RT.U3-4). Score makes both ends of a channel, gives one to the frame inside the
 * app's page and listens only on its own: words that another frame or tab posts to Score's window are heard by nobody.
 * Score's own script in the app's page takes that end, only from `top` (apps/server/src/apps/own-script.ts).
 */

/** All that a message of an app can lead to. None is told which app it is: whoever opened the page knows that. */
export interface Handlers {
  read(): Promise<Pick<AppData, 'data' | 'at' | 'state'>>
  /** `leaving`: the page is going away, and what isn't sent now is never sent. */
  save(state: AppJson, leaving: boolean): Promise<unknown>
  ask(prompt: string): Promise<AppAskResponse>
  /** For the line above the app. */
  news(what: News): void
}
export type News =
  | { is: 'answering' | 'silent' | 'saved' | 'not saved' | 'given' | 'not given' }
  | { is: 'stopped'; for: StoppedFor }

export interface Clock {
  now(): number
  set(run: () => void, after: number): unknown
  clear(timer: unknown): void
}
const browserClock: Clock = {
  now: () => performance.now(),
  set: (run, after) => setTimeout(run, after),
  clear: (timer) => clearTimeout(timer as number),
}
/** No app can guess it, so none can answer before it is asked and then hang. */
const anyNumber = (): number => crypto.getRandomValues(new Uint32Array(1))[0]! + 1
/** A timer this much too late says that the computer slept, not that the app did. */
const LATE_MS = 1_000

export interface Channel {
  /** There is new data for the app. */
  changed(): void
  /** Writes a state that still waits, now. */
  flush(): void
  /** What the app said before still counts; from here on it changes nothing. */
  close(): void
}

/** After the frame has loaded. Null when no app is in it, as when the server answered with an error. */
export function openChannel(
  frame: { readonly contentWindow: Window | null },
  handlers: Handlers,
  clock: Clock = browserClock,
  nextPing: () => number = anyNumber,
): Channel | null {
  const inside = frame.contentWindow?.[0]
  if (!inside) return null
  const { port1: port, port2: theirs } = new MessageChannel()
  let open = true
  let budget = freshBudget(clock.now())
  const timers = new Map<string, unknown>()
  const later = (name: string, run: () => void, after: number) => {
    clock.clear(timers.get(name))
    timers.set(name, clock.set(run, after))
  }
  const tell = (message: AppMessageOut) => {
    if (open) port.postMessage(message)
  }

  // Data and state
  let ready = false
  let wanted: 'nothing' | 'data' | 'both' = 'nothing'
  let reading = false
  async function give() {
    if (reading) return
    reading = true
    while (open && wanted !== 'nothing') {
      const withState = wanted === 'both'
      wanted = 'nothing'
      try {
        const { data, at, state } = await handlers.read()
        if (!open) return
        tell({ type: 'data', data, at })
        // What the app said last is newer than what the server has.
        if (withState) tell({ type: 'state', state: (waiting ?? writing)?.state ?? state })
        handlers.news({ is: 'given' })
      } catch {
        if (open) handlers.news({ is: 'not given' })
      }
    }
    reading = false
  }

  // What the app keeps
  let waiting: { state: AppJson } | null = null
  let writing: { state: AppJson } | null = null
  let wroteAt = -Infinity
  async function write(leaving = false) {
    if (!waiting) return
    const mine = waiting
    writing = mine
    waiting = null
    wroteAt = clock.now()
    let is: 'saved' | 'not saved' = 'saved'
    try {
      await handlers.save(mine.state, leaving)
    } catch {
      is = 'not saved'
    }
    if (writing === mine) writing = null
    if (!open) return
    handlers.news({ is })
    writeSoon()
  }
  function writeSoon() {
    if (!open || writing || !waiting) return
    const after = wroteAt + APP_SAVE_EVERY_MS - clock.now()
    if (after > 0) later('save', writeSoon, after)
    else void write()
  }

  // Questions, one after the other
  const line: { id: string; prompt: string }[] = []
  let asking = false
  async function askNext() {
    if (asking || !open) return
    const question = line.shift()
    if (!question) return
    asking = true
    const { id, prompt } = question
    try {
      const said = await handlers.ask(prompt)
      tell(
        said.status === 'answered'
          ? { type: 'answer', id, text: said.text }
          : { type: 'refused', id, reason: said.reason },
      )
    } catch {
      tell({ type: 'refused', id, reason: ASK_FAILED })
    }
    asking = false
    void askNext()
  }

  // Does it still run?
  function ping() {
    budget = { ...budget, ping: nextPing() }
    tell({ type: 'ping', n: budget.ping! })
    wait()
  }
  function wait() {
    const due = clock.now() + APP_PONG_WITHIN_MS
    const over = () => {
      if (clock.now() - due > LATE_MS) wait()
      // The same ping stays out: when the app comes back, it answers it.
      else handlers.news({ is: 'silent' })
    }
    later('ping', over, APP_PONG_WITHIN_MS)
  }

  function act(what: Act) {
    switch (what.type) {
      case 'ready':
        ready = true
        wanted = 'both'
        return void give()
      case 'save':
        waiting = { state: what.state }
        return writeSoon()
      case 'ask':
        if (line.length >= QUESTIONS_WAITING_MAX)
          return tell({ type: 'refused', id: what.id, reason: TOO_MANY })
        line.push({ id: what.id, prompt: what.prompt })
        return void askNext()
      default:
        return what satisfies never
    }
  }
  function hear(raw: unknown) {
    if (!open) return
    const checked = checkMessage(raw, budget, clock.now())
    budget = checked.budget
    const { found } = checked
    if (found.is === 'act') act(found.act)
    else if (found.is === 'refused') tell({ type: 'refused', id: found.id, reason: TOO_MANY })
    else if (found.is === 'alive') {
      handlers.news({ is: 'answering' })
      later('ping', ping, APP_PONG_WITHIN_MS)
    } else if (found.is === 'stopped') {
      end()
      handlers.news({ is: 'stopped', for: found.for })
    }
  }
  function end() {
    open = false
    waiting = null
    line.length = 0
    for (const timer of timers.values()) clock.clear(timer)
    port.onmessage = port.onmessageerror = null
    port.close()
  }

  port.onmessage = (event) => hear(event.ports.length > 0 ? undefined : event.data)
  port.onmessageerror = () => hear(undefined)
  // The frame has no origin that could be named; only the window itself says who gets it.
  inside.postMessage(null, '*', [theirs])
  ping()
  return {
    changed() {
      if (!ready || !open) return
      if (wanted === 'nothing') wanted = 'data'
      void give()
    },
    flush: () => void write(true),
    close() {
      if (!open) return
      void write()
      end()
    },
  }
}
