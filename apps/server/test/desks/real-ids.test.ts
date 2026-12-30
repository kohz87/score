import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

// Whoever cleans up ends every unit that is named after its installation. With one id for all runs, two of them end each other's boxes.
test('NEW DT-21: a test that starts real units has an installation of its own in each run', () => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const real = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.ts'))
    .map((path) => [path, readFileSync(join(root, path), 'utf8')] as const)
    .filter(([, text]) => /\bcreate(Desk|Local)Units\(\s*realRunTool\b/.test(text))
  expect(real.length).toBeGreaterThan(2)
  const fixed = real.filter(
    ([, text]) =>
      /units\(\s*realRunTool,\s*'/i.test(text) || /INSTALLATION\b[^\n]*made-up/.test(text),
  )
  expect(fixed.map(([path]) => path)).toEqual([])
})
