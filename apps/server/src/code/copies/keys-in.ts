import { redactKeys } from '../../redact-keys.ts'

// A coding program's own files can hold keys: a server's token in `.mcp.json`, one in the settings. Such a file never goes along
// with a goal (decision 241); the person is told its name instead.

const SECRET_NAME = /key|token|secret|pass|auth|credential|cookie/i
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null
/** Written out, and not the name of a variable that holds it. */
const isWritten = (value: unknown) =>
  typeof value === 'string' &&
  value.trim() !== '' &&
  !/^(?:\w+ )?\$\{?\w+(?::-)?\}?$/.test(value.trim())

function inJson(value: unknown): boolean {
  if (!isObject(value)) return false
  if (Array.isArray(value))
    return value.some(
      (one, n) =>
        inJson(one) ||
        // `--api-key abc` and `--api-key=abc`
        (typeof one === 'string' &&
          one.startsWith('-') &&
          SECRET_NAME.test(one.split('=')[0]!) &&
          (one.includes('=')
            ? isWritten(one.slice(one.indexOf('=') + 1))
            : isWritten(value[n + 1]))),
    )
  return Object.entries(value).some(([name, one]) => {
    // What a server is given is nearly always a key when it isn't a variable, whatever it is called.
    if (name === 'headers' && isObject(one)) return Object.values(one).some(isWritten)
    if (typeof one === 'string')
      return (
        (SECRET_NAME.test(name) && isWritten(one)) ||
        (name === 'url' &&
          /^\w+:\/\/[^/]*@|[?&][^=]*(?:key|token|secret|auth)[^=]*=[^$]/i.test(one))
      )
    return inJson(one)
  })
}

/** In doubt true: a file that can't be read as what it is called isn't looked into any further. */
export function hasKeys(name: string, text: string): boolean {
  if (redactKeys(text) !== text) return true
  if (!name.endsWith('.json')) return false
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return true
  }
  if (!name.endsWith('.mcp.json') || !isObject(value)) return inJson(value)
  const servers = Object.values(isObject(value['mcpServers']) ? value['mcpServers'] : value)
  const given = servers.flatMap((one) =>
    isObject(one) && isObject(one['env']) ? Object.values(one['env']) : [],
  )
  return given.some(isWritten) || inJson(value)
}
