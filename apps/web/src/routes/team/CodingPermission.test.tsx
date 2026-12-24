import type { CodingPermission, CodingRuntime } from '@score/contract'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { PermissionPicker } from './CodingPermission.tsx'

afterEach(cleanup)

const show = (runtime: CodingRuntime, value: CodingPermission) =>
  render(
    <PermissionPicker
      name="level"
      runtime={runtime}
      value={value}
      unverified={[]}
      onChange={() => undefined}
    />,
  )
const labels = () => screen.getAllByRole('radio').map((radio) => radio.parentElement!.textContent)

test('an agent has the three levels, and full access says what it switches off', () => {
  show('codex', 'full')
  expect(labels()).toHaveLength(3)
  expect(screen.getByRole('alert').textContent).toMatch(/sandbox off/)
  cleanup()
  show('claude-code', 'full')
  expect(screen.getByRole('alert').textContent).toMatch(/checks off/)
  cleanup()
  show('codex', 'read-only')
  expect(screen.queryByRole('alert')).toBeNull()
})
