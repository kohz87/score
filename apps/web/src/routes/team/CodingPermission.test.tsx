import type { CodingPermission, CodingRuntime } from '@score/contract'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { PermissionPicker, ReadAccessWarning } from './CodingPermission.tsx'

afterEach(cleanup)

const show = (runtime: CodingRuntime, value: CodingPermission) =>
  render(
    <PermissionPicker
      name="level"
      runtime={runtime}
      value={value}
      unverified={runtime === 'antigravity' ? ['full'] : []}
      onChange={() => undefined}
    />,
  )
const labels = () => screen.getAllByRole('radio').map((radio) => radio.parentElement!.textContent)

// RT.CC-4: Antigravity runs only inside Score's lock, which has two levels.
test('Antigravity has two levels, each in the words of what the lock does', () => {
  show('antigravity', 'read-only')
  expect(labels()).toEqual([
    ' Read only: Reads its folder. Can’t change anything.',
    ' Workspace write: Changes files in its folder. Runs no commands.',
  ])
})

test('an agent that still has full access reads that it doesn’t start, and no other program changes', () => {
  show('antigravity', 'full')
  expect(labels().at(-1)).toBe(
    ' Full access: Not offered any more, so it doesn’t start. Choose another level.',
  )
  expect(screen.queryByRole('alert')).toBeNull()
  cleanup()
  show('codex', 'full')
  expect(labels()).toHaveLength(3)
  expect(screen.getByRole('alert').textContent).toMatch(/sandbox off/)
})

test('the warning names what is still open and claims nothing of the program’s own sandbox', () => {
  render(<ReadAccessWarning runtime="antigravity" />)
  const text = screen.getByRole('note').textContent
  expect(text).toMatch(/network and its own Google sign-in/)
  expect(text).not.toMatch(/own sandbox/)
})
