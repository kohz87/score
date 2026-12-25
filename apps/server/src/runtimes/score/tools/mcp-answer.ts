import { isObject } from '../../../net/mcp-json.ts'
import { jsonWithoutKeys } from '../../../redact-keys.ts'

// The answer of a connector's tool as text for the model.

const NOT_SHOWN = "[something Score can't show]"
const MAX_PARTS = 1000

/** The size of something in base64, for a person. */
const sizeOf = (base64: unknown): string =>
  typeof base64 === 'string' ? `${Math.ceil((base64.length * 3) / 4 / 1024)} KB` : 'unknown size'

/** One part of an answer as text. Nothing it points to is opened. */
function partText(part: unknown): string {
  if (!isObject(part)) return NOT_SHOWN
  const { type, text, data, name, uri, resource } = part
  if (type === 'text' && typeof text === 'string') return text
  if (type === 'image') return `[image, ${sizeOf(data)}, not shown]`
  if (type === 'audio') return `[audio, ${sizeOf(data)}, not shown]`
  if (type === 'resource_link' && typeof uri === 'string')
    return typeof name === 'string' ? `${name}: ${uri}` : uri
  if (type === 'resource' && isObject(resource))
    return typeof resource['text'] === 'string'
      ? resource['text']
      : `[file, ${sizeOf(resource['blob'])}, not shown]`
  return NOT_SHOWN
}

function written(value: unknown): string {
  try {
    return jsonWithoutKeys(value)
  } catch {
    // Too many levels to walk.
    return NOT_SHOWN
  }
}

/** Null: this isn't the answer to a call. */
export function answerText(result: unknown): { text: string; isError: boolean } | null {
  if (!isObject(result)) return null
  const { content, structuredContent, isError } = result
  if (!Array.isArray(content) && structuredContent === undefined) return null
  const given: unknown[] = Array.isArray(content) ? content : []
  const parts = given.slice(0, MAX_PARTS).map(partText)
  if (given.length > MAX_PARTS) parts.push(`[${given.length - MAX_PARTS} more parts, not shown]`)
  if (!parts.length && structuredContent !== undefined) parts.push(written(structuredContent))
  return { text: parts.join('\n') || '[no text]', isError: isError === true }
}
