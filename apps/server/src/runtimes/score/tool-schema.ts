import type { JSONSchema7 } from 'json-schema'
import { isObject } from '../../net/mcp-client.ts'

// What a model sees of the schema of an outside server's tool. Nobody read that text, so only the words that say what a call
// looks like stay: a keyword that isn't named here is left out. Names and values stay, on one line and not long; of the
// server's prose only a short description of each parameter does, marked as the server's.

const NAME_MAX = 128
const VALUE_MAX = 200
/** With the words that say whose text it is. */
const PARAMETER_MAX = 200

type Json = Record<string, unknown>

/** Without line breaks and the invisible marks that turn text around or hide it. */
const visible = (text: string) => text.toWellFormed().replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
/** The same for prose. */
export const plain = (text: string) => visible(text).replace(/ {2,}/g, ' ').trim()
/** A cut can leave half a character behind. */
const cut = (text: string, max: number) => text.slice(0, max).replace(/[\ud800-\udbff]$/, '')
const nameOf = (name: string) => cut(visible(name), NAME_MAX)

const TYPES = ['array', 'boolean', 'integer', 'null', 'number', 'object', 'string']
/** Numbers and switches: no text fits into them. */
const LIMITS = new Set([
  ...['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf'],
  ...['minLength', 'maxLength', 'minItems', 'maxItems', 'uniqueItems', 'minContains'],
  ...['maxContains', 'minProperties', 'maxProperties', 'nullable', 'readOnly', 'writeOnly'],
])

function valueOf(value: unknown): unknown {
  if (typeof value === 'string') return cut(visible(value), VALUE_MAX)
  if (Array.isArray(value)) return value.map(valueOf)
  return isObject(value) ? named(value, nameOf, valueOf) : value
}

/** Two names that look the same now: the first one stays. */
function named(
  from: Json,
  key: (name: string) => string | null,
  item: (value: unknown) => unknown,
) {
  const made = new Map<string, unknown>()
  for (const [name, value] of Object.entries(from)) {
    const shown = key(name)
    if (shown !== null && !made.has(shown)) made.set(shown, item(value))
  }
  return Object.fromEntries(made)
}

const unique = (values: readonly unknown[]): unknown[] => [
  ...new Map(values.map((value) => [JSON.stringify(value), value])).values(),
]
const namesOf = (value: readonly unknown[]) =>
  unique(value.filter((name) => typeof name === 'string').map(nameOf))

/** An expression can't be cut or changed, so it stays whole or goes. */
const isPattern = (text: unknown): text is string =>
  typeof text === 'string' && text.length <= VALUE_MAX && visible(text) === text

/** `#/$defs/a~1b` in its parts, spelled as the names they point at are now. Null: it leads somewhere else. */
function pointerOf(ref: string): string[] | null {
  if (ref !== '#' && !ref.startsWith('#/')) return null
  try {
    return decodeURIComponent(ref)
      .split('/')
      .slice(1)
      .map((part) => nameOf(part.replaceAll('~1', '/').replaceAll('~0', '~')))
  } catch {
    return null
  }
}
const written = (pointer: readonly string[]) =>
  ['#', ...pointer.map((part) => part.replaceAll('~', '~0').replaceAll('/', '~1'))]
    .map((part, index) => (index ? encodeURI(part).replaceAll('#', '%23') : part))
    .join('/')

function leadsToSchema(root: unknown, pointer: readonly string[]): boolean {
  let at = root
  for (const part of pointer) {
    if (typeof at !== 'object' || at === null || !Object.hasOwn(at, part)) return false
    at = (at as Json)[part]
  }
  return typeof at === 'boolean' || isObject(at)
}

export function foreignSchema(schema: object): JSONSchema7 {
  const references: { holder: Json; pointer: string[] }[] = []

  const inner = (value: unknown): unknown =>
    typeof value === 'boolean' ? value : isObject(value) ? clean(value) : {}

  const parameter = (value: unknown): unknown => {
    const made = inner(value)
    const said = isObject(value) ? value['description'] : undefined
    const text = typeof said === 'string' ? plain(said) : ''
    return isObject(made) && text
      ? { ...made, description: cut(`From the server: ${text}`, PARAMETER_MAX).trim() }
      : made
  }

  /** What stays of one keyword; undefined: nothing. */
  const kept = (word: string, value: unknown): unknown => {
    if (LIMITS.has(word))
      return typeof value === 'number' || typeof value === 'boolean' ? value : undefined
    switch (word) {
      case 'type': {
        if (!Array.isArray(value)) return TYPES.includes(value as string) ? value : undefined
        const types = unique(value.filter((type) => TYPES.includes(type as string)))
        return types.length ? types : undefined
      }
      case 'format':
        return typeof value === 'string' && /^[a-z0-9-]{1,40}$/i.test(value) ? value : undefined
      case 'pattern':
        return isPattern(value) ? value : undefined
      case 'const':
        return valueOf(value)
      case 'enum':
        return Array.isArray(value) && value.length ? unique(value.map(valueOf)) : undefined
      case 'required':
        return Array.isArray(value) ? namesOf(value) : undefined
      case 'properties':
        return isObject(value) ? named(value, nameOf, parameter) : undefined
      case '$defs':
      case 'definitions':
      case 'dependentSchemas':
        return isObject(value) ? named(value, nameOf, inner) : undefined
      case 'dependencies':
      case 'dependentRequired':
        return isObject(value)
          ? named(value, nameOf, (item) => (Array.isArray(item) ? namesOf(item) : inner(item)))
          : undefined
      case 'patternProperties':
        return isObject(value)
          ? named(value, (name) => (isPattern(name) ? name : null), inner)
          : undefined
      case 'allOf':
      case 'anyOf':
      case 'oneOf':
      case 'prefixItems':
        return Array.isArray(value) && value.length ? value.map(inner) : undefined
      case 'items':
        return Array.isArray(value) ? value.map(inner) : inner(value)
      case 'additionalItems':
      case 'additionalProperties':
      case 'contains':
      case 'else':
      case 'if':
      case 'not':
      case 'propertyNames':
      case 'then':
      case 'unevaluatedItems':
      case 'unevaluatedProperties':
        return inner(value)
      default:
        return undefined
    }
  }

  const clean = (from: Json): Json => {
    const made: Json = {}
    for (const [word, value] of Object.entries(from)) {
      const pointer = word === '$ref' && typeof value === 'string' ? pointerOf(value) : null
      const stays = pointer ? written(pointer) : kept(word, value)
      if (stays === undefined) continue
      made[word] = stays
      if (pointer) references.push({ holder: made, pointer })
    }
    return made
  }

  const root = clean(schema as Json)
  // A vendor refuses the whole request over a reference that leads nowhere.
  for (const { holder, pointer } of references)
    if (!leadsToSchema(root, pointer)) delete holder['$ref']
  return root
}
