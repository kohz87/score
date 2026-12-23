import fs from 'node:fs'
import { KEY_REMOVED } from '../../domain/hermes-copy/plan-items.ts'
import { HttpError } from '../../errors.ts'
import { valueWithoutKeys } from '../../redact-keys.ts'

// What every part of the copy from Hermes is read through (RT.R7-2): how much and how long, no links, whole texts, no keys.

/** Of one agent, over the parts that are read at the same time. */
export const COPY_LIMITS = { ms: 10_000, bytes: 20 * 1024 * 1024 } as const

export const refused = (sentence: string) => new HttpError(502, 'hermes_unavailable', sentence)

export class ReadBudget {
  private left: number
  private readonly end: number
  constructor(private readonly limits: { ms: number; bytes: number }) {
    this.left = limits.bytes
    this.end = performance.now() + limits.ms
  }
  /** Between two reads: nothing here can stop one that has begun. */
  check(): void {
    if (performance.now() > this.end) throw this.late()
  }
  spend(bytes: number): void {
    this.check()
    this.left -= bytes
    if (this.left < 0)
      throw refused(`This agent has more than ${this.limits.bytes / 1024 / 1024} MB to read.`)
  }
  async within<T>(work: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(this.late()), Math.max(0, this.end - performance.now()))
    })
    try {
      const value = await Promise.race([work, late])
      this.check()
      return value
    } finally {
      clearTimeout(timer)
    }
  }
  private late(): HttpError {
    return refused(`Reading took longer than ${this.limits.ms / 1000} seconds.`)
  }
}

/** False when there is none. A link, or something else in its place, is an error: what is behind it isn't the agent's. */
export function hasFolder(path: string, name: string): boolean {
  let stat: fs.Stats
  try {
    stat = fs.lstatSync(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
  if (!stat.isDirectory()) throw refused(`Its folder “${name}” is a link or no folder.`)
  return true
}

/** Null for bytes that are no text. The sign for a broken character counts as one: Score's skills refuse it too. */
export function textOf(bytes: Buffer): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    return /[\0\uFFFD]/.test(text) ? null : text
  } catch {
    return null
  }
}

/** Every text in the data without its keys. */
export const clean = <T>(value: T): T => valueWithoutKeys(value) as T
export const holdsKey = (value: unknown): boolean =>
  JSON.stringify(clean(value)) !== JSON.stringify(value)
export { KEY_REMOVED }

/** For a job or a task: its `left` says when a key was taken out of it. */
export const cleanItem = <T extends { left: string[] }>(item: T): T =>
  clean(holdsKey(item) ? { ...item, left: [...item.left, KEY_REMOVED] } : item)

type CopiedSkill = {
  files: { path: string; text: string }[]
  left: { path: string; why: string }[]
}
/** For a skill: the file is named in `left` and still among the files, without the key. */
export const cleanSkill = <T extends CopiedSkill>(skill: T): T =>
  clean({
    ...skill,
    left: [
      ...skill.left,
      ...skill.files.filter(holdsKey).map(({ path }) => ({ path, why: KEY_REMOVED })),
    ],
  })

/** Whether a field of a row says anything: what is empty or off can't be lost. */
export const isSet = (value: unknown): boolean =>
  !(
    value === null ||
    value === undefined ||
    value === false ||
    value === 0 ||
    (typeof value === 'string' && ['', '[]', '{}'].includes(value.trim())) ||
    (typeof value === 'object' && Object.keys(value).length === 0)
  )
