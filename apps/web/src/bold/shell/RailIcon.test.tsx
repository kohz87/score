import { cleanup, render } from '@testing-library/react'
import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { RailIcon, type IconName } from './RailIcon.tsx'

afterEach(cleanup)

const NAMES: Record<IconName, true> = {
  room: true,
  tasks: true,
  workflows: true,
  needs: true,
  code: true,
  knowledge: true,
  boards: true,
  apps: true,
  screens: true,
  agents: true,
  reports: true,
  connectors: true,
  settings: true,
  more: true,
}

test('every destination has a drawn icon of one size, also Code, Boards and Apps, which have no page yet', () => {
  for (const name of Object.keys(NAMES) as IconName[]) {
    const { container, unmount } = render(<RailIcon view={name} />)
    const svg = container.querySelector('svg')!
    expect(svg.getAttribute('viewBox')).toBe('0 0 20 18')
    expect(svg.getAttribute('aria-hidden')).toBe('true')
    // Drawn, so no font changes them.
    expect(svg.querySelector('text')).toBeNull()
    expect(svg.querySelectorAll('path, rect, circle').length).toBeGreaterThan(0)
    unmount()
  }
})

test('no page writes one of these icons as a character of a font', () => {
  const root = join(import.meta.dirname, '..')
  const found = globSync('**/*.tsx', { cwd: root })
    .filter((file) => !file.endsWith('.test.tsx') && !file.endsWith('RailIcon.tsx'))
    .filter((file) => /[◧▦⟲⚑⌥▤◫◰▣◎⧉⚙]/u.test(readFileSync(join(root, file), 'utf8')))
  expect(found).toEqual([])
})
