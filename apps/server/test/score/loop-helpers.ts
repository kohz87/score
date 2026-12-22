import {
  FakeProvider,
  type FakeScripts,
  type FakeStep,
} from '../../src/runtimes/score/fake-provider.ts'
import { summaryEntry } from '../../src/runtimes/score/compaction-plan.ts'
import { runTurn } from '../../src/runtimes/score/loop.ts'
import type {
  Clock,
  Entry,
  ModelEvent,
  ModelProvider,
  ModelTarget,
  NewSummary,
  TurnEnd,
  TurnSpec,
  TurnStore,
  TurnTools,
  Usage,
} from '../../src/runtimes/score/types.ts'

export const say = (text: string): FakeStep => ({ event: { kind: 'text', text } })
export const muse = (text: string): FakeStep => ({ event: { kind: 'thinking', text } })
export const finish = (
  reason: Extract<ModelEvent, { kind: 'finish' }>['reason'] = 'stop',
  calls: Extract<ModelEvent, { kind: 'finish' }>['calls'] = [],
): FakeStep => ({ event: { kind: 'finish', reason, calls, usage: null, state: null } })

/** Time stands still until a test moves it. */
export class FakeClock implements Clock {
  time = 0
  readonly waits: number[] = []
  private readonly timers = new Set<{ at: number; done: () => void }>()
  now = () => this.time
  sleep = (ms: number, signal: AbortSignal): Promise<void> =>
    new Promise((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason)
      this.waits.push(ms)
      const timer = {
        at: this.time + ms,
        done: () => {
          signal.removeEventListener('abort', stop)
          resolve()
        },
      }
      const stop = () => {
        this.timers.delete(timer)
        reject(signal.reason)
      }
      signal.addEventListener('abort', stop, { once: true })
      this.timers.add(timer)
    })
  /** Goes to the next timer; false when there is none. */
  step(): boolean {
    const timer = [...this.timers].sort((a, b) => a.at - b.at)[0]
    if (!timer) return false
    this.timers.delete(timer)
    this.time = Math.max(this.time, timer.at)
    timer.done()
    return true
  }
}

export type Logged =
  | { op: 'history' | 'whole' | 'spend' | 'stream' }
  | { op: 'begin' | 'began'; n: number; target: ModelTarget; purpose?: 'compact' }
  | { op: 'summary'; summary: NewSummary }
  | { op: 'end'; n: number; outcome: string; code: string | null }
  | { op: 'commit'; n: number; text: string; usage: Usage | null }
  | { op: 'show' | 'think'; text: string }

export class StoreBroke extends Error {}

/** A store in memory. `before` runs in the middle of each call, by its number from 0, and may throw or press Stop. */
export class MemoryStore implements TurnStore {
  readonly log: Logged[] = []
  calls = 0
  private n = 0
  entries: Entry[]
  olderTurns: number
  readonly before: (call: number) => void
  readonly spends: ('ok' | 'over' | 'unknown')[]
  constructor(
    options: {
      entries?: Entry[]
      olderTurns?: number
      before?: (call: number) => void
      spends?: ('ok' | 'over' | 'unknown')[]
    } = {},
  ) {
    this.entries = options.entries ?? []
    this.olderTurns = options.olderTurns ?? 0
    this.before = options.before ?? (() => {})
    this.spends = options.spends ?? []
  }
  private async write(entry: Logged): Promise<void> {
    this.log.push(entry)
    await Promise.resolve()
    this.before(this.calls++)
  }
  async history() {
    await this.write({ op: 'history' })
    return { entries: this.entries, olderTurns: this.olderTurns }
  }
  async wholeHistory() {
    await this.write({ op: 'whole' })
    return this.entries
  }
  /** Keeps it as the database does. The turns that `olderTurns` counts are only a number here. */
  async saveSummary(summary: NewSummary) {
    await this.write({ op: 'summary', summary })
    const covered = this.entries.filter((e) => e.seq <= summary.coversTo && !e.standsFor)
    const earlier = this.entries.find((e) => e.standsFor)?.standsFor ?? 0
    const turns = earlier + new Set(covered.map((e) => e.turnId)).size
    const kept = this.entries.filter((e) => e.seq > summary.coversTo && !e.standsFor)
    this.entries = [summaryEntry(1e6 + this.calls, summary.text, turns), ...kept]
    this.olderTurns = 0
    return true
  }
  async spend() {
    await this.write({ op: 'spend' })
    return this.spends.shift() ?? 'ok'
  }
  async beginCall(target: ModelTarget, purpose: 'turn' | 'compact' = 'turn') {
    const n = ++this.n
    const call = { n, target, ...(purpose === 'compact' ? { purpose } : {}) }
    await this.write({ op: 'begin', ...call })
    this.log.push({ op: 'began', ...call })
    return n
  }
  endCall: TurnStore['endCall'] = (n, end) => this.write({ op: 'end', n, ...end })
  commitStep: TurnStore['commitStep'] = (n, step) => this.write({ op: 'commit', n, ...step })
  show = (text: string) => this.write({ op: 'show', text })
  think = (text: string) => this.write({ op: 'think', text })
  /** The log without what is there in every turn. */
  get ends() {
    return this.log.flatMap((e) => (e.op === 'end' ? [`${e.outcome}:${e.code}`] : []))
  }
  get shown() {
    return this.log.flatMap((e) => (e.op === 'show' ? [e.text] : [])).join('')
  }
  count = (op: Logged['op']) => this.log.filter((e) => e.op === op).length
}

export const targets = (...windows: (number | null)[]): ModelTarget[] =>
  windows.map((windowTokens, i) => ({ providerId: `p${i + 1}`, model: `m${i + 1}`, windowTokens }))

export interface Played {
  end: TurnEnd | null
  error: unknown
  store: MemoryStore
  clock: FakeClock
  fake: FakeProvider
}

/** Runs one turn to its end, moving the clock only when nothing else is left to do. No real time passes. */
export async function play(
  scripts: FakeScripts,
  options: {
    spec?: Partial<TurnSpec>
    store?: MemoryStore
    clock?: FakeClock
    provider?: (id: string, fake: ModelProvider) => ModelProvider
    tools?: TurnTools
  } = {},
): Promise<Played> {
  const store = options.store ?? new MemoryStore()
  const clock = options.clock ?? new FakeClock()
  const fake = new FakeProvider(scripts, { sleep: clock.sleep })
  const logged: ModelProvider = {
    stream(request) {
      store.log.push({ op: 'stream' })
      return fake.stream(request)
    },
    listModels: (signal) => fake.listModels(signal),
  }
  const played: Played = { end: null, error: null, store, clock, fake }
  let settled = false
  const spec: TurnSpec = {
    runId: 'sr_1',
    turnId: 'now',
    input: 'hello',
    persona: '',
    instructions: '',
    targets: targets(null),
    effort: null,
    signal: new AbortController().signal,
    ...options.spec,
  }
  runTurn(spec, {
    store,
    clock,
    tools: options.tools ?? null,
    provider: (id) => options.provider?.(id, logged) ?? logged,
    ...(options.tools ? { tools: options.tools } : {}),
  }).then(
    (end) => {
      played.end = end
      settled = true
    },
    (error: unknown) => {
      played.error = error
      settled = true
    },
  )
  for (;;) {
    await new Promise(setImmediate)
    if (settled) return played
    if (!clock.step()) throw new Error('The turn hangs')
  }
}
