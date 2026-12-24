import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { MARK_LINES } from './score-mark.ts'

test('the tab icon is the same mark as the one in the rail: run scripts/make-pwa-icons.mjs after a change', () => {
  const icon = readFileSync(join(import.meta.dirname, '../../public/favicon.svg'), 'utf8')
  expect([...icon.matchAll(/ d="([^"]+)"/g)].map((match) => match[1])).toEqual(
    MARK_LINES.map(({ d }) => d),
  )
})
