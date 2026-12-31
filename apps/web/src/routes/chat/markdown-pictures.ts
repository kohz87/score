import { fenceReader } from '@score/contract'
import { pictureUrl } from '../team/workspace-queries.ts'
import type { WorkspaceLinkContext } from './Markdown.tsx'
import { isWorkspaceHref, parseWorkspaceLink } from './workspace-link.ts'

// The pictures that a reply names (decision 273): which address Score is asked for, and the ways of writing one that Markdown doesn't know.

/** Whose reply it is, and where that agent worked when it wrote it (`WorkFolderSchema`). */
export type PicturePlace = { agentId: string; folder?: string | undefined }

const ELSEWHERE = 'Score shows only pictures from the agent’s folder, nothing from other addresses.'

function decoded(written: string): string {
  // `shot#1.png` is a name; what stands behind a whole name isn't.
  const name = /^(.+\.(?:png|jpe?g|gif|webp))[?#]/i.exec(written)?.[1] ?? written
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

/**
 * Score's own address of a picture as it was written, or why there is none (null: nobody knows whose it is). Never another host, and
 * never the written address itself: whether the file may be shown is the server's to say.
 */
export function pictureAt(
  written: string | undefined,
  workspace: Pick<WorkspaceLinkContext, 'agentId' | 'agentIds' | 'folder'> | undefined,
  place: PicturePlace | undefined,
): { src: string } | { why: string | null } {
  if (!written) return { why: null }
  if (isWorkspaceHref(written)) {
    const own = workspace?.agentId ?? null
    const target = parseWorkspaceLink(written, own, workspace?.agentIds ?? [])
    if (!target) return { why: null }
    const folder = target.agentId === own ? workspace?.folder : undefined
    return { src: pictureUrl(target.agentId, target.path, folder) }
  }
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(written)) return { why: ELSEWHERE }
  return place ? { src: pictureUrl(place.agentId, decoded(written), place.folder) } : { why: null }
}

type Node = {
  type: string
  value?: string
  url?: string
  alt?: string
  children?: Node[]
  position?: { start: { offset?: number }; end: { offset?: number } }
}

const SPACED =
  /!\[([^\]\n]{0,300})\]\([ \t]*([^\n<>]{1,300}?\.(?:png|jpe?g|gif|webp))(?:[ \t]+"[^"\n]{0,300}")?[ \t]*\)/gi

/** `![words](my shot.png)`: Markdown wants the name in <…>, and models don't write it so. Never in code, which has no text nodes. */
export function remarkSpacedPictures() {
  return (tree: Node, file: { value: unknown }) => {
    const walk = (node: Node) => {
      node.children = node.children?.flatMap((child) => {
        walk(child)
        const { type, value, position } = child
        if (type !== 'text' || !value?.includes('![')) return [child]
        const from = position?.start.offset
        const written =
          from === undefined ? '' : String(file.value).slice(from, position?.end.offset)
        // Somebody wants to show how it is written.
        if (/\\!|!\\\[/.test(written)) return [child]
        const parts: Node[] = []
        let at = 0
        for (const { 0: all, 1: alt, 2: url, index } of value.matchAll(SPACED)) {
          if (index > at) parts.push({ type: 'text', value: value.slice(at, index) })
          parts.push({ type: 'image', alt: alt!, url: url! })
          at = index + all.length
        }
        if (at === 0) return [child]
        if (at < value.length) parts.push({ type: 'text', value: value.slice(at) })
        return parts
      })
    }
    walk(tree)
  }
}

/** Where the picture that opens at `from` ends; -1 while it is still being written. */
function endOf(line: string, from: number): number {
  const words = line.indexOf(']', from + 2)
  if (words < 0) return -1
  if (words === line.length - 1) return -1
  if (line[words + 1] !== '(') return words
  if (line[words + 2] === '<') {
    const close = line.indexOf('>', words)
    return close < 0 ? -1 : line.indexOf(')', close)
  }
  let deep = 0
  for (let i = words + 1; i < line.length; i++) {
    if (line[i] === '(') deep++
    if (line[i] === ')' && --deep === 0) return i
  }
  return -1
}

/** What follows the picture of a link whose address isn't whole yet. */
const HALF_LINK = /^(?:\](?:\([^)]*)?)?$/

/** The text of a reply that is still being written, without a picture that is only half there: it comes once it is whole. */
export function withoutHalfPicture(text: string): string {
  const start = text.lastIndexOf('\n') + 1
  const line = text.slice(start)
  if (/^[ \t]*!$/.test(line)) return text.slice(0, start)
  const mark = line.lastIndexOf('![')
  // The picture of a link goes with the link's bracket.
  const from = line[mark - 1] === '[' && line[mark - 2] !== '\\' ? mark - 1 : mark
  if (mark < 0) return text
  const end = endOf(line, mark)
  const isWhole = end >= 0 && (from === mark || !HALF_LINK.test(line.slice(end + 1)))
  if (isWhole) return text
  // In code it is what the agent shows.
  if ((line.slice(0, from).split('`').length - 1) % 2 === 1) return text
  const { read } = fenceReader()
  const isCode = text
    .split('\n')
    .map((one) => read(one.replace(/\r$/, '')))
    .at(-1)
  return isCode ? text : text.slice(0, start + from)
}
