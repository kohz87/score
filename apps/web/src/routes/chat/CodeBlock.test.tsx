import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { CodeBlock } from './CodeBlock.tsx'

const clipboard = vi.hoisted(() => ({
  answer: undefined as ((copied: boolean) => void) | undefined,
}))
vi.mock('../../data/clipboard.ts', () => ({
  copyText: () =>
    new Promise<boolean>((resolve) => {
      clipboard.answer = resolve
    }),
}))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

test('NEW U1-36k: a block that is gone before the clipboard answers leaves no timer behind', async () => {
  vi.useFakeTimers()
  const { unmount } = render(<CodeBlock code="const a = 1" language="ts" />)
  fireEvent.click(screen.getByRole('button', { name: /copy/i }))
  unmount()
  const before = vi.getTimerCount()
  clipboard.answer?.(true)
  await Promise.resolve()
  await Promise.resolve()
  expect(vi.getTimerCount()).toBe(before)
})
