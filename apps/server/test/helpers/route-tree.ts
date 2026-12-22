export interface Route {
  method: string
  path: string
}

/** Rebuilds "METHOD full-path" pairs from Fastify's printRoutes tree (4 characters of prefix per level). */
export function parseRouteTree(text: string): Route[] {
  const stack: string[] = []
  const routes: Route[] = []
  for (const line of text.split('\n')) {
    const match = /^((?:│ {3}| {4})*)(?:├── |└── )(\S+) \(([A-Z, ]+)\)\s*$/.exec(line)
    if (!match) continue
    const depth = match[1]!.length / 4
    stack.length = depth
    stack[depth] = match[2]!
    const path = stack.join('')
    for (const method of match[3]!.split(', ')) routes.push({ method, path })
  }
  return routes
}
