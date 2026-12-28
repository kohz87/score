import { existsSync, readFileSync } from 'node:fs'

/**
 * No end by the clock (long work). A word of its own and never a big number: Infinity becomes null in the spec file, which
 * compares as "already over", and a timer set to it fires at once (LW2-b).
 */
export const NO_DEADLINE = 'none'

/** The one place that compares a deadline with the time. Anything but a time or `none` is refused, never read as either. */
export function isPast(deadline, now) {
  if (deadline === NO_DEADLINE) return false
  if (!Number.isFinite(deadline)) throw new Error('bad deadline')
  return now >= deadline
}

const REQUIRED = [
  'launch',
  'generation',
  'token',
  'socket',
  'receiptDir',
  'command',
  'graceMs',
  'deadline',
]

export function loadSpec(path) {
  const spec = JSON.parse(readFileSync(path, 'utf8'))
  for (const key of REQUIRED) if (spec[key] === undefined) throw new Error(`spec: missing ${key}`)
  const c = spec.command
  if (typeof c?.file !== 'string' || !c.file.startsWith('/') || !Array.isArray(c.args))
    throw new Error('spec: bad command')
  if (!Number.isFinite(spec.graceMs) || spec.graceMs < 0) throw new Error('spec: bad graceMs')
  isPast(spec.deadline, 0)
  if (spec.long !== undefined && spec.long !== true) throw new Error('spec: bad long')
  if (!existsSync(spec.receiptDir)) throw new Error('spec: receipt directory missing')
  return spec
}
