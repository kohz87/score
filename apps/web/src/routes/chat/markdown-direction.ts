type Node = {
  type: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: Node[]
}

const BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'th', 'td'])

/** Each paragraph, heading, list and cell takes its direction from its own words, so Arabic and Hebrew read from the right. */
export function rehypeDirection() {
  const walk = (node: Node) => {
    if (node.tagName && BLOCKS.has(node.tagName))
      node.properties = { ...node.properties, dir: 'auto' }
    node.children?.forEach(walk)
  }
  return walk
}
