import { act, renderHook } from '@testing-library/react'
import { useState } from 'react'
import { expect, test } from 'vitest'
import { useRoomSheet } from './use-room-sheet.ts'

test('a sheet asked for where the panel is no sheet is closed again, so the rail never stays inert', () => {
  const { result, rerender } = renderHook(
    ({ sheet }) => {
      const [open, setOpen] = useState(false)
      useRoomSheet(sheet, open, setOpen, () => false, { current: null })
      return { open, setOpen }
    },
    { initialProps: { sheet: true } },
  )
  act(() => result.current.setOpen(true))
  expect(result.current.open).toBe(true)
  rerender({ sheet: false })
  expect(result.current.open).toBe(false)
  // Late: a link that was read while the panel was still a sheet.
  act(() => result.current.setOpen(true))
  expect(result.current.open).toBe(false)
})
