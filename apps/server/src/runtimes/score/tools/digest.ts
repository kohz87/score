import { createHash } from 'node:crypto'
import type { CheckedCall, Place } from './types.ts'

// One text for one call, and its hash. What this can't write exactly it refuses: a digest never covers less than the call.

const MAX_DEPTH = 100

const refuse = (what: string): never => {
  throw new TypeError(`A tool call can't hold ${what}`)
}

function writeText(value: string): string {
  // Bytes can't hold half a pair: it would become another character on the way to the tool.
  if (!value.isWellFormed()) refuse('half a character')
  return JSON.stringify(value)
}

/** A property that is really there: no accessor, nothing hidden from `Object.keys`. */
function plainValue(holder: object, key: string | number): unknown {
  const property = Object.getOwnPropertyDescriptor(holder, key)
  if (!property?.enumerable || !('value' in property)) return refuse('a hole or a computed field')
  return property.value
}

function write(value: unknown, depth: number): string {
  if (depth > MAX_DEPTH) refuse('so many levels')
  if (value === null || typeof value === 'boolean') return String(value)
  if (typeof value === 'string') return writeText(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) refuse('a number that is not finite')
    // JSON.stringify writes both zeros as `0`.
    return Object.is(value, -0) ? '-0' : JSON.stringify(value)
  }
  if (typeof value !== 'object') return refuse('anything but plain data')
  const keys = Reflect.ownKeys(value)
  if (Array.isArray(value)) {
    // The items and `length`, nothing else.
    if (Object.getPrototypeOf(value) !== Array.prototype || keys.length !== value.length + 1)
      refuse('anything but plain data')
    const items: string[] = []
    for (let i = 0; i < value.length; i += 1) items.push(write(plainValue(value, i), depth + 1))
    return `[${items.join(',')}]`
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) refuse('anything but plain data')
  const names = keys.map((key) => (typeof key === 'string' ? key : refuse('a symbol')))
  const fields = names.sort().map((name) => {
    // An assignment of this name changes the prototype, so a copy could lose it.
    if (name === '__proto__') refuse('a field with this name')
    return `${writeText(name)}:${write(plainValue(value, name), depth + 1)}`
  })
  return `{${fields.join(',')}}`
}

/** JSON with the keys sorted by code unit. Throws for anything but null, booleans, finite numbers, text, arrays and plain objects. */
export function canonicalJson(value: unknown): string {
  return write(value, 0)
}

export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/** The three fields of a place, whatever else the object holds. A missing one throws in `canonicalJson`. */
export const placeFields = ({ sandbox, network, folder }: Place) => ({ sandbox, network, folder })

/** What a permission is for: the whole call and where it runs. The first line leaves room for another format later. */
export function callDigest(call: CheckedCall, place: Place): string {
  return sha256(`score-tool:v1\n${canonicalJson({ call, place: placeFields(place) })}`)
}

/** Where a call runs that an agent asked for at `place`: a call for a screen at the desk it is for, everything else there. */
export const placeOfCall = (call: CheckedCall, place: Place): Place =>
  call.tool === 'browser'
    ? { ...placeFields(place), sandbox: call.desk === 'own' ? 'desk' : 'shared-desk' }
    : call.tool === 'desktop'
      ? { ...placeFields(place), sandbox: 'desk' }
      : placeFields(place)
