import { createHash } from 'node:crypto'
import { z } from 'zod'
import { hostKeyOf } from '../../runtimes/score/tools/host-key.ts'
import { promptLine } from '../../visible-text.ts'
import { pageLine } from './page-text.ts'
import { FrameTreeSchema } from './protocol.ts'
import type { FrameTree } from './protocol.ts'
import type { Element } from './types.ts'

// A page as text and elements, from the browser's accessibility tree. The page decides what is in that tree and how large
// it is: the walk uses no recursion, visits each node once, and stops at its limits.

export const READ_LIMITS = { elements: 300, textBytes: 60 * 1024, visits: 20_000, frames: 20 }

const Said = z.object({ value: z.unknown().optional() }).optional().catch(undefined)
const AxNodeSchema = z.object({
  nodeId: z.string().catch(''),
  ignored: z.boolean().catch(false),
  role: Said,
  name: Said,
  value: Said,
  properties: z
    .array(z.object({ name: z.string(), value: z.object({ value: z.unknown().optional() }) }))
    .catch([]),
  childIds: z.array(z.string()).catch([]),
  backendDOMNodeId: z.number().int().optional().catch(undefined),
})
export type AxNode = z.infer<typeof AxNodeSchema>

export function axNode(raw: unknown): AxNode | null {
  const node = AxNodeSchema.safeParse(raw)
  return node.success ? node.data : null
}

const said = (value: AxNode['name']): string =>
  typeof value?.value === 'string' || typeof value?.value === 'number' ? String(value.value) : ''
const property = (node: AxNode, name: string) =>
  node.properties.find((entry) => entry.name === name)?.value.value

export const roleOf = (node: AxNode): string => said(node.role)
export const valueOf = (node: AxNode): string => said(node.value)
export const isFocused = (node: AxNode): boolean => property(node, 'focused') === true
export const isPageRoot = (node: AxNode): boolean =>
  ['RootWebArea', 'WebArea'].includes(roleOf(node))

const FIELDS = new Set([
  'textbox',
  'searchbox',
  'spinbutton',
  'TextField',
  'Date',
  'DateTime',
  'InputTime',
])
const BUTTONS = new Set(['button', 'menuitem', 'tab', 'DisclosureTriangle'])
// prettier-ignore
const CHOICES = new Set([
  'checkbox', 'radio', 'switch', 'combobox', 'listbox', 'option', 'slider', 'menuitemcheckbox', 'menuitemradio', 'treeitem',
])

/** What a person can do with it. `field` until its attributes are read: see `isSecretField`. */
export function kindOf(node: AxNode): Exclude<Element['kind'], 'password'> | null {
  if (node.ignored || isPageRoot(node)) return null
  const role = roleOf(node)
  // Whatever role a page gives it: what can be typed into is a field.
  if (FIELDS.has(role) || property(node, 'editable')) return 'field'
  if (role === 'link') return 'link'
  if (BUTTONS.has(role)) return 'button'
  return CHOICES.has(role) ? 'choice' : null
}

const SECRET_WORD =
  /(^|[^a-z])(passwor[dt]|passwd|pwd|passcode|otp|totp|2fa|mfa|one-?time-?(code|password))([^a-z]|$)/i

/** A password or a one-time code, also while the page shows it as plain text. Without attributes: yes, to be safe. */
export function isSecretField(attributes: string[] | undefined): boolean {
  if (!attributes) return true
  for (let i = 0; i + 1 < attributes.length; i += 2) {
    const name = attributes[i]!.toLowerCase()
    const value = attributes[i + 1]!
    if (name === 'type' && value.trim().toLowerCase() === 'password') return true
    if (name === 'autocomplete' && /one-time-code|(current|new)-password/i.test(value)) return true
    if ((name === 'name' || name === 'id') && SECRET_WORD.test(value)) return true
  }
  return false
}

/** Role and whole name: a name changed beyond what the card shows, or by a hidden character, is another element. */
export const identityOf = (node: AxNode): string =>
  createHash('sha256')
    .update(JSON.stringify([roleOf(node), said(node.name)]))
    .digest('base64')

/** The element as the agent gets it, but for its number. `secret` is only asked for a field. */
export function describe(node: AxNode, secret: boolean): Omit<Element, 'ref'> | null {
  const kind = kindOf(node)
  if (!kind) return null
  const base = { role: pageLine(roleOf(node)), name: pageLine(said(node.name)) }
  if (kind === 'field' && secret)
    return { ...base, kind: 'password', filled: said(node.value) !== '' }
  const value = pageLine(said(node.value))
  return { ...base, kind, ...(value ? { value } : {}) }
}

