type Node = {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: Node[]
  position?: { start: { offset?: number }; end: { offset?: number } }
}

const textIn = (node: Node): string =>
  node.type === 'text' ? (node.value ?? '') : (node.children ?? []).map(textIn).join('')
const count = (text: string) => text.split('\n').length

/** The block is the last thing of the text, and no fence closes it yet. */
function unfinished(node: Node, source: string): boolean {
  const { start, end } = node.position ?? {}
  if (start?.offset === undefined || end?.offset === undefined) return false
  if (source.slice(end.offset).trim() !== '') return false
  const written = source.slice(start.offset, end.offset)
  // What looks like a closing fence can be a line of the code: then the code has it too.
  const closed =
    /\n[\s>]*(?:`{3,}|~{3,})[ \t]*$/.test(written) && count(written) - count(textIn(node)) === 1
  return !closed
}

/** Numbers the code blocks of a text, and marks the one that is still being written (RT.U1-25). */
export function rehypeCode({ streaming }: { streaming: boolean }) {
  return (tree: Node, file: { value: unknown }) => {
    let n = 0
    const walk = (node: Node) => {
      if (node.tagName === 'pre')
        node.properties = {
          ...node.properties,
          dataBlock: String(++n),
          ...(streaming && unfinished(node, String(file.value)) ? { dataWriting: 'true' } : {}),
        }
      else node.children?.forEach(walk)
    }
    walk(tree)
  }
}
