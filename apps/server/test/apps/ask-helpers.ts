import type { AppAskResponse, AppLimits } from '@score/contract'
import { afterEach } from 'vitest'
import { createAsker, type Asker, type AskerDeps } from '../../src/apps/ask.ts'
import { createPriceCall } from '../../src/domain/prices/cost.ts'
import { createPriceStore } from '../../src/domain/prices/store.ts'
import {
  FakeProvider,
  type FakeScripts,
  type FakeStep,
} from '../../src/runtimes/score/fake-provider.ts'
import type { Usage } from '../../src/runtimes/score/types.ts'
import { FakeClock } from '../score/loop-helpers.ts'
import { desk, type Desk } from './helpers.ts' // prettier-ignore

export const MODEL = { providerId: 'example', model: 'example-large' }
/** Where `storeProfile` says that provider is. */
export const ADDRESS = 'https://models.example'
export const usage = (input: number, output: number, reportedUsd: number | null = null): Usage => ({
  ...{ input, output, reportedUsd, cachedInput: 0, cacheWrite: 0, reasoning: 0 },
})
export const says = (text: string, used: Usage | null = usage(100, 20)): FakeStep[] => [
  { event: { kind: 'text', text } },
  { event: { kind: 'finish', reason: 'stop', calls: [], usage: used, state: null } },
]
export const HANGS: FakeStep[] = [{ hang: true }]

export interface AskDesk extends Desk {
  asker: Asker
  provider: FakeProvider
  /** Its waits end when a test says so (`step`); what time it is, `clock` says. */
  timer: FakeClock
  errors: unknown[]
  /** From the page of that version; the first one, when it isn't said. */
  ask(id: string, prompt?: string, signal?: AbortSignal, version?: number): Promise<AppAskResponse>
  /** An app that may ask, with these limits. */
  asking(limits?: Partial<AppLimits>): Promise<string>
  rows(): Record<string, unknown>[]
}

const askers: Asker[] = []
afterEach(async () => {
  for (const asker of askers.splice(0)) await asker.close()
})

/** Apps, and an asker with a fake provider and the prices that are stored: a dollar for 1,000 tokens in, two for as many out. */
export function askDesk(scripts: FakeScripts, more: Partial<AskerDeps> = {}): AskDesk {
  const base = desk()
  const { db, apps, clock } = base
  const timer = new FakeClock()
  const provider = new FakeProvider(scripts, { sleep: timer.sleep })
  const prices = createPriceStore(db)
  db.sqlite.exec(`UPDATE model_providers SET pricing = 'person'`)
  const price = { inputUsd: 1000, outputUsd: 2000, cacheReadUsd: null, cacheWriteUsd: null }
  prices.savePersonPrice(MODEL.providerId, { model: MODEL.model, ...price }, 'now')
  const errors: unknown[] = []
  const asker = createAsker({
    ...{ db, provider: () => provider, priceCall: createPriceCall(db), frozen: () => null },
    clock: { now: () => clock.now, sleep: timer.sleep },
    windowOf: ({ providerId, model }) => prices.windowOf(providerId, model),
    onError: (error) => errors.push(error),
    ...more,
  })
  askers.push(asker)
  return {
    ...{ ...base, asker, provider, timer, errors },
    ask: (id, prompt = 'How many?', signal = new AbortController().signal, version = 1) =>
      asker.ask(id, { version, prompt }, signal),
    async asking(limits = {}) {
      const { id } = await apps.create(base.put('costs.html', '<p>Costs</p>'))
      const all = { tokensPerDay: 100_000, moneyPerDay: null, ...limits }
      await apps.change(id, { asksModel: true, limits: all })
      return id
    },
    rows: () => db.sqlite.prepare('SELECT * FROM app_calls ORDER BY rowid').all(),
  }
}

/** Lets everything that can go on go on. */
export const settled = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve))
}
