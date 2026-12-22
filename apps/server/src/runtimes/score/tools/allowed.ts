import type { CheckedCall, Place } from './types.ts'

// The only door to a tool. `gate.ts` alone may import `allow` (scripts/tool-gate-static.test.mjs), and one permission runs
// one tool.

declare const permission: unique symbol

export interface Allowed {
  /** Not exported and never there at run time: it keeps an object literal from compiling as a permission. */
  readonly [permission]: true
  readonly call: CheckedCall
  readonly place: Place
  readonly digest: string
  readonly requestId: string
}
export type AllowedFacts = Pick<Allowed, 'call' | 'place' | 'digest' | 'requestId'>

const unused = new WeakSet<object>()

/** Freezes plain data to the bottom. Anything else (a map, a date) could still change, so it is refused. */
function freezePlain(value: unknown, seen = new Set<object>()): void {
  if (typeof value !== 'object' || value === null || seen.has(value)) return
  const prototype: unknown = Object.getPrototypeOf(value)
  if (!Array.isArray(value) && prototype !== Object.prototype)
    throw new TypeError('A tool call may hold plain data only')
  seen.add(value)
  for (const item of Object.values(value)) freezePlain(item, seen)
  Object.freeze(value)
}

/** Makes a permission for a copy of the call: what runs is the copy, never the caller's object. */
export function allow({ call, place, digest, requestId }: AllowedFacts): Allowed {
  const copy = structuredClone({ call, place, digest, requestId })
  freezePlain(copy)
  unused.add(copy)
  return copy as Allowed
}

/** Uses the permission up and gives the call to run. The first line of every runner. */
export function take(allowed: Allowed): CheckedCall {
  if (!unused.delete(allowed)) throw new Error('This tool call has no unused permission')
  return allowed.call
}
