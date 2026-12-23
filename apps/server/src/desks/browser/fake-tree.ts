import type { MadeUpNode, FakePage } from './fake-pages.ts'

// What the made-up browser says about its page: where each node lies, the tree for reading, and its frames.

export const TARGET = 'T1'
export const FIELD = /^(textbox|searchbox|spinbutton)$/

export interface Placed {
  node: MadeUpNode
  id: number
  parent: Placed | null
  frameId: string
}
interface Now {
  visit(): { url: string; page: FakePage }
  newId(): number
  focus(): MadeUpNode | null
  loader(): number
}

export function createFakeTree({ visit, newId, focus, loader }: Now) {
  const ids = new WeakMap<MadeUpNode, number>()
  const idOf = (node: MadeUpNode) => {
    if (!ids.has(node)) ids.set(node, newId())
    return ids.get(node)!
  }

  /** Every node with its place, in the order it is painted. */
  function placed(): Placed[] {
    const all: Placed[] = []
    let top = 10
    const add = (node: MadeUpNode, parent: Placed | null, frameId: string) => {
      if (!node.box && node.role !== 'StaticText') node.box = [10, top, 200, 30]
      if (node.box) top = Math.max(top, node.box[1] + 40)
      const one = { node, id: idOf(node), parent, frameId }
      all.push(one)
      for (const child of node.children ?? []) add(child, one, frameId)
      if (!node.frame?.ownProcess)
        for (const child of node.frame?.children ?? []) add(child, one, `F${one.id}`)
    }
    for (const node of visit().page.children) add(node, null, TARGET)
    return all
  }
  const byId = (id: unknown) => placed().find((one) => one.id === id)
  const under = (x: number, y: number) =>
    placed().findLast(({ node: { box } }) => {
      if (!box) return false
      return x >= box[0] && y >= box[1] && x < box[0] + box[2] && y < box[1] + box[3]
    })

  const property = (name: string, value: unknown) => ({ name, value: { type: 'any', value } })
  function axOf({ node, id, frameId }: Placed) {
    const secret = node.attributes?.['type'] === 'password'
    const value = secret ? '•'.repeat(node.value?.length ?? 0) : node.value
    const inside = FIELD.test(node.role) && value !== undefined ? [`${id}v`] : []
    const own = (node.children ?? []).map((child) => String(idOf(child)))
    return {
      nodeId: String(id),
      ignored: node.role === 'ignored',
      role: { type: 'role', value: node.role },
      name: { type: 'computedString', value: node.name ?? '' },
      ...(value === undefined ? {} : { value: { type: 'string', value } }),
      properties: [
        ...(focus() === node ? [property('focused', true)] : []),
        ...(FIELD.test(node.role) ? [property('editable', 'plaintext')] : []),
      ],
      childIds: [...own, ...inside],
      backendDOMNodeId: id,
      frameId,
    }
  }
  function tree(frameId: string) {
    if (frameId === TARGET && visit().page.tree) return visit().page.tree!
    const all = placed().filter((one) => one.frameId === frameId)
    const top = all.filter((one) => one.parent?.frameId !== frameId)
    const root = {
      nodeId: `root-${frameId}`,
      ignored: false,
      role: { type: 'role', value: 'RootWebArea' },
      name: { type: 'computedString', value: visit().page.title },
      properties: focus() === null && frameId === TARGET ? [property('focused', true)] : [],
      childIds: top.map((one) => String(one.id)),
      frameId,
    }
    const values = all.flatMap((one) => {
      const { value } = axOf(one)
      if (!value || !FIELD.test(one.node.role)) return []
      const name = { value: value.value }
      return [{ nodeId: `${one.id}v`, ignored: false, role: { value: 'StaticText' }, name }]
    })
    return [root, ...all.map(axOf), ...values]
  }

  function frameTree() {
    const origin = (url: string) => URL.parse(url)?.origin ?? '://'
    const frame = (id: string, url: string, loaderId: string) => ({
      frame: { id, loaderId, url, securityOrigin: origin(url), mimeType: 'text/html' },
    })
    const inside = placed().filter(({ node }) => node.frame && !node.frame.ownProcess)
    return {
      ...frame(TARGET, visit().url, `L${loader()}`),
      childFrames: inside.map(({ node, id }) =>
        frame(`F${id}`, node.frame!.url, `L${loader()}-${id}`),
      ),
    }
  }

  return { placed, byId, under, axOf, tree, frameTree }
}