export interface PageFrame {
  id: string
  loaderId: string
  /** `hostKeyOf`; a frame without an address of its own belongs to the page that wrote it. */
  site: string | null
}

/** The page's own frames; the first is the page itself. Frames of other sites in processes of their own aren't in it. */
export function framesOf(tree: FrameTree): PageFrame[] {
  const frames: PageFrame[] = []
  const waiting: unknown[] = [tree]
  for (let i = 0; i < waiting.length && frames.length < 1000; i++) {
    const read = FrameTreeSchema.safeParse(waiting[i])
    if (!read.success) continue
    const { id, loaderId, url, securityOrigin } = read.data.frame
    frames.push({ id, loaderId, site: hostKeyOf(url) ?? hostKeyOf(securityOrigin) })
    for (const child of read.data.childFrames ?? []) waiting.push(child)
  }
  return frames
}

export interface TreeReading {
  text: string
  found: AxNode[]
  more: boolean
}

/** Roles inside a line; every other one starts a line of its own. */
// prettier-ignore
const INLINE = new Set([
  'link', 'button', 'generic', 'none', 'strong', 'emphasis', 'code', 'mark', 'superscript', 'subscript', 'time', 'LabelText', '',
])

/** One frame's tree in the order of the page. */
export function readTree(
  raw: unknown[],
  limits: { elements: number; textBytes: number; visits: number },
): TreeReading {
  const byId = new Map<string, unknown>()
  for (const entry of raw) {
    const id = (entry as { nodeId?: unknown } | null)?.nodeId
    if (typeof id === 'string' && !byId.has(id)) byId.set(id, entry)
  }
  const found: AxNode[] = []
  const elements = new Set<number>()
  const lines: string[] = []
  let line = ''
  let bytes = 0
  let visits = 0
  let more = false
  let cutText = false

  const endLine = () => {
    const text = line.replace(/ +/g, ' ').trim()
    line = ''
    if (!text || more) return
    const room = limits.textBytes - bytes - 1
    const size = Buffer.byteLength(text)
    if (size > room) {
      more = true
      const kept = new TextDecoder().decode(Buffer.from(text).subarray(0, Math.max(0, room)), {
        stream: true,
      })
      if (kept) lines.push(kept)
      return
    }
    lines.push(text)
    bytes += size + 1
  }
  const write = (text: string) => {
    // A single huge text is cut before it is cleaned.
    const part = text.slice(0, limits.textBytes).toWellFormed()
    line += `${/^\s/.test(part) ? ' ' : ''}${promptLine(part)}${/\s$/.test(part) ? ' ' : ''}`
    if (part.length < text.length) cutText = true
    if (line.length > limits.textBytes) endLine()
  }

  const first = raw.find((entry) => {
    const node = axNode(entry)
    return node !== null && node.nodeId !== ''
  })
  const start = first ? axNode(first)!.nodeId : null
  // Ids of nodes still to visit, the next one last; the other two entries end a line or part two words.
  const stack: (string | { end: 'line' | 'word' })[] = start === null ? [] : [start]
  while (stack.length && !more) {
    const next = stack.pop()!
    if (typeof next !== 'string') {
      if (next.end === 'line') endLine()
      else line += ' '
      continue
    }
    const entry = byId.get(next)
    if (entry === undefined) continue
    byId.delete(next)
    if (++visits > limits.visits) {
      more = true
      break
    }
    const node = axNode(entry)
    if (!node) continue
    const role = node.ignored ? '' : roleOf(node)
    if (role === 'StaticText') {
      write(said(node.name))
      continue
    }
    const kind = kindOf(node)
    if (kind && node.backendDOMNodeId !== undefined && !elements.has(node.backendDOMNodeId)) {
      if (found.length >= limits.elements) {
        more = true
        break
      }
      elements.add(node.backendDOMNodeId)
      found.push(node)
    }
    // What stands in a field is its value, which may be a password: never part of the text.
    if (kind === 'field') continue
    if (role === 'image' || role === 'img') write(` ${pageLine(said(node.name))} `)
    const end = INLINE.has(role) ? 'word' : 'line'
    if (end === 'line') endLine()
    else line += ' '
    stack.push({ end })
    for (let i = node.childIds.length - 1; i >= 0; i--) stack.push(node.childIds[i]!)
  }
  const cutShort = more
  more = false
  endLine()
  return { text: lines.join('\n'), found, more: more || cutShort || cutText }
}
