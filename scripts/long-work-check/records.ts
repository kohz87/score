/** What stands at a place in something the program wrote; undefined where that isn't there. */
export function at(value: unknown, ...path: string[]): unknown {
  let here = value
  for (const name of path)
    here =
      typeof here === 'object' && here !== null
        ? (here as Readonly<Record<string, unknown>>)[name]
        : undefined
  return here
}
export const wordAt = (value: unknown, ...path: string[]): string | null => {
  const found = at(value, ...path)
  return typeof found === 'string' ? found : null
}
