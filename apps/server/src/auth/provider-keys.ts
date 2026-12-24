import type { ModelKeyProblem } from '@score/contract'
import { registerKnownSecret } from '../redact.ts'
import type { Sealer } from './sealing.ts'

// The keys of model providers (RT-runtime.md 5.1, 5.2). A key belongs to one provider at one address: a stored one is sealed
// for that pair, one from the environment counts only while its own `_ORIGIN` names the address. Whatever doesn't fit gives
// no key at all; nothing falls back to another one.

const PREFIX = 'SCORE_KEY_'
const ORIGIN = '_ORIGIN'
/** 16 to 512 visible ASCII characters. The redactor ignores anything shorter; a space can only be a slip. */
const KEY = /^[\x21-\x7e]{16,512}$/
/** The provider's address, pasted into the wrong field. No key holds this, and as a "secret" it would vanish from all text. */
const isAddress = (text: string) => text.includes('://')
/** What `seal` takes; whoever asks a person for a key asks this first. */
export const isKey = (text: string) => KEY.test(text) && !isAddress(text)
/** Before anything else is asked of it: a key with a slip in it is still a secret. */
const hide = (key: string) => {
  if (!isAddress(key)) registerKnownSecret(key)
}

/** Both parts are private, so that logging or serializing this shows nothing. */
export class EnvironmentKeys {
  readonly #found: ReadonlyMap<string, { key: string; origin: string | null }>
  constructor(found: ReadonlyMap<string, { key: string; origin: string | null }> = new Map()) {
    this.#found = found
  }
  of(id: string): { key: string; origin: string | null } | null {
    return this.#found.get(id.toUpperCase().replaceAll('-', '_')) ?? null
  }
}

/** Reads every `SCORE_KEY_*` name once and deletes it from `env`, so that no process started later gets it. */
export function takeEnvironmentKeys(env: NodeJS.ProcessEnv): EnvironmentKeys {
  const keys = new Map<string, string>()
  const origins = new Map<string, string>()
  for (const name of Object.keys(env)) {
    if (!name.startsWith(PREFIX)) continue
    const value = env[name]
    delete env[name]
    // Set to nothing is not set.
    if (!value) continue
    const id = name.slice(PREFIX.length)
    // No provider id ends in `-origin` (contract, migration 0115), so the two names can't be confused.
    if (id.endsWith(ORIGIN)) origins.set(id.slice(0, -ORIGIN.length), value)
    else {
      keys.set(id, value)
      hide(value)
    }
  }
  return new EnvironmentKeys(
    new Map([...keys].map(([id, key]) => [id, { key, origin: origins.get(id) ?? null }])),
  )
}

export interface ProviderKeyRow {
  id: string
  origin: string
  keySealed: string | null
}

export interface ProviderKeys {
  /** Throws for a web address and for a key of the wrong length or with other characters; the error doesn't repeat it. */
  seal(ref: { id: string; origin: string }, key: string): { sealed: string; last4: string }
  /** The whole key. Only the two factories, of providers and of search services, and the Telegram bot may ask (invariant R2-2a). */
  keyFor(row: ProviderKeyRow): string | null
  describe(row: ProviderKeyRow): {
    key: { source: 'stored' | 'environment'; last4: string } | null
    problem: ModelKeyProblem | null
  }
  hasEnvironmentKey(id: string): boolean
}

type Found =
  | { key: string; source: 'stored' | 'environment'; problem: null }
  | { key: null; problem: ModelKeyProblem | null }

export function providerKeys(deps: {
  sealer: () => Sealer
  environment: EnvironmentKeys
}): ProviderKeys {
  const contextOf = (ref: { id: string; origin: string }) =>
    `provider-key:v1:${ref.id}:${ref.origin}`
  let opened: Sealer | null = null
  // Opened when first needed and kept; a failure is not kept, so a repaired key file counts at once.
  const sealer = () => (opened ??= deps.sealer())
  const none = (problem: ModelKeyProblem | null): Found => ({ key: null, problem })

  function find(row: ProviderKeyRow): Found {
    const fromEnvironment = deps.environment.of(row.id)
    if (fromEnvironment) {
      if (fromEnvironment.origin === null) return none('env_no_origin')
      if (fromEnvironment.origin !== row.origin) return none('env_other_origin')
      if (!isKey(fromEnvironment.key)) return none('unreadable')
      return { key: fromEnvironment.key, source: 'environment', problem: null }
    }
    if (row.keySealed === null) return none(null)
    let key: string | null
    try {
      key = sealer().unseal(row.keySealed, contextOf(row))
    } catch {
      return none('unreadable')
    }
    if (key === null) return none('unreadable')
    hide(key)
    return isKey(key) ? { key, source: 'stored', problem: null } : none('unreadable')
  }

  return {
    seal(ref, key) {
      if (isAddress(key)) throw new Error('A key is not a web address')
      hide(key)
      if (!KEY.test(key)) throw new Error('A key has 16 to 512 visible ASCII characters')
      return { sealed: sealer().seal(key, contextOf(ref)), last4: key.slice(-4) }
    },
    keyFor: (row) => find(row).key,
    describe(row) {
      const found = find(row)
      return found.key === null
        ? { key: null, problem: found.problem }
        : { key: { source: found.source, last4: found.key.slice(-4) }, problem: null }
    },
    hasEnvironmentKey: (id) => deps.environment.of(id) !== null,
  }
}
