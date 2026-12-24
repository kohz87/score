// Fake mode is the real server with a made-up model and made-up records (RT.R7-8, R7-8b in docs/invariants/v2-runtime.md):
// apps/server/src/fake/ has no runner, no gate and no table of its own, opens nothing, and knows nothing of Hermes.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { references, sources } from './engine-boundary.mjs'

const posix = (path) => path.split(sep).join('/')

/** What fake/ may take from the engines: the made-up model, and names and types to write its answers with. */
export const FROM_RUNTIMES = [
  'runtimes/score/fake-app-pages.ts',
  'runtimes/score/fake-provider.ts',
  'runtimes/score/fake-tools.ts',
  'runtimes/score/tools/names.ts',
  'runtimes/score/tools/sandbox.ts',
  'runtimes/score/types.ts',
]
/** Only their types: with the values one could build a runner. */
const TYPES_ONLY = ['runtimes/score/tools/sandbox.ts', 'runtimes/score/types.ts']
const OUTSIDE =
  /^(node:)?(child_process|net|tls|http|https|http2|dgram|dns|dns\/promises|worker_threads|sqlite)$/
/** The start of the server joins fake mode, and the made-up Hermes has the same people until task 12 removes it. */
const MAY_USE_FAKE = /^(start-server[\w-]*\.ts$|hermes\/fake\/)/

export function checkFakeBoundary(root = process.cwd()) {
  const src = join(root, 'apps/server/src')
  const fake = join(src, 'fake')
  if (!existsSync(fake)) return []
  const errors = []
  for (const path of sources(src)) {
    const rel = posix(relative(src, path))
    const own = rel.startsWith('fake/')
    const text = readFileSync(path, 'utf8')
    if (!own && !text.includes('fake/')) continue
    const { found, unreadable } = references(path)
    if (own) {
      for (const what of unreadable) errors.push(`${rel} uses ${what}: the check cannot follow it.`)
      if (/\b(CREATE|ALTER|DROP)\s+(TEMP\s+|VIRTUAL\s+)*TABLE\b/i.test(text))
        errors.push(`${rel} makes a table: fake mode uses the tables of Score.`)
    }
    for (const { spec, typeOnly } of found) {
      const target = spec.startsWith('.')
        ? posix(relative(src, resolve(dirname(path), spec)))
        : null
      if (!own) {
        if (target?.startsWith('fake/') && !MAY_USE_FAKE.test(rel))
          errors.push(`${rel} imports ${spec}: only the start of the server may use fake/.`)
        continue
      }
      if (target === null) {
        if (OUTSIDE.test(spec) && !typeOnly)
          errors.push(`${rel} imports ${spec}: fake/ opens nothing.`)
      } else if (target.startsWith('hermes/')) {
        errors.push(`${rel} imports ${spec}: fake/ must not use hermes/.`)
      } else if (/^(runtimes|desks)\//.test(target)) {
        if (!FROM_RUNTIMES.includes(target))
          errors.push(`${rel} imports ${spec}: fake/ has no runner and no gate of its own.`)
        else if (TYPES_ONLY.includes(target) && !typeOnly)
          errors.push(`${rel} takes a value from ${spec}: only its types.`)
      }
    }
  }
  return errors
}
