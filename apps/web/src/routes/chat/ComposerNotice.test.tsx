import { render } from '@testing-library/react'
import { expect, test } from 'vitest'
import { ComposerNotice } from './ComposerNotice.tsx'

test('NEW U1-23a: a message sent without a command leaves no empty box above the message box', () => {
  const { container, rerender } = render(
    <ComposerNotice notice={{ kind: 'result', command: null }} pending={false} />,
  )
  expect(container.childElementCount).toBe(0)
  rerender(
    <ComposerNotice
      notice={{ kind: 'result', command: { kind: 'assign', taskKey: 'T-7' } as never }}
      pending={false}
    />,
  )
  expect(container.textContent).toBe('Created task T-7')
})
